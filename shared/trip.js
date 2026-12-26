// The cheapest way to buy a shopping list: which wholesalers to go to, and what to buy at each.

/** Every way to choose up to `most` things from a list. */
function choices(list, most) { let out = [[]]; for (const x of list) out = [...out, ...out.filter(c => c.length < most).map(c => [...c, x])]; return out.filter(c => c.length); }
/** What it costs to get enough of something in whole packs. */
export const packsFor = (qty, pack, price) => { const packs = Math.ceil(qty / pack); return { packs, get: packs * pack, spend: packs * price }; };
/**
 * needs: [{ id, name, qty }]. prices: [{ supplierId, productId, pack, price, seenOn }]. stopCost is what one more stop is worth, in pence.
 * Plans that get the most of the list come first, then the cheapest. Prices are compared for what is needed, so a big pack is not unfairly dear.
 */
export function bestTrips(needs, prices, { stopCost = 0, mostStops = 3, mostSuppliers = 10 } = {}) {
  const at = new Map(); for (const p of prices) { if (!at.has(p.supplierId)) at.set(p.supplierId, new Map()); at.get(p.supplierId).set(p.productId, p); }
  const useful = [...at.keys()].filter(s => needs.some(n => at.get(s).has(n.id))).sort((a, b) => needs.filter(n => at.get(b).has(n.id)).length - needs.filter(n => at.get(a).has(n.id)).length || a - b).slice(0, mostSuppliers);
  const plans = choices(useful, mostStops).map(stops => {
    const lines = [], missing = []; let worth = 0; for (const n of needs) { const offers = stops.filter(s => at.get(s).has(n.id)).map(s => { const p = at.get(s).get(n.id); return { ...p, ...packsFor(n.qty, p.pack, p.price), worth: (p.price / p.pack) * n.qty }; }).sort((a, b) => a.worth - b.worth || a.spend - b.spend); if (!offers.length) { missing.push(n.id); continue; } worth += offers[0].worth; lines.push({ id: n.id, name: n.name, qty: n.qty, supplierId: offers[0].supplierId, pack: offers[0].pack, price: offers[0].price, packs: offers[0].packs, spend: offers[0].spend, seenOn: offers[0].seenOn }); }
    return { stops: stops.filter(s => lines.some(l => l.supplierId === s)), lines, missing, spend: lines.reduce((t, l) => t + l.spend, 0), worth: Math.round(worth), score: worth + stops.length * stopCost, wanted: stops.length };
  }).filter(p => p.stops.length === p.wanted).sort((a, b) => a.missing.length - b.missing.length || a.score - b.score || a.stops.length - b.stops.length);
  return plans.map(({ score, wanted, ...p }) => p);
}
