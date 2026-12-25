import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** Codes from an authenticator app (RFC 6238). */
export class Totp {
  /** A new secret for somebody's app. */
  static secret() { return Array.from({ length: 32 }, () => B32[randomInt(32)]).join(''); }
  /** The six digits for a 30-second step. */
  static code(secret, step) {
    let bits = ''; for (const ch of secret) bits += B32.indexOf(ch).toString(2).padStart(5, '0');
    const key = Buffer.from(bits.match(/.{8}/g).map(b => parseInt(b, 2))), msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(step));
    const h = createHmac('sha1', key).update(msg).digest(), o = h[19] & 15;
    return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
  }
  /** The step that matched, or null. A step already used is refused, so a code works once. */
  static check(secret, code, lastStep = 0, at = Date.now()) {
    if (!/^\d{6}$/.test(code ?? '')) return null;
    const t = Math.floor(at / 30000);
    for (const s of [t, t - 1, t + 1]) if (s > lastStep && timingSafeEqual(Buffer.from(Totp.code(secret, s)), Buffer.from(code))) return s;
    return null;
  }
}
