import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// In development the React app runs on :5173 and forwards /api calls to the Express server on :4000.
// That way the frontend code can simply call "/api/..." in both development and production.
export default defineConfig({
  plugins: [react()],
  worker: { format: 'es' },
  server: {
    proxy: { '/api': 'http://localhost:4000' },
  },
});
