import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { crx } from '@crxjs/vite-plugin';
import { resolve, dirname } from 'node:path';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// __dirname doesn't exist in pure ESM; derive it from import.meta.url.
const __dirname = dirname(fileURLToPath(import.meta.url));

// Read manifest with plain fs to avoid Node version differences around
// `import ... with { type: 'json' }` vs the older `assert { type: 'json' }`.
// CRXJS only needs the parsed object — it doesn't care how we got it.
const manifest = JSON.parse(
  readFileSync(resolve(__dirname, 'public/manifest.json'), 'utf-8'),
);

// CRXJS handles the manifest, HMR, and proper MV3 packaging.
// It rewrites paths, injects HMR clients only where allowed,
// and emits a clean dist/ ready to load unpacked in Chrome.
export default defineConfig({
  plugins: [
    react(),
    crx({ manifest: manifest as never }),
  ],
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
      '@shared': resolve(__dirname, 'src/shared'),
      '@llm': resolve(__dirname, 'src/llm'),
      '@agent': resolve(__dirname, 'src/agent'),
      '@extract': resolve(__dirname, 'src/extract'),
      '@selectors': resolve(__dirname, 'src/selectors'),
      '@background': resolve(__dirname, 'src/background'),
      '@content': resolve(__dirname, 'src/content'),
      '@sidepanel': resolve(__dirname, 'src/sidepanel'),
      '@hooks': resolve(__dirname, 'src/hooks'),
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: true,
    target: 'esnext',
    rollupOptions: {
      // CRXJS adds inputs from the manifest itself.
      output: {
        // Keep file names predictable for easier debugging.
        chunkFileNames: 'assets/chunks/[name]-[hash].js',
        entryFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]',
      },
    },
  },
  server: {
    port: 5174,
    strictPort: true,
    hmr: { port: 5174 },
  },
});
