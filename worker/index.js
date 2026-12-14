import { createRemoteJWKSet, jwtVerify } from 'jose';
import { MAX_ACCOUNT_ATTACHMENT_BYTES, MAX_BUNDLE_BYTES, cloudBinariesBytes, validateCloudBinaries } from '../src/cloud-binaries.js';

const MAX_BYTES = 256 * 1024;
const MAX_FILES = 200;
// Free-plan budget: source text (current files plus history) and attachments per account.
// History is trimmed, oldest first, to stay within the source limit; only current files
// can make a save fail.
export const MAX_ACCOUNT_SOURCE_BYTES = 10 * 1024 * 1024;
const BYTES = 'length(CAST(content AS BLOB))';
const mib = bytes => `${(bytes / 1024 / 1024).toFixed(1)} MiB`;
// Earlier versions kept per file: every replacement the person reviewed, plus a
// checkpoint of ordinary saves at most every HISTORY_CHECKPOINT_MS.
export const HISTORY_KEEP = 5;
export const HISTORY_CHECKPOINT_MS = 15 * 60 * 1000;
const jwksByIssuer = new Map();
const headers = { 'Cache-Control': 'no-store' };
const reply = (value, status = 200) => Response.json(value, { status, headers });
const error = (message, status) => reply({ error: message }, status);

async function sessionOwner(request, issuer) {
  const token = /^Bearer (\S+)$/.exec(request.headers.get('Authorization') ?? '')?.[1];
  if (!token) return null;
  try {
    if (!jwksByIssuer.has(issuer)) {
      jwksByIssuer.set(issuer, createRemoteJWKSet(new URL('/.well-known/jwks.json', issuer)));
    }
    const { payload } = await jwtVerify(token, jwksByIssuer.get(issuer), {
      issuer, algorithms: ['RS256'], requiredClaims: ['sub', 'sid', 'exp', 'nbf', 'azp'],
    });
    if (payload.azp !== new URL(request.url).origin || payload.sts === 'pending' ||
        !/^user_[a-zA-Z0-9]+$/.test(payload.sub) || typeof payload.sid !== 'string' ||
        !payload.sid.startsWith('sess_')) return null;
    return payload.sub;
  } catch {
    return null;
  }
}

async function readSource(request, limit = MAX_BYTES) {
  if (Number(request.headers.get('Content-Length')) > limit) return null;
  if (!request.body) return '';
  const reader = request.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  let bytes = 0;
  let source = '';
  while (true) {
    const { value, done } = await reader.read();
    if (done) return source + decoder.decode();
    bytes += value.byteLength;
    if (bytes > limit) {
      await reader.cancel();
      return null;
    }
    source += decoder.decode(value, { stream: true });
  }
}

