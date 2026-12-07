import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // El API va por el mismo origen en dev: así la cookie de sesión viaja sin líos de CORS.
    proxy: {
      '/api': {
        target: process.env.API_TARGET ?? 'http://localhost:4000',
        changeOrigin: true,
      },
    },
  },
});
