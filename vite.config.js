import { defineConfig } from 'vite';
import wasm from 'vite-plugin-wasm';
import { assemblyMiddleware } from './assembly-api.js';
export default defineConfig({
  plugins: [wasm(), {
    name: 'web68k-assembly-api',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        assemblyMiddleware(req, res).then(handled => { if (!handled) next(); }).catch(next);
      });
    },
  }],
  build: { target: 'esnext' },
  server: { host: '0.0.0.0', allowedHosts: ['ai-os.tail49140.ts.net'] },
});
