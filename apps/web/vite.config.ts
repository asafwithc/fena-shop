import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The end-to-end tests run a second API on another port, so the target is configurable.
const apiTarget = process.env.API_PROXY_TARGET ?? 'http://localhost:3000';

export default defineConfig({
  plugins: [react()],
  server: {
    port: Number(process.env.WEB_PORT ?? 5173),
    strictPort: true,
    // Same-origin in the browser, so no CORS setup is needed locally.
    proxy: {
      '/api': apiTarget,
      '/health': apiTarget,
    },
  },
});
