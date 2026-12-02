import { createRemoteJWKSet, jwtVerify } from 'jose';
import { MAX_BUNDLE_BYTES, validateCloudBinaries } from '../src/cloud-binaries.js';

const MAX_BYTES = 256 * 1024;
const MAX_FILES = 200;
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
    return reply({ files: results });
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

  if (request.method === 'GET') {
    const file = await db.prepare(
      'SELECT name, content, version, attachment_key AS attachmentKey FROM source_files WHERE owner_id = ? AND name = ?'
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

  const next = crypto.randomUUID();
  let attachmentKey = null;
  let previous;
  if (bundled) {
    const invalid = validateCloudBinaries(binaries);
    if (invalid) return error(invalid.error, invalid.status);
    if (!env.BINARIES) return error('Cloud attachments are unavailable.', 503);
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
  const result = create
    ? await db.prepare(`
        INSERT INTO source_files (owner_id, name, content, version, updated_at, attachment_key)
        SELECT ?, ?, ?, ?, ?, ?
        WHERE (SELECT count(*) FROM source_files WHERE owner_id = ?) < ?
        ON CONFLICT(owner_id, name) DO NOTHING
      `).bind(owner, name, content, next, updatedAt, attachmentKey, owner, MAX_FILES).run()
    : await db.prepare(`
        UPDATE source_files SET content = ?, version = ?, updated_at = ?,
          attachment_key = CASE WHEN ? THEN ? ELSE attachment_key END
        WHERE owner_id = ? AND name = ? AND version = ?
      `).bind(content, next, updatedAt, Number(bundled), attachmentKey, owner, name, version).run();

  if (!result.meta.changes) {
    if (attachmentKey) await removeAttachment(env, attachmentKey);
    if (create) {
      const existing = await db.prepare(
        'SELECT 1 FROM source_files WHERE owner_id = ? AND name = ?'
      ).bind(owner, name).first();
      if (!existing) return error('Your account can store up to 200 source files.', 409);
    }
    return error('The cloud file changed or already exists. Reopen the file list.', 409);
  }
  if (previous?.attachmentKey) await removeAttachment(env, previous.attachmentKey);
  return reply({ name, version: next, updatedAt }, create ? 201 : 200);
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
