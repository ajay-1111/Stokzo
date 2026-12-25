// "Connect your devices": one device at a time, in plain words, finding things by itself where a browser is allowed to.
import { useEffect, useRef, useState } from 'react';
import { api, reloadMe } from '../lib/api.js';
import { run } from '../lib/actions.js';
import { canPrint, pickPrinter } from '../lib/printer.js';
import { canWeigh, hasScale, pickScale, weigh } from '../lib/scale.js';
import { S, changed, memory, refresh, toast } from '../lib/store.js';
import { Act, Buttons, Panel, Progress, Top } from '../ui/controls.jsx';
import { Bit } from '../ui/Art.jsx';
import { ScannerTest } from './Office.jsx';
import { loaded } from './loaded.jsx';

/** What kind of device this is, worked out from the browser. */
const thisKind = () => { const u = navigator.userAgent; return /iPad|iPhone/.test(u) || (/Mac/.test(u) && navigator.maxTouchPoints > 1) ? 'apple' : /Android/.test(u) ? 'android' : /Windows/.test(u) ? 'windows' : 'desktop'; };
/** How to put the app on the screen, for each kind of till. */
const INSTALL = {
  windows: ['Open this page in Chrome or Edge.', 'Press the three dots at the top right, then "Cast, save and share", then "Install page as app". In Edge it is "Apps".', 'Stokzo now has its own icon. To open it when the till starts, right-click the icon while it is running and choose "Start app when you sign in".'],
  android: ['Open this page in Chrome.', 'Press the three dots at the top right, then "Add to Home screen", then "Install".', 'Open Stokzo from its new icon. It fills the whole screen.'],
  apple: ['Open this page in Safari.', 'Press the Share button, the square with an arrow pointing up.', 'Choose "Add to Home Screen". Open Stokzo from its new icon.'],
  desktop: ['Open this page in Chrome.', 'Press the install picture at the right of the address bar. If you cannot see it, use the three dots menu.', 'Open Stokzo from its new icon.'],
};
/** What to do for each kind of scanner. */
const SCAN = {
  usb: ['Push the scanner’s USB cable into the till.', 'Wait for the beep. There is nothing to install.', 'Point it at any can or bottle and press the trigger.'],
  dongle: ['Push the little USB stick into the till.', 'Switch the scanner on. It joins its stick by itself. If not, scan the "pair" code in its leaflet.', 'Point it at any can or bottle and press the trigger.'],
  bluetooth: ['Scan the "Bluetooth" or "HID" code in the scanner’s leaflet, so its light flashes.', 'On this device open Settings, then Bluetooth, and choose the scanner. It joins as a keyboard.', 'Come back here, point it at any can or bottle and press the trigger.'],
  camera: ['You do not need a scanner.', 'On the Till screen, press the camera button and point at the barcode.', 'A real scanner is much quicker in a busy shop.'],
};
/** Numbered steps. */
const Steps = ({ list }) => <ol className="howto">{list.map(x => <li key={x}>{x}</li>)}</ol>;
/** Big buttons to choose one thing, each with the brands people know it by. */
const Kinds = ({ list, value, pick }) => <div className="kinds" role="group">{list.map(k => <button type="button" key={k.name} aria-pressed={value === k.name} onClick={() => pick(k)}><b>{k.name}</b>{k.like && <small>{k.like.slice(0, 3).join(', ')}</small>}</button>)}</div>;

