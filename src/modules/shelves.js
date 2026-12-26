// Shelf photos: what each shelf looks like when it is full. The comparing happens in the browser, in shared/shelf.js, so a new photo never leaves the shop.
import { config } from '../shared/Config.js';
import { fail } from '../shared/errors.js';
import { id, list, text } from '../shared/Validator.js';
import { audit } from '../shared/AuditTrail.js';

const C = config.shelves;
/** Every shelf, and which products are on it. */
export const shelves = async ({ db }) => ({ refillBelow: C.refillBelow, photoBytes: C.photoBytes, list: await db.all('SELECT id,name,boxes,at FROM shelf_photos WHERE removed_at IS NULL ORDER BY name,id') });
/** The photo of one full shelf. */
export async function shelfPhoto({ db }, b, _, q) { const s = await db.get('SELECT photo_enc FROM shelf_photos WHERE id=? AND removed_at IS NULL', id(Number(q.id))) ?? fail('missing', 'Shelf not found', 404); return { photo: db.vault.unlock(s.photo_enc, 'shelf') }; }
/** Save a full shelf, with a box round each product. */
export async function saveShelf({ db, shop, user }, b) {
  const name = text(b.name, 'Name', { max: 60 }), photo = text(b.photo, 'Photo', { max: Math.ceil(C.photoBytes * 1.4) }); if (!/^data:image\/jpeg;base64,\/9j[\w+/]+=*$/.test(photo)) fail('invalid', 'That is not a photo'); const part = (v, n) => (typeof v === 'number' && v >= 0 && v <= 1 ? Math.round(v * 1e4) / 1e4 : fail('invalid', `${n} is outside the photo`));
  const boxes = list(b.boxes, 'Products on the shelf', { max: C.mostBoxes }).map(x => ({ productId: id(x.productId), x: part(x.x, 'Box'), y: part(x.y, 'Box'), w: part(x.w, 'Box'), h: part(x.h, 'Box') })); if (boxes.some(x => x.w < .02 || x.h < .02 || x.x + x.w > 1.001 || x.y + x.h > 1.001)) fail('invalid', 'Draw each box a little bigger, inside the photo'); const known = new Set((await db.all('SELECT id FROM products WHERE id=ANY(?)', boxes.map(x => x.productId))).map(p => p.id)); if (boxes.some(x => !known.has(x.productId))) fail('invalid', 'Choose a product for each box');
  return db.tx(async () => { if (b.id != null && !await db.run('UPDATE shelf_photos SET removed_at=now(),photo_enc=\'\' WHERE id=? AND removed_at IS NULL', id(b.id))) fail('missing', 'Shelf not found', 404); if ((await db.get('SELECT COUNT(*) n FROM shelf_photos WHERE removed_at IS NULL')).n >= C.mostShelves) fail('many', 'That is as many shelves as one shop can have', 409); const key = await db.insert('INSERT INTO shelf_photos (shop_id,name,photo_enc,boxes,user_id) VALUES (?,?,?,?::jsonb,?)', shop.id, name, db.vault.lock(photo, 'shelf'), JSON.stringify(boxes), user.id); await audit(db, shop.id, user.id, 'shelf_saved', key, { products: boxes.length }); return { id: key }; });
}
/** Forget a shelf and its photo. */
export async function dropShelf({ db, shop, user }, b) { if (!await db.run(`UPDATE shelf_photos SET removed_at=now(),photo_enc='' WHERE id=? AND removed_at IS NULL`, id(b.id))) fail('missing', 'Shelf not found', 404); await audit(db, shop.id, user.id, 'shelf_removed', id(b.id)); return { ok: true }; }
