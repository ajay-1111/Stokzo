import { createHash, randomBytes } from 'node:crypto';
/** Makes and fingerprints random tokens. Only the fingerprint is ever stored. */
export class Tokens {
  /** A new token with 256 bits of randomness. */
  static make() { return randomBytes(32).toString('base64url'); }
  /** The SHA-256 fingerprint of a token. */
  static sha(s) { return createHash('sha256').update(s).digest('hex'); }
}
export const token = Tokens.make, sha = Tokens.sha;