export async function handleFiles(request, env, authenticate = sessionOwner) {
  if (!env.DB || !env.CLERK_ISSUER) return error('Cloud storage is unavailable.', 503);
  const owner = await authenticate(request, env.CLERK_ISSUER);
  if (!owner) return error('Sign in to access cloud files.', 401);
  const path = new URL(request.url).pathname;
  const db = env.DB;

  if (path === '/api/files' && request.method === 'GET') {
    const { results } = await db.prepare(
      'SELECT name, version, updated_at AS updatedAt FROM source_files WHERE owner_id = ? ORDER BY name'
    ).bind(owner).all();
    const unmeasured = await measureAttachments(db, env, owner);
    const usage = await db.prepare(`
      SELECT (SELECT coalesce(sum(${BYTES}), 0) FROM source_files WHERE owner_id = ?) AS files,
             (SELECT coalesce(sum(${BYTES}), 0) FROM source_file_history WHERE owner_id = ?) AS history,
             (SELECT coalesce(sum(attachment_bytes), 0) FROM source_files WHERE owner_id = ?) AS attachments
    `).bind(owner, owner, owner).first();
    return reply({ files: results, usage: {
      source: usage.files + usage.history, history: usage.history, sourceLimit: MAX_ACCOUNT_SOURCE_BYTES,
      attachments: usage.attachments, attachmentLimit: MAX_ACCOUNT_ATTACHMENT_BYTES,
      ...(unmeasured && { attachmentsIncomplete: true }),
    } });
  }

  let name;
  try {
    name = decodeURIComponent(path.slice('/api/files/'.length));
  } catch {
    return error('Invalid file name.', 400);
  }
  if (!/^[^\x00-\x1f\x7f/\\]{1,120}\.(?:x68|asm)$/i.test(name) || name !== name.trim()) {
    return error('Only .X68 and .ASM filenames are supported.', 400);
  }

  const query = new URL(request.url).searchParams;
  if (request.method === 'GET' && query.has('history')) {
    const { results } = await db.prepare(`
      SELECT h.version, h.updated_at AS updatedAt, h.replaced_at AS replacedAt FROM source_file_history h
      WHERE h.owner_id = ? AND h.name = ?
        AND h.version IS NOT (SELECT version FROM source_files WHERE owner_id = h.owner_id AND name = h.name)
      ORDER BY h.replaced_at DESC, h.updated_at DESC
    `).bind(owner, name).all();
    return reply({ versions: results });
  }
  if (request.method === 'GET' && query.has('version')) {
    const earlier = await db.prepare(
      'SELECT name, content, version, updated_at AS updatedAt FROM source_file_history WHERE owner_id = ? AND name = ? AND version = ?'
    ).bind(owner, name, query.get('version')).first();
    return earlier ? reply(earlier) : error('That earlier version is no longer kept.', 404);
  }

  if (request.method === 'GET') {
    const file = await db.prepare(
      'SELECT name, content, version, updated_at AS updatedAt, attachment_key AS attachmentKey FROM source_files WHERE owner_id = ? AND name = ?'
    ).bind(owner, name).first();
    if (!file) return error('File not found.', 404);
    const { attachmentKey, ...source } = file;
    if (attachmentKey) {
      const attachment = await env.BINARIES?.get(attachmentKey);
      if (!attachment) return error('Cloud attachments are temporarily unavailable.', 503);
      source.binaries = await attachment.json();
    }
    return reply(source);
  }

  const match = request.headers.get('If-Match');
  const create = request.method === 'PUT' && request.headers.get('If-None-Match') === '*' && match === null;
  const version = /^"([0-9a-f-]{36})"$/.exec(match ?? '')?.[1];
  if (request.method !== 'PUT' && request.method !== 'DELETE') return error('Method not allowed.', 405);
  if (!create && !version) return error('A file revision is required.', 428);

  if (request.method === 'DELETE') {
    const deleted = await db.prepare(
      'DELETE FROM source_files WHERE owner_id = ? AND name = ? AND version = ? RETURNING attachment_key AS attachmentKey'
    ).bind(owner, name, version).first();
    if (deleted?.attachmentKey) await removeAttachment(env, deleted.attachmentKey);
    if (deleted) await db.prepare('DELETE FROM source_file_history WHERE owner_id = ? AND name = ?').bind(owner, name).run();
    return deleted
      ? new Response(null, { status: 204, headers })
      : error('The cloud file changed or no longer exists. Reopen the file list.', 409);
  }

  const bundled = /^application\/json(?:;|$)/i.test(request.headers.get('Content-Type') ?? '');
  if (!bundled && !/^text\/plain(?:;|$)/i.test(request.headers.get('Content-Type') ?? '')) {
    return error('Send UTF-8 source as plain text.', 415);
  }
  let content, binaries;
  try {
    content = await readSource(request, bundled ? MAX_BUNDLE_BYTES : MAX_BYTES);
    if (bundled && content !== null) ({ content, binaries } = JSON.parse(content));
  } catch {
    return error('The source or attachment payload is invalid.', 400);
  }
  if (content === null) return error(bundled ? 'Attachment upload is too large.' : 'Source files can be up to 256 KiB.', 413);
  if (typeof content !== 'string') return error('Source files must contain text.', 400);
  if (bundled && new TextEncoder().encode(content).length > MAX_BYTES) return error('Source files can be up to 256 KiB.', 413);
  if (content.includes('\0')) return error('Source files must contain text.', 400);

  const sourceBytes = new TextEncoder().encode(content).length;
  // An early, friendly answer. The write statements below check the same budgets again
  // atomically, so saves running at the same time cannot together exceed them.
  const overSource = await budgetError(db, owner, name, sourceBytes);
  if (overSource) return overSource;

  const next = crypto.randomUUID();
  let attachmentKey = null;
  let attachmentBytes = 0;
  let previous;
  if (bundled) {
    const invalid = validateCloudBinaries(binaries);
    if (invalid) return error(invalid.error, invalid.status);
    attachmentBytes = cloudBinariesBytes(binaries);
    if (!env.BINARIES) return error('Cloud attachments are unavailable.', 503);
    await measureAttachments(db, env, owner);
    const overAttachments = await budgetError(db, owner, name, sourceBytes, attachmentBytes);
    if (overAttachments) return overAttachments;
    if (!create) {
      previous = await db.prepare('SELECT attachment_key AS attachmentKey FROM source_files WHERE owner_id = ? AND name = ? AND version = ?')
        .bind(owner, name, version).first();
      if (!previous) return error('The cloud file changed. Reopen the file list.', 409);
    }
    if (Object.keys(binaries).length) {
      attachmentKey = `${owner}/${next}`;
      await env.BINARIES.put(attachmentKey, JSON.stringify(binaries));
    }
  }
  const updatedAt = Date.now();
  let keptHistory = false;
  if (!create) {
    // Keep the copy this write replaces. If the write then loses a race, the kept row is
    // the current version, which the history listing leaves out.
    const reviewed = request.headers.get('X-Replace-Reviewed') === '1';
    keptHistory = (await db.prepare(`
      INSERT OR IGNORE INTO source_file_history (owner_id, name, version, content, updated_at, replaced_at)
      SELECT owner_id, name, version, content, updated_at, ? FROM source_files f
      WHERE owner_id = ? AND name = ? AND version = ? AND content <> ?
        AND (? OR NOT EXISTS (SELECT 1 FROM source_file_history h
          WHERE h.owner_id = f.owner_id AND h.name = f.name AND h.replaced_at > ?))
    `).bind(updatedAt, owner, name, version, content, Number(reviewed), updatedAt - HISTORY_CHECKPOINT_MS).run()).meta.changes > 0;
  }
  const result = create
    ? await db.prepare(`
        INSERT INTO source_files (owner_id, name, content, version, updated_at, attachment_key, attachment_bytes, attachment_size_known)
        SELECT ?, ?, ?, ?, ?, ?, ?, 1
        WHERE (SELECT count(*) FROM source_files WHERE owner_id = ?) < ? AND ${WITHIN_BUDGETS}
        ON CONFLICT(owner_id, name) DO NOTHING
      `).bind(owner, name, content, next, updatedAt, attachmentKey, attachmentBytes, owner, MAX_FILES,
        ...budgetArgs(owner, name, sourceBytes, bundled, attachmentBytes)).run()
    : await db.prepare(`
        UPDATE source_files SET content = ?, version = ?, updated_at = ?,
          attachment_key = CASE WHEN ? THEN ? ELSE attachment_key END,
          attachment_bytes = CASE WHEN ? THEN ? ELSE attachment_bytes END,
          attachment_size_known = CASE WHEN ? THEN 1 ELSE attachment_size_known END
        WHERE owner_id = ? AND name = ? AND version = ? AND ${WITHIN_BUDGETS}
      `).bind(content, next, updatedAt, Number(bundled), attachmentKey, Number(bundled), attachmentBytes, Number(bundled), owner, name, version,
        ...budgetArgs(owner, name, sourceBytes, bundled, attachmentBytes)).run();

  if (!result.meta.changes) {
    if (attachmentKey) await removeAttachment(env, attachmentKey);
    // The copy kept above is not history if this file was not replaced after all.
    if (keptHistory) {
      await db.prepare(`DELETE FROM source_file_history WHERE owner_id = ? AND name = ? AND version = ?
        AND version = (SELECT version FROM source_files WHERE owner_id = ? AND name = ?)`).bind(owner, name, version, owner, name).run();
    }
    const over = await budgetError(db, owner, name, sourceBytes, bundled ? attachmentBytes : undefined);
    if (over) return over;
    if (create) {
      const existing = await db.prepare(
        'SELECT 1 FROM source_files WHERE owner_id = ? AND name = ?'
      ).bind(owner, name).first();
      if (!existing) return error('Your account can store up to 200 source files.', 409);
    }
    return error('The cloud file changed or already exists. Reopen the file list.', 409);
  }
  if (previous?.attachmentKey) await removeAttachment(env, previous.attachmentKey);
  if (!create) {
    await db.prepare(`
      DELETE FROM source_file_history WHERE owner_id = ? AND name = ? AND version NOT IN (
        SELECT version FROM source_file_history WHERE owner_id = ? AND name = ?
        ORDER BY replaced_at DESC, updated_at DESC LIMIT ?)
    `).bind(owner, name, owner, name, HISTORY_KEEP).run();
  }
  await trimHistory(db, owner);
  return reply({ name, version: next, updatedAt }, create ? 201 : 200);
}

