import { assembleInWorker } from './assembly-run.js';

export async function assemblyMiddleware(req, res) {
  if (req.url?.split('?')[0] !== '/api/assemble') return false;
  if (req.method !== 'POST') {
    res.writeHead(405, { Allow: 'POST' });
    res.end('Method not allowed');
    return true;
  }
  const reply = (status, payload) => {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(payload));
  };
  try {
    let size = 0;
    const chunks = [];
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 12_000_000) {
        reply(413, { ok: false, error: 'Request exceeds 12 MB.' });
        req.resume();
        return true;
      }
      chunks.push(chunk);
    }
    let body;
    try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
    catch { reply(400, { ok: false, error: 'Invalid JSON.' }); return true; }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      reply(400, { ok: false, error: 'Expected an assembly request object.' });
      return true;
    }
    reply(200, await assembleInWorker(body));
  } catch (error) {
    if (!res.headersSent && !res.destroyed) reply(error.status ?? 500, { ok: false, error: error.message || String(error) });
  }
  return true;
}
