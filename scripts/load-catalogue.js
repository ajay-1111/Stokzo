// Adds a product file to the shared list that every shop can look up:
//   node scripts/load-catalogue.js products.csv "Name of the supplier"
// Only use files you have permission to share. Prices are never read. Needs DATABASE_ADMIN_URL.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { readCsv } from '../shared/csv.js';
import { validBarcode } from '../shared/rules.js';

/** Read a file with a barcode column and a name column, and save every good row. Returns how many were saved and skipped. */
export async function loadCatalogue(url, text, source) {
  const [heads = [], ...rows] = readCsv(text), at = r => heads.findIndex(h => r.test(h)), code = at(/bar|ean|gtin|upc/i), name = at(/name|desc|product|item/i);
  if (code < 0 || name < 0) throw new Error('The file needs a column for the barcode and one for the name');
  const good = new Map(rows.filter(r => validBarcode(r[code]?.trim()) && r[name]?.trim()).map(r => [r[code].trim().padStart(14, '0'), r[name].trim().slice(0, 80)]));
  const db = new pg.Client({ connectionString: url }); await db.connect();
  try { await db.query('INSERT INTO catalogue_items (code,name,source) SELECT x.code,x.name,$2 FROM jsonb_to_recordset($1::jsonb) AS x(code text,name text) ON CONFLICT (code) DO UPDATE SET name=excluded.name, source=excluded.source, at=now()', [JSON.stringify([...good].map(([c, n]) => ({ code: c, name: n }))), source]); }
  finally { await db.end(); }
  return { saved: good.size, skipped: rows.length - good.size };
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , file, source] = process.argv, url = process.env.DATABASE_ADMIN_URL;
  if (!file || !source || !url) { console.error('Use: DATABASE_ADMIN_URL=... node scripts/load-catalogue.js products.csv "Name of the supplier"'); process.exit(1); }
  console.log(await loadCatalogue(url, readFileSync(file, 'utf8'), source));
}
