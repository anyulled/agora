import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: __dirname,
  build: {
    outDir: path.resolve(__dirname, '../worker/public/assets'),
    emptyOutDir: false,
    minify: false,
    lib: {
      entry: path.resolve(__dirname, './src/reveal-plugin/browser-entry.ts'),
      name: 'AgoraRevealBundle',
      formats: ['iife'],
      fileName: () => 'agora-reveal-plugin.js',
    },
  },
});
