import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { brotliCompressSync, gzipSync, constants } from 'node:zlib';
import { extname } from 'node:path';

/** Where the built screens are. Made by `npm run build`. */
const BUILT = new URL('../../web/dist/', import.meta.url);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
/** Serves the screens from memory, already compressed. Only files found at the start can ever be sent. */
export class StaticFiles {
  #files = new Map();
  /** Read and compress everything in the folder once. */
  constructor(dir = BUILT) {
    if (!existsSync(dir)) throw new Error('The screens have not been built yet. Run: npm run build');
    for (const f of readdirSync(dir, { recursive: true }).map(x => x.replaceAll('\\', '/'))) {
      const type = TYPES[extname(f)]; if (!type) continue;
      const raw = readFileSync(new URL(f, dir)), text = !f.endsWith('.woff2');
      this.#files.set('/' + f, { type: text ? `${type}; charset=utf-8` : type, etag: `"${createHash('sha256').update(raw).digest('base64url').slice(0, 22)}"`, raw, br: text && brotliCompressSync(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }), gz: text && gzipSync(raw, { level: 9 }) });
    }
  }
  /** Send a file. Returns false when there is no such file. Browsers that already have it get a tiny answer. */
  send(req, res, path) {
    const f = this.#files.get(path === '/' ? '/index.html' : path); if (!f) return false;
    res.setHeader('ETag', f.etag); res.setHeader('Cache-Control', path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache'); res.setHeader('Vary', 'Accept-Encoding');
    if (req.headers['if-none-match'] === f.etag) { res.writeHead(304); res.end(); return true; }
    const ok = req.headers['accept-encoding'] ?? '', body = f.br && /\bbr\b/.test(ok) ? (res.setHeader('Content-Encoding', 'br'), f.br) : f.gz && /\bgzip\b/.test(ok) ? (res.setHeader('Content-Encoding', 'gzip'), f.gz) : f.raw;
    res.writeHead(200, { 'Content-Type': f.type, 'Content-Length': body.length }); res.end(req.method === 'HEAD' ? undefined : body); return true;
  }
}