/** Step 1: is this a good till, and how to put the app on it. */
function TillStep({ list }) {
  const [kind, set] = useState(thisKind), touch = matchMedia('(any-pointer:coarse)').matches, checks = [
    [typeof HTMLDialogElement === 'function' && CSS.supports('selector(:has(a))'), 'The browser is new enough', 'Update this browser, or install Chrome'],
    [S.online, 'It can reach your shop', 'Check the internet connection'],
    [innerWidth >= 320, `The screen fits: ${innerWidth} by ${innerHeight}${touch ? ', with touch' : ''}`, 'Use a wider screen'],
    [!!navigator.serviceWorker?.controller, 'It can keep selling with no internet', 'Close this page and open it once more'],
    [canPrint('usb') || canPrint('serial'), 'It can print by itself', 'It cannot print by itself, which is normal here. Use the print helper in step 3'],
  ];
  return <><p>Your "till" is only a screen that opens Stokzo. Any fairly new computer, tablet or touch till will do. This is what we found on the one you are using now.</p>
    <ul className="safe">{checks.map(([ok, yes, no]) => <li key={yes} className={ok ? '' : 'todo-safe'}><b>{ok ? 'Ready' : 'Look'}</b><span>{ok ? yes : no}</span></li>)}</ul>
    <h3>Put Stokzo on the screen</h3><Kinds list={list} value={list.find(k => k.how === kind)?.name} pick={k => set(k.how)} /><Steps list={INSTALL[kind]} /></>;
}
/** Step 2: the scanner. */
function ScannerStep({ list }) {
  const [kind, set] = useState(memory.get('scannerKind', 'usb'));
  return <><p>A scanner is a very fast keyboard. It reads the black lines, types the number for you, then presses Enter. That is why nearly every scanner works.</p><h3>Which looks like yours?</h3>
    <Kinds list={list} value={list.find(k => k.how === kind)?.name} pick={k => { set(k.how); memory.set('scannerKind', k.how); }} /><Steps list={SCAN[kind]} />{kind !== 'camera' && <><ScannerTest key={kind} /><p className="muted">Nothing happened? Many scanners start in the wrong mode. Look in the leaflet for a code called "USB keyboard" or "HID", scan it, and try again.</p></>}</>;
}
/** Step 3: the printer, and the drawer that hangs off it. */
function PrinterStep({ list, c }) {
  const [make, set] = useState(memory.get('printerMake')), [busy, setBusy] = useState(''), looking = c.agent.looking && c.agent.online, chosen = list.find(p => p.name === make), width = chosen?.width ?? c.printer.width, ready = c.printer.mode !== 'none', left = useRef(0);
  useEffect(() => { if (!looking) return; const t = setInterval(() => { if (left.current++ < 40 && !S.dialog) refresh(); }, 2500); return () => clearInterval(t); }, [looking]);
  /** Save a printer that was found, then print on it. */
  const use = async p => { await api('/settings', { key: 'printer', value: { ...c.printer, address: '', name: '', ...p, port: c.printer.port, width } }); await reloadMe(); await run('test', { what: 'page' }); };
  /** Let the browser show its own list, then print. */
  const here = async way => { try { setBusy(way); if (await pickPrinter(way)) await use({ mode: 'till' }); else toast('No printer was chosen'); } catch (e) { toast(e.message); } finally { setBusy(''); } };
  return <><p>The receipt printer does two jobs. It prints, and it opens the cash drawer. The drawer’s cable, which looks like a phone cable, goes into the back of the printer, not into the till.</p>
    <h3>What make is it?</h3><Kinds list={list} value={make} pick={p => { set(p.name); memory.set('printerMake', p.name); }} />{chosen?.note && <p className="bad">{chosen.note}</p>}
    <h3>Find it for me</h3><p>Switch the printer on and put paper in. Then press the button that matches your cable.</p>
    <Buttons>{canPrint('usb') && <button type="button" className="go" disabled={!!busy} onClick={() => here('usb')}>USB cable to this till</button>}{canPrint('serial') && <button type="button" disabled={!!busy} onClick={() => here('serial')}>Bluetooth or serial cable</button>}<Act act={c.agent.online ? 'findPrinters' : 'agent'} look={canPrint('usb') ? '' : 'go'} disabled={looking}>{looking ? 'Looking now' : c.agent.online ? 'Look on the shop network' : 'Wi-Fi or network cable'}</Act><Act act="printer" look="plain">I will type it in</Act></Buttons>
    <p className="muted">{looking ? 'The print helper is looking. This takes up to half a minute.' : c.agent.online ? 'The print helper is running, so it can look for printers on the shop’s network.' : 'A printer on Wi-Fi or a network cable, or a USB printer on most Windows tills, needs the print helper: a small program on one computer in the shop. Press "Wi-Fi or network cable" to start it.'}</p>
    {c.agent.found && !looking && (c.agent.found.length ? <ul className="found">{c.agent.found.map(p => <li key={p.mode + p.address + p.name}><Bit name="printer" /><span>{p.label}</span><button type="button" className="go" onClick={() => use(p).catch(e => toast(e.message))}>Use this one</button></li>)}</ul> : <p className="bad">No printer answered. Check it is on, has paper, and is on the same Wi-Fi or network as that computer. Then look again.</p>)}
    {ready && <><h3>Try it</h3><Buttons><Act act="test" what="page" look="go">Print a test page</Act><Act act="test" what="drawer0">Open the drawer</Act><Act act="test" what="drawer1">Still shut? Try the other socket</Act></Buttons><p className="muted">The test page shows £1.23 three ways, marked A, B and C. If yours is not A, press "I will type it in" and choose the letter that looks right.</p></>}</>;
}
/** Step 4: the card machine. */
function CardStep({ list, c }) {
  const now = c.integrations.find(x => x.kind === 'payments'), [name, set] = useState(() => memory.get('cardMake') ?? list.find(x => x.use === now.chosen)?.name), one = list.find(x => x.name === name), linked = list.filter(x => x.use).map(x => x.name);
  return <><p>The card machine is separate from the till. The customer taps it, their bank says yes or no, and the money goes to your bank account. Stokzo never sees the card number.</p>
    <h3>What name is on your machine?</h3><Kinds list={list.map(x => ({ ...x, like: [x.use ? 'Amount goes across by itself' : 'You type the amount in'] }))} value={name} pick={x => { set(x.name); memory.set('cardMake', x.name); }} />
    {one?.use && <><p>{one.about}</p><Steps list={one.steps} /><p className="muted">You need an internet connection and your own account with {one.name.split(' ')[0]}. The key is stored encrypted and never shown again.</p><Act act="connect" kind="payments" provider={one.use} look="go">Connect {one.name}</Act></>}
    {one && !one.use && <><Steps list={['Finish the sale in Stokzo and press Card. Stokzo shows the amount in big numbers.', 'Type that amount into the card machine, and let the customer tap.', 'When the machine says approved, press "Machine says approved" in Stokzo.']} /><p>This works with every card machine in the UK, and nothing needs connecting. The amount can go across by itself with {linked.slice(0, -1).join(', ')} and {linked.at(-1)}.</p>{now.chosen !== 'separate' && <Act act="connect" kind="payments" provider="separate" look="go">Use it this way</Act>}</>}</>;
}
/** Step 5: a counter scale, for shops that sell by weight. */
function ScaleStep({ list }) {
  const [kind, set] = useState(memory.get('scaleKind')), [said, say] = useState(''), [busy, wait] = useState(false), one = list.find(k => k.name === kind?.name);
  /** Pick the scale, or use the one already picked, and read it once. */
  const read = async fresh => { wait(true); say(''); try { if (fresh && !await pickScale(one)) return say('No scale was chosen'); say(`It works. It says ${await weigh() / 1000} kg.`); changed(); } catch (e) { say(e.message); } finally { wait(false); } };
  return <><p>Only for shops that sell loose things by weight, such as fruit or pick and mix. Skip this step if you do not.</p><Steps list={['In Stock, open the product and set "Sold by" to Weight. Its price is now for a kilogram.', 'At the till, press the product. Type the weight, or let a connected scale fill it in.', 'If your scale prints its own price labels, put its PLU number on the product. Then just scan the label.']} />
    <h3>Connect a scale to this till</h3>{canWeigh() ? <><p>It needs a scale with a serial or USB cable. Which is yours?</p><Kinds list={list} value={kind?.name} pick={set} />{one && <Buttons><button type="button" className="go" disabled={busy} onClick={() => read(true)}>{busy ? 'Reading' : 'Pick it and read the weight'}</button>{hasScale() && <button type="button" disabled={busy} onClick={() => read()}>Read again</button>}</Buttons>}{said && <p role="status">{said}</p>}</> : <p>This browser cannot read a scale. Use Chrome or Edge on Windows, Mac, Linux or a Chromebook, or type the weight in.</p>}
    <p className="muted">By law, a scale used to sell must be approved for trade and checked. Your local Trading Standards office can tell you what is needed.</p></>;
}
/** Step 6: prove it all works with one real sale. */
const TryStep = () => <><p>Do this once before you open. It takes two minutes.</p><Steps list={['Open the Till and scan something cheap.', 'Press Cash and take the money. The receipt should print and the drawer should open.', 'Scan it again and press Card. Pay with your own card.', 'Open Recent sales and refund both, so your takings are right.']} /><Buttons><Act act="go" view="till" look="go">Open the till</Act><Act act="go" view="setup">All settings</Act></Buttons></>;

