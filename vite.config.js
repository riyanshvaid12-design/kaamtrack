import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // `npm run dev` (hot reload) talks to the shared server started with `npm run server`.
  server: {
    host: true,
    proxy: { '/api': { target: 'http://localhost:3000', changeOrigin: true } },
  },
});
