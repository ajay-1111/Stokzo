// A till customers use by themselves. Card only. Anything unusual calls a member of staff, who types their PIN.
import { useEffect, useState } from 'react';
import { S, byId, useStore } from '../lib/store.js';
import { gbp, many } from '../lib/format.js';
import { catchScans, depositNow, priceBasket, ruleOf, scan, total } from '../lib/basket.js';
import { run } from '../lib/actions.js';
import { useFreshShop } from './Till.jsx';
import { Act } from '../ui/controls.jsx';
import { Bit, Goods } from '../ui/Art.jsx';

/** The whole screen. */
export function SelfCheckout() {
  useStore(); const [typed, type] = useState(''), n = S.basket.reduce((t, l) => t + l.qty, 0), held = S.basket.some(l => S.me.rules.age[ruleOf(l)]?.minimum) && !S.age, bags = S.products.filter(p => p.quick && p.soldBy === 'each' && !S.me.rules.age[S.me.categories.find(c => c.id === p.categoryId)?.rule]?.minimum).slice(0, 8); priceBasket();
  useFreshShop(); useEffect(() => { S.view = 'till'; return catchScans(); }, []);
  return <main className="self"><section><h1>{n ? 'Scan the next item' : 'Scan your first item'}</h1><form onSubmit={e => { e.preventDefault(); if (typed.trim()) scan(typed.trim()); type(''); }}><label className="field"><span>Or type the number under the barcode</span><input value={typed} onChange={e => type(e.target.value.replace(/\D/g, ''))} inputMode="numeric" autoComplete="off" /></label><button>Add</button></form>
      <div className="picks">{bags.map(p => <button type="button" key={p.id} data-add={p.id} onClick={() => run('add', { id: p.id })}><Goods p={p} /><span><b>{p.name}</b><small>{gbp(p.price)}</small></span></button>)}</div><div className="notes"><Act act="kioskHelp">I need help</Act><Act act="kioskEnd" look="plain">Staff</Act></div></section>
    <section className="basket" aria-label="Your shopping"><h2>{many(n, 'item')}</h2>{n ? <ul className="lines">{S.basket.map((l, i) => <li key={l.productId ?? i}><Goods p={byId(l.productId)} /><div className="what">{l.name}<small>{l.qty > 1 && `${l.qty} x `}{gbp(l.price)}</small></div><div className="num">{gbp(l.total)}</div><Act act="less" i={i} label={`One less ${l.name}`}>−</Act></li>)}</ul> : <div className="empty"><Bit name="basket" /><p>Hold the barcode under the light.</p></div>}
      <div className="checkout">{depositNow() > 0 && <div className="saved"><span>Bottle deposits</span><span>{gbp(depositNow())}</span></div>}<div className="total"><span>To pay</span><b>{gbp(Math.max(0, total()))}</b></div>{held && <p className="wait" role="status">A member of staff needs to check your age.</p>}<div className="pay one">{held ? <Act act="kioskAge">Staff: check age</Act> : <Act act="pay" how="card" disabled={!n}>Pay by card</Act>}</div></div></section></main>;
}
