// What the customer sees while they buy. The till works it out, and the customer screen only draws it.

/** Offers the customer is one item away from. Never for anything on the `never` list, such as tobacco. */
export function nearOffers(lines, products, deals = [], never = []) {
  const out = [], qty = new Map(); for (const l of lines) if (l.productId && !l.reductionId && !l.grams) qty.set(l.productId, (qty.get(l.productId) ?? 0) + l.qty);
  for (const [id, n] of qty) { const p = products.find(x => x.id === id); if (!p?.offerQty || never.includes(p.rule) || p.stock <= n) continue; if (n % p.offerQty === p.offerQty - 1) { const save = p.price * p.offerQty - p.offerPrice; if (save > 0) out.push({ productId: id, name: p.name, qty: p.offerQty, price: p.offerPrice, save }); } }
  for (const d of deals) { const picked = d.productIds.filter(id => qty.has(id)), list = picked.map(id => products.find(p => p.id === id)).filter(Boolean); if (!list.length || list.some(p => never.includes(p.rule) || p.offerQty)) continue; const n = picked.reduce((t, id) => t + qty.get(id), 0); if (n % d.qty === d.qty - 1) { const save = Math.min(...list.map(p => p.price)) * d.qty - d.price; if (save > 0) out.push({ productId: null, name: d.name, qty: d.qty, price: d.price, save }); } }
  return out.sort((a, b) => b.save - a.save).slice(0, 2);
}
/** What would make the total a whole pound, for charity. Nothing when it is already whole. */
export const roundUp = total => (total > 0 && total % 100 ? 100 - (total % 100) : 0);
/** Things to show while nobody is being served: offers that may be shown to anybody. */
export const slides = (products, deals = [], never = [], most = 8) => [...products.filter(p => p.offerQty && p.stock > 0 && !p.recalled && !never.includes(p.rule)).map(p => ({ name: p.name, category: p.category, id: p.id, words: [p.offerQty, p.offerPrice], was: p.price })), ...deals.filter(d => !d.productIds.some(id => never.includes(products.find(p => p.id === id)?.rule))).map(d => ({ name: d.name, category: products.find(p => p.id === d.productIds[0])?.category ?? '', id: d.productIds[0] ?? 0, words: [d.qty, d.price], was: null }))].slice(0, most);