// Current files only: history is trimmed to make room (trimHistory). `name` is the file
// being written, whose own old text and attachments it replaces.
const WITHIN_BUDGETS = `
  (SELECT coalesce(sum(${BYTES}), 0) FROM source_files WHERE owner_id = ? AND name <> ?) + ? <= ?
  AND (? = 0 OR (SELECT coalesce(sum(attachment_bytes), 0) FROM source_files WHERE owner_id = ? AND name <> ?) + ? <= ?)`;
const budgetArgs = (owner, name, sourceBytes, bundled, attachmentBytes) => [
  owner, name, sourceBytes, MAX_ACCOUNT_SOURCE_BYTES,
  Number(bundled), owner, name, attachmentBytes, MAX_ACCOUNT_ATTACHMENT_BYTES,
];

/** The 413 answer if writing `name` with these sizes would exceed a budget, else null. */
async function budgetError(db, owner, name, sourceBytes, attachmentBytes) {
  const { files, attached } = await db.prepare(`
    SELECT (SELECT coalesce(sum(${BYTES}), 0) FROM source_files WHERE owner_id = ? AND name <> ?) AS files,
           (SELECT coalesce(sum(attachment_bytes), 0) FROM source_files WHERE owner_id = ? AND name <> ?) AS attached
  `).bind(owner, name, owner, name).first();
  if (files + sourceBytes > MAX_ACCOUNT_SOURCE_BYTES) {
    return error(`Your account can store up to ${mib(MAX_ACCOUNT_SOURCE_BYTES)} of source text and your other files use ${mib(files)}. Delete source files you no longer need in Cloud files.`, 413);
  }
  if (attachmentBytes !== undefined && attached + attachmentBytes > MAX_ACCOUNT_ATTACHMENT_BYTES) {
    return error(`Attachments for your account can total up to ${mib(MAX_ACCOUNT_ATTACHMENT_BYTES)}; other files already use ${mib(attached)} and these are ${mib(attachmentBytes)}.`, 413);
  }
  return null;
}

