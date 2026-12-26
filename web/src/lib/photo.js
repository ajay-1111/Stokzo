// Pictures somebody sends, made small in the browser first.
/** Make a photo small enough to send, and clear enough to read. */
export async function shrink(file, most) {
  const pic = await createImageBitmap(file).catch(() => { throw new Error('That file is not a photo'); }), c = document.createElement('canvas'); let size = Math.min(1, 2200 / Math.max(pic.width, pic.height));
  for (let q = .85; ; q -= .12) { c.width = Math.round(pic.width * size); c.height = Math.round(pic.height * size); const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(pic, 0, 0, c.width, c.height); const url = c.toDataURL('image/jpeg', q); if (url.length * .75 < most * .85) return url; if (q < .5) size *= .8; }
}
