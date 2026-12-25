import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { open, stat } from 'node:fs/promises';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const MARK = Buffer.from('STOKZO1\n'), HEAD = MARK.length + 16 + 12, TAG = 16;

/** Encrypts backups, so a copy left on a drive or in the cloud is useless without the key. */
export class BackupFile {
  /** Each file gets its own key, made from the master key and random salt. */
  static #key(master, salt) { return Buffer.from(hkdfSync('sha256', master, salt, 'backup', 32)); }
  /** Read a stream and write it to a file, encrypted. */
  static async write(from, file, master) {
    const salt = randomBytes(16), iv = randomBytes(12), c = createCipheriv('aes-256-gcm', BackupFile.#key(master, salt), iv);
    const finish = new Transform({ transform(p, _, next) { next(null, p); }, flush(next) { this.push(c.getAuthTag()); next(); } });
    const out = createWriteStream(file, { mode: 0o600 }); out.write(Buffer.concat([MARK, salt, iv]));
    await pipeline(from, c, finish, out);
  }
  /** Decrypt a file into another. It is only to be trusted once this finishes without an error. */
  static async read(file, to, masters) {
    const { size } = await stat(file), f = await open(file), head = Buffer.alloc(HEAD), tag = Buffer.alloc(TAG);
    try { await f.read(head, 0, HEAD, 0); await f.read(tag, 0, TAG, size - TAG); } finally { await f.close(); }
    if (size < HEAD + TAG || !head.subarray(0, MARK.length).equals(MARK)) throw new Error('That is not a backup made by this app');
    const salt = head.subarray(MARK.length, MARK.length + 16), iv = head.subarray(MARK.length + 16);
    for (const m of masters) {
      const d = createDecipheriv('aes-256-gcm', BackupFile.#key(m, salt), iv, { authTagLength: TAG }).setAuthTag(tag);
      try { await pipeline(createReadStream(file, { start: HEAD, end: size - TAG - 1 }), d, createWriteStream(to, { mode: 0o600 })); return; } catch (e) { if (!/authenticate/.test(e.message)) throw e; }
    }
    throw new Error('The backup is damaged, or was made with a different key');
  }
}