/** The guide. The steps that are done are worked out from what is really connected, not from boxes somebody ticked. */
export const Devices = loaded(async () => { const [list, c] = await Promise.all([api('/devices'), api('/settings')]); return { ...c, list }; }, ({ list, ...c }) => {
  const card = c.integrations.find(x => x.kind === 'payments'), steps = [
    ['Till', 'phone', true, <TillStep key="t" list={list.tills} />, 'This screen'], ['Scanner', 'scanner', !!memory.get('scanner'), <ScannerStep key="s" list={list.scanners} />, memory.get('scanner') ? 'Working' : 'Not tried yet'],
    ['Printer and drawer', 'printer', c.printer.mode !== 'none' && c.lastJob?.status === 'printed', <PrinterStep key="p" list={list.printers} c={c} />, c.printer.mode === 'none' ? 'Not connected' : c.lastJob?.status === 'printed' ? 'Working' : 'Chosen, not tried'],
    ['Card machine', 'card', card.chosen !== 'simulator', <CardStep key="c" list={list.cards} c={c} />, card.chosen === 'separate' ? 'You type the amount' : card.live ? card.label || 'Connected' : 'Practice only'], ['Scale', 'count', false, <ScaleStep key="w" list={list.scales} />, hasScale() ? 'Connected' : 'Only if you need one'], ['Try it all', 'done', false, <TryStep key="y" />, 'One real sale'],
  ], at = Math.min(S.step ?? 0, steps.length - 1), done = steps.slice(0, 4).filter(s => s[2]).length, go = n => { S.step = n; changed(); };
  return <><Top title="Connect your devices" pic="setup" line={done === 4 ? 'Everything is connected. Finish with one real sale.' : `${done} of 4 ready. Take them one at a time, in any order.`} extra={<Progress done={done} all={4} />} />
    <div className="stops" role="group" aria-label="Devices">{steps.map(([t, pic, ok, , now], i) => <button type="button" key={t} data-step={i} aria-current={i === at ? 'step' : undefined} onClick={() => go(i)}><Bit name={pic} /><span><b>{t}</b><small className={ok ? 'yes' : ''}>{now}</small></span></button>)}</div>
    <Panel title={steps[at][0]} look="guide">{steps[at][3]}</Panel>
    <Buttons>{at > 0 && <button type="button" onClick={() => go(at - 1)}>Back</button>}{at < steps.length - 1 && <button type="button" className="go" onClick={() => go(at + 1)}>Next: {steps[at + 1][0].toLowerCase()}</button>}</Buttons></>;
});
