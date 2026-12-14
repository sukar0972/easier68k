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
// An attachment size counts only while it was measured for the current attachment set
// (migration 0006). Sets saved by an earlier Worker are measured from storage, at most
// MEASURE_PER_REQUEST per request to stay within D1's per-request query limit.
const UNMEASURED = 'attachment_key IS NOT NULL AND attachment_measured_key IS NOT attachment_key';
const ATTACHED = 'CASE WHEN attachment_key IS NOT NULL AND attachment_measured_key IS attachment_key THEN attachment_bytes ELSE 0 END';
const MEASURE_PER_REQUEST = 10;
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
             (SELECT coalesce(sum(${ATTACHED}), 0) FROM source_files WHERE owner_id = ?) AS attachments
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
    // One transaction: the history goes only with the revision deleted here, never with
    // a file created again under the same name meanwhile. Attachments go after commit.
    const [{ results: [deleted] = [] }] = await db.batch([
      db.prepare('DELETE FROM source_files WHERE owner_id = ? AND name = ? AND version = ? RETURNING attachment_key AS attachmentKey')
        .bind(owner, name, version),
      db.prepare(`DELETE FROM source_file_history WHERE owner_id = ? AND name = ?
        AND NOT EXISTS (SELECT 1 FROM source_files WHERE owner_id = ? AND name = ?)`).bind(owner, name, owner, name),
    ]);
    if (deleted?.attachmentKey) await removeAttachment(db, env, deleted.attachmentKey);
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
  const reviewed = request.headers.get('X-Replace-Reviewed') === '1';
  const write = create
    ? db.prepare(`
        INSERT INTO source_files (owner_id, name, content, version, updated_at, attachment_key, attachment_bytes, attachment_measured_key)
        SELECT ?, ?, ?, ?, ?, ?, ?, ?
        WHERE (SELECT count(*) FROM source_files WHERE owner_id = ?) < ? AND ${WITHIN_BUDGETS}
        ON CONFLICT(owner_id, name) DO NOTHING
      `).bind(owner, name, content, next, updatedAt, attachmentKey, attachmentBytes, attachmentKey, owner, MAX_FILES,
        ...budgetArgs(owner, name, sourceBytes, bundled, attachmentBytes))
    : db.prepare(`
        UPDATE source_files SET content = ?, version = ?, updated_at = ?,
          attachment_key = CASE WHEN ? THEN ? ELSE attachment_key END,
          attachment_bytes = CASE WHEN ? THEN ? ELSE attachment_bytes END,
          attachment_measured_key = CASE WHEN ? THEN ? ELSE attachment_measured_key END
        WHERE owner_id = ? AND name = ? AND version = ? AND ${WITHIN_BUDGETS}
      `).bind(content, next, updatedAt, Number(bundled), attachmentKey, Number(bundled), attachmentBytes, Number(bundled), attachmentKey,
        owner, name, version, ...budgetArgs(owner, name, sourceBytes, bundled, attachmentBytes));
  // One transaction: keep the copy this write replaces, write, drop that copy again if
  // the write was refused, then trim history to the per-file and per-account limits.
  const statements = create ? [write] : [
    db.prepare(`
      INSERT OR IGNORE INTO source_file_history (owner_id, name, version, content, updated_at, replaced_at)
      SELECT owner_id, name, version, content, updated_at, ? FROM source_files f
      WHERE owner_id = ? AND name = ? AND version = ? AND content <> ?
        AND (? OR NOT EXISTS (SELECT 1 FROM source_file_history h
          WHERE h.owner_id = f.owner_id AND h.name = f.name AND h.replaced_at > ?))
    `).bind(updatedAt, owner, name, version, content, Number(reviewed), updatedAt - HISTORY_CHECKPOINT_MS),
    write,
    db.prepare(`DELETE FROM source_file_history WHERE owner_id = ? AND name = ? AND version = ?
      AND version = (SELECT version FROM source_files WHERE owner_id = ? AND name = ?)`).bind(owner, name, version, owner, name),
    db.prepare(`
      DELETE FROM source_file_history WHERE owner_id = ? AND name = ? AND version NOT IN (
        SELECT version FROM source_file_history WHERE owner_id = ? AND name = ?
        ORDER BY replaced_at DESC, updated_at DESC LIMIT ?)
    `).bind(owner, name, owner, name, HISTORY_KEEP),
  ];
  statements.push(trimHistory(db, owner));
  let written;
  try {
    written = (await db.batch(statements))[create ? 0 : 1].meta.changes > 0;
  } catch (failure) {
    // The batch may have committed before the error reached the Worker, and a later save
    // may already have replaced this revision while keeping its attachments. It committed
    // if the revision, its history copy, or its attachments are found; removeAttachment
    // keeps attachments that are still used, or when it cannot tell.
    const committed = await db.prepare(`
      SELECT EXISTS (SELECT 1 FROM source_files WHERE owner_id = ? AND (version = ? OR attachment_key = ?))
          OR EXISTS (SELECT 1 FROM source_file_history WHERE owner_id = ? AND name = ? AND version = ?) AS found
    `).bind(owner, next, attachmentKey, owner, name, next).first().then(row => Boolean(row?.found), () => undefined);
    if (!committed) {
      if (committed === false && attachmentKey) await removeAttachment(db, env, attachmentKey);
      throw failure;
    }
    written = true;
  }

  if (!written) {
    if (attachmentKey) await removeAttachment(db, env, attachmentKey);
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
  if (previous?.attachmentKey) await removeAttachment(db, env, previous.attachmentKey);
  return reply({ name, version: next, updatedAt }, create ? 201 : 200);
}