/**
 * Measures attachments saved before their size was tracked (attachment_size_known 0,
 * migration 0005) and records the size. Resolves the number that could not be read,
 * which stay uncounted.
 */
async function measureAttachments(db, env, owner) {
  const { results } = await db.prepare(
    'SELECT name, attachment_key AS key FROM source_files WHERE owner_id = ? AND attachment_size_known = 0 AND attachment_key IS NOT NULL'
  ).bind(owner).all();
  let unmeasured = 0;
  for (const { name, key } of results) {
    try {
      const stored = await env.BINARIES?.get(key);
      if (!stored) { unmeasured++; continue; }
      const bytes = cloudBinariesBytes(await stored.json());
      await db.prepare('UPDATE source_files SET attachment_bytes = ?, attachment_size_known = 1 WHERE owner_id = ? AND name = ? AND attachment_key = ? AND attachment_size_known = 0')
        .bind(bytes, owner, name, key).run();
    } catch {
      unmeasured++;
    }
  }
  return unmeasured;
}

/** Deletes the account's oldest history until source text fits MAX_ACCOUNT_SOURCE_BYTES. */
async function trimHistory(db, owner) {
  const { total } = await db.prepare(`
    SELECT (SELECT coalesce(sum(${BYTES}), 0) FROM source_files WHERE owner_id = ?)
         + (SELECT coalesce(sum(${BYTES}), 0) FROM source_file_history WHERE owner_id = ?) AS total
  `).bind(owner, owner).first();
  let excess = total - MAX_ACCOUNT_SOURCE_BYTES;
  if (excess <= 0) return;
  const { results } = await db.prepare(
    `SELECT name, version, ${BYTES} AS bytes FROM source_file_history WHERE owner_id = ? ORDER BY replaced_at, updated_at`
  ).bind(owner).all();
  for (const { name, version, bytes } of results) {
    if (excess <= 0) break;
    await db.prepare('DELETE FROM source_file_history WHERE owner_id = ? AND name = ? AND version = ?').bind(owner, name, version).run();
    excess -= bytes;
  }
}

async function removeAttachment(env, key) {
  try {
    await env.BINARIES?.delete(key);
  } catch {
    console.warn('Cloud attachment cleanup failed');
  }
}

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (path !== '/api/files' && !path.startsWith('/api/files/')) return env.ASSETS.fetch(request);
    if (path === '/api/files' && request.method !== 'GET') return error('Method not allowed.', 405);
    try {
      return await handleFiles(request, env);
    } catch (err) {
      console.error('Cloud file operation failed', err.name);
      return error('Cloud storage is temporarily unavailable.', 503);
    }
  },
};
