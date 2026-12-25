// Pop-up forms. Call ask() from anywhere and wait for the answer.
import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { S, changed, useStore } from '../lib/store.js';
import { Bit } from './Art.jsx';

/** The small picture for each pop-up, by its title. */
const PIC = { 'Sell without a scan': 'scanner', 'The till needs an age check': 'id', 'Refuse sale': 'refuse', Cash: 'cash', 'Separate card machine': 'card', 'Did the card payment go through?': 'reader', 'Write this sale down': 'receipt', 'Manager approval': 'people', 'Start shift': 'cash', 'End shift': 'cash', 'The drawer matches': 'done', Find: 'find', 'Switch person': 'people', 'Parked sales': 'park', 'Open drawer without a sale': 'till', 'Recent sales': 'receipt', 'Sales waiting to send': 'receipt', 'Sales are waiting to send': 'receipt', 'Point at the barcode': 'scanner', 'Receipt printer': 'printer', 'Did the drawer open?': 'till', 'Print helper': 'printer', 'Start the print helper': 'printer', 'Drawer and receipts': 'till', 'Card machine': 'card', 'Which card machine?': 'card', 'Shop details': 'count', 'Ordering and emails': 'van', 'Sign everyone else out?': 'phone', 'Two-step sign-in': 'phone', 'Turn off two-step sign-in': 'phone', 'Add this to your authenticator app': 'phone', 'Save these recovery codes': 'shield', 'Check all records': 'shield', 'Nothing was altered': 'shield', 'Something was altered': 'warning', 'Search records': 'find', 'Add supplier': 'van', 'Book in delivery': 'van', 'Some costs went up': 'chart', 'Count or write off': 'count', 'Shelf is empty': 'empty', 'Record incident': 'warning', 'Prepare payslip': 'slip', 'Have you sent the wages?': 'cash', 'Correct a payslip': 'slip', 'Clock out': 'hours', 'What is wrong with these hours?': 'hours', 'Change password': 'shield', 'Add product': 'basket', 'Edit product': 'basket', 'Add person': 'people', 'Add category': 'basket' };
const Now = createContext(null); let count = 0;
/**
 * Show a form and wait. The answer is what save() returns, true, the value of a <Pick>, or null when it is closed.
 * save(values, form) may throw: its message appears in the form and nothing typed is lost.
 */
export const ask = o => new Promise(done => { S.dialog = { ok: 'Save', cancel: 'Cancel', save: async d => d, pic: PIC[o.title], ...o, key: ++count, done }; changed(); });
/** A button inside a pop-up that answers straight away. */
export const Pick = ({ value, children, look = '', ...more }) => { const pick = useContext(Now); return <button type="button" className={look} data-pick={value} onClick={() => pick(value)} {...more}>{children}</button>; };
/** Where pop-ups appear. */
export function DialogHost() { const { dialog } = useStore(); return dialog && <Dialog key={dialog.key} {...dialog} />; }
/** One pop-up. */
function Dialog({ title, pic, body, ok, cancel, save, done, wide }) {
  const box = useRef(null), form = useRef(null), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  useEffect(() => { const back = document.activeElement; box.current.showModal(); return () => back?.isConnected && back.focus?.({ preventScroll: true }); }, []);
  const end = v => { box.current?.close(); if (S.dialog?.done === done) S.dialog = null; changed(); done(v); };
  const submit = async e => {
    e.preventDefault(); if (busy) return; setBusy(true); setError('');
    const values = Object.fromEntries(new FormData(form.current, e.nativeEvent.submitter));
    try { end((await save(values, form.current)) ?? true); } catch (x) { setError(x.message); setBusy(false); }
  };
  return <dialog ref={box} id="dlg" className={wide ? 'wide' : ''} aria-labelledby="dlg-title" onCancel={e => { e.preventDefault(); if (!busy && cancel) end(null); }}>
    <form ref={form} onSubmit={submit}><div className="head"><h1 id="dlg-title">{title}</h1>{pic && <Bit name={pic} />}</div>
      <Now.Provider value={end}>{body}</Now.Provider>
      <div className="err" role="alert">{error}</div>
      <div className="ends">{cancel && <button type="button" data-close="" onClick={() => end(null)}>{cancel}</button>}{ok && <button type="submit" className="go" disabled={busy}>{ok}</button>}</div></form></dialog>;
}
