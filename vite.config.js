import { defineConfig } from 'vite';

export default defineConfig({
  server: { host: '127.0.0.1', port: 5173, hmr: process.env.NO_HMR ? false : undefined },
  worker: { format: 'es' },
  build: { target: 'es2022' },
});
