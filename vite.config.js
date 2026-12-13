import { defineConfig } from 'vite';
import { assemblyMiddleware } from './assembly-api.js';
export default defineConfig({
  plugins: [{
    name: 'web68k-assembly-api',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        assemblyMiddleware(req, res).then(handled => { if (!handled) next(); }).catch(next);
      });
    },
  }],
  build: { target: 'esnext', rollupOptions: { input: ['index.html', 'app/index.html', 'docs/index.html', 'features/index.html'] } },
  server: { allowedHosts: ['ai-os.tail49140.ts.net'] },
});