// Current files only: history is trimmed to make room (trimHistory). `name` is the file
// being written, whose own old text and attachments it replaces.
const WITHIN_BUDGETS = `
  (SELECT coalesce(sum(${BYTES}), 0) FROM source_files WHERE owner_id = ? AND name <> ?) + ? <= ?
  AND (? = 0 OR (SELECT coalesce(sum(${ATTACHED}), 0) FROM source_files WHERE owner_id = ? AND name <> ?) + ? <= ?)
  AND (? = 0 OR NOT EXISTS (SELECT 1 FROM source_files WHERE owner_id = ? AND name <> ? AND ${UNMEASURED}))`;
// Adding attachments needs every other set measured: an unmeasured set may already use the
// budget. Removing attachments, or replacing the unmeasured set itself, is always allowed.
const budgetArgs = (owner, name, sourceBytes, bundled, attachmentBytes) => [
  owner, name, sourceBytes, MAX_ACCOUNT_SOURCE_BYTES,
  Number(bundled), owner, name, attachmentBytes, MAX_ACCOUNT_ATTACHMENT_BYTES,
  attachmentBytes, owner, name,
];

/** The 413 answer if writing `name` with these sizes would exceed a budget, else null. */
async function budgetError(db, owner, name, sourceBytes, attachmentBytes) {
  const { files, attached, unmeasured } = await db.prepare(`
    SELECT (SELECT coalesce(sum(${BYTES}), 0) FROM source_files WHERE owner_id = ? AND name <> ?) AS files,
           (SELECT coalesce(sum(${ATTACHED}), 0) FROM source_files WHERE owner_id = ? AND name <> ?) AS attached,
           (SELECT count(*) FROM source_files WHERE owner_id = ? AND name <> ? AND ${UNMEASURED}) AS unmeasured
  `).bind(owner, name, owner, name, owner, name).first();
  if (files + sourceBytes > MAX_ACCOUNT_SOURCE_BYTES) {
    return error(`Your account can store up to ${mib(MAX_ACCOUNT_SOURCE_BYTES)} of source text and your other files use ${mib(files)}. Delete source files you no longer need in Cloud files.`, 413);
  }
  if (attachmentBytes !== undefined && attached + attachmentBytes > MAX_ACCOUNT_ATTACHMENT_BYTES) {
    return error(`Attachments for your account can total up to ${mib(MAX_ACCOUNT_ATTACHMENT_BYTES)}; other files already use ${mib(attached)} and these are ${mib(attachmentBytes)}.`, 413);
  }
  if (attachmentBytes && unmeasured) {
    return error('Attachments saved earlier in your account cannot be read right now, so new attachments cannot be checked against your limit. Try again later, or save without attachments.', 503);
  }
  return null;
}

/**
 * Measures up to MEASURE_PER_REQUEST attachment sets whose size is not recorded for their
 * current key (saved before size tracking, or by an earlier Worker) and records it.
 * Resolves the number of sets still unmeasured, which stay uncounted.
 */
async function measureAttachments(db, env, owner) {
  const { results } = await db.prepare(
    `SELECT name, attachment_key AS key FROM source_files WHERE owner_id = ? AND ${UNMEASURED} ORDER BY name LIMIT ?`
  ).bind(owner, MEASURE_PER_REQUEST).all();
  for (const { name, key } of results) {
    try {
      const stored = await env.BINARIES?.get(key);
      if (!stored) continue;
      const bytes = cloudBinariesBytes(await stored.json());
      await db.prepare('UPDATE source_files SET attachment_bytes = ?, attachment_measured_key = attachment_key WHERE owner_id = ? AND name = ? AND attachment_key = ?')
        .bind(bytes, owner, name, key).run();
    } catch {
      // Stays unmeasured; a later request tries again.
    }
  }
  const { count } = await db.prepare(`SELECT count(*) AS count FROM source_files WHERE owner_id = ? AND ${UNMEASURED}`).bind(owner).first();
  return count;
}

/** A statement deleting the account's oldest history until source text fits MAX_ACCOUNT_SOURCE_BYTES. */
function trimHistory(db, owner) {
  return db.prepare(`
    DELETE FROM source_file_history WHERE rowid IN (
      SELECT rowid FROM (
        SELECT rowid, sum(${BYTES}) OVER (ORDER BY replaced_at, updated_at, name, version ROWS UNBOUNDED PRECEDING) - ${BYTES} AS before
        FROM source_file_history WHERE owner_id = ?)
      WHERE before < (SELECT coalesce(sum(${BYTES}), 0) FROM source_files WHERE owner_id = ?)
                   + (SELECT coalesce(sum(${BYTES}), 0) FROM source_file_history WHERE owner_id = ?) - ?)
  `).bind(owner, owner, owner, MAX_ACCOUNT_SOURCE_BYTES);
}

/** Removes an attachment set from storage unless a source file still uses it, or that cannot be checked. */
async function removeAttachment(db, env, key) {
  try {
    if (await db.prepare('SELECT 1 FROM source_files WHERE attachment_key = ?').bind(key).first()) return;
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
