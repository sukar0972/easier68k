import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { assemblyMiddleware } from './assembly-api.js';

const root = resolve('dist');
const port = Number(process.env.PORT || 41873);
const contentTypes = { '.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.wasm':'application/wasm','.svg':'image/svg+xml','.png':'image/png','.json':'application/json' };

async function respondFile(res,path) {
  try {const info=await stat(path);const file=info.isDirectory()?join(path,'index.html'):path;const data=await readFile(file);res.writeHead(200,{'content-type':contentTypes[extname(file)]||'application/octet-stream','cache-control':extname(file)==='.html'?'no-cache':'public, max-age=3600'});res.end(data);}
  catch {res.writeHead(404,{'content-type':'text/plain'});res.end('Not found');}
}
export function createAppServer() {
  return createServer(async (req, res) => {
    try {
      if (await assemblyMiddleware(req, res)) return;
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405); res.end('Method not allowed'); return;
      }
      let requested, url;
      try { url = new URL(req.url, 'http://localhost'); requested = decodeURIComponent(url.pathname); }
      catch { res.writeHead(400); res.end('Invalid URL'); return; }
      let path = resolve(root, `.${requested}`);
      if (!path.startsWith(root + sep) && path !== root) {
        res.writeHead(403); res.end('Forbidden'); return;
      }
      if (['/app', '/docs', '/features'].includes(requested)) {
        res.writeHead(301, { location: `${requested}/${url.search}` }); res.end(); return;
      }
      await respondFile(res, path);
    } catch (error) {
      if (!res.headersSent) res.writeHead(500, { 'content-type': 'text/plain' });
      res.end('Server error');
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  createAppServer().listen(port, '127.0.0.1', () =>
    console.log(`easier68k listening at http://127.0.0.1:${port}`));
}
