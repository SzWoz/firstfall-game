import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // Auth only trusts known origins (see TRUSTED_ORIGINS); fail instead of drifting to a random port.
    strictPort: true,
    // The API runs in Docker (see docker-compose.yml) and is exposed on host port 4000.
    proxy: { '/api': 'http://127.0.0.1:4000' },
  },
});
