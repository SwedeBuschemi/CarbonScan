import { defineConfig } from 'vite';

// https://vitejs.dev/config/
export default defineConfig({
  build: {
    outDir: 'dist', // The output directory for our built files
  },
  server: {
    // This proxy is for local development. It tells the Vite dev server
    // to forward any requests to '/api' to your backend Express server,
    // which should be running on port 8080.
    proxy: {
      '/api': {
        target: 'http://localhost:8080',
        changeOrigin: true,
      },
    },
  },
});
