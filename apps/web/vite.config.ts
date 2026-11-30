import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // The API runs in Docker (see docker-compose.yml) and is exposed on host port 4000.
    proxy: { '/api': 'http://127.0.0.1:4000' },
  },
});
