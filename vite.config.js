// Builds the React screens in web/ into web/dist, which the Node.js server sends out.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/** Writes the offline worker with the exact files of this build. */
const offline = () => ({
  name: 'offline',
  /** Runs once every other file is ready. */
  generateBundle(_, bundle) {
    const files = ['/', ...Object.keys(bundle).filter(f => !f.endsWith('.html')).map(f => `/${f}`), ...readdirSync('web/public').filter(f => !f.endsWith('.txt')).map(f => `/${f}`)];
    const version = createHash('sha256').update(Object.values(bundle).map(f => f.code ?? f.source).join('')).digest('hex').slice(0, 10);
    this.emitFile({ type: 'asset', fileName: 'sw.js', source: readFileSync('web/sw.js', 'utf8').replace('__VERSION__', version).replace('__FILES__', JSON.stringify(files)) });
  },
});
export default defineConfig({
  root: 'web', plugins: [react(), offline()],
  build: { outDir: 'dist', emptyOutDir: true, assetsInlineLimit: 0, target: ['chrome107', 'edge107', 'firefox104', 'safari16'], sourcemap: false },
  server: { port: 5173, proxy: { '/api': 'http://localhost:3000' } },
});
