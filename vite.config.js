import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// `npm run dev -- --mode api` (or OC_API=http://host:port npm run dev) sends /api to a local
// Outreach Copilot server, so the dev app runs in account mode.
export default defineConfig(({ mode }) => {
  const api = process.env.OC_API || (mode === 'api' ? 'http://localhost:8080' : '');
  return {
    plugins: [react()],
    server: { port: 5183, strictPort: true, proxy: api ? { '/api': api } : undefined },
  };
});
