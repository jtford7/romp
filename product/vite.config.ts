import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

const serverDirectory = fileURLToPath(new URL('./server/', import.meta.url));
export default defineConfig(({ mode }) => ({
  plugins: [
    {
      name: 'romp-server-boundary',
      enforce: 'pre',
      transform(_code, id) {
        if (mode !== 'test' && id.split('?')[0].startsWith(serverDirectory)) {
          throw new Error('Server modules cannot be imported into the Romp browser application.');
        }
      },
    },
    react(),
  ],
  build: { rollupOptions: { input: { app: 'index.html', callback: 'connect-callback.html' } } },
  server: { port: 5173, strictPort: true, proxy: { '/api/connections': 'http://127.0.0.1:8787' } },
}));
