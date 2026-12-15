import path from 'node:path';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: __dirname,
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      '@agora/contracts': path.resolve(__dirname, '../../packages/contracts/src/index.ts'),
      '@agora/domain': path.resolve(__dirname, '../../packages/domain/src/index.ts'),
      '@agora/web': path.resolve(__dirname, './src/index.ts'),
    },
  },
  server: {
    fs: {
      allow: [path.resolve(__dirname, '../..')],
    },
  },
  build: {
    outDir: path.resolve(__dirname, '../worker/public/assets/ui'),
    emptyOutDir: true,
    cssCodeSplit: false,
    rollupOptions: {
      input: path.resolve(__dirname, './src/entry-client.tsx'),
      output: {
        entryFileNames: 'entry-client.js',
        chunkFileNames: 'chunks/[name]-[hash].js',
        assetFileNames: (assetInfo) => {
          if (assetInfo.names?.some((name) => name.endsWith('.css'))) {
            return 'agora-ui.css';
          }
          return 'media/[name]-[hash][extname]';
        },
      },
    },
  },
});
