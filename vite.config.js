import { defineConfig, loadEnv } from 'vite';
import { assemblyMiddleware } from './assembly-api.js';
// DEV_ALLOWED_HOSTS: comma-separated extra hostnames for the dev server, e.g. in .env.local.
const allowedHosts = mode => (loadEnv(mode, process.cwd(), 'DEV_').DEV_ALLOWED_HOSTS ?? '').split(',').map(host => host.trim()).filter(Boolean);

export default defineConfig(({ mode }) => ({
  plugins: [{
    name: 'web68k-assembly-api',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        assemblyMiddleware(req, res).then(handled => { if (!handled) next(); }).catch(next);
      });
    },
  }],
  build: { target: 'esnext', rollupOptions: { input: ['index.html', 'app/index.html', 'docs/index.html', 'features/index.html'] } },
  server: { allowedHosts: allowedHosts(mode) },
}));
