import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Relative base so the build works at any URL path (GitHub Pages subfolder, homelab root, ...).
export default defineConfig({
  base: './',
  plugins: [react()],
  server: { port: 5173, strictPort: true },
});
