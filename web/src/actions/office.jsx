// Everything the office buttons do: people, pay, equipment, connections and shop rules.
import { useState } from 'react';
import { A } from '../lib/actions.js';
import { api, reloadMe } from '../lib/api.js';
import { S, daysAgo, refresh, toast, today } from '../lib/store.js';
import { hm, localTime, pence } from '../lib/format.js';
import { deliver } from '../lib/printer.js';
import { ask, Pick } from '../ui/Dialog.jsx';
import { Area, Buttons, Check, Choices, Field, Money, NameBox, PasswordBox, PinBox, Row, Select, Ticks } from '../ui/controls.jsx';
import { WORDS } from '../screens/Business.jsx';

/** How the printer is connected. Only the boxes that way needs are shown. */
function PrinterForm({ p }) {
  const [mode, set] = useState(p.mode), named = ['windows', 'cups', 'device'].includes(mode);
  return <><Choices legend="How is it connected?" name="mode" value={mode} onChange={set} options={[['till', 'Plugged into this till'], ['network', 'Network cable or Wi-Fi'], ['windows', 'USB on Windows'], ['cups', 'USB on Mac or Linux'], ['device', 'Linux device'], ['none', 'No printer']]} />
    <div hidden={mode !== 'till'}><p>Each till prints on its own printer. Pick the printer once on every till, in Devices.</p></div><div hidden={mode !== 'network'}><p>Hold the printer’s feed button while switching it on. It prints a page showing its IP address.</p><Field label="Printer address" name="address" value={p.address} placeholder="192.168.1.50" inputMode="decimal" /></div>
    <div hidden={!named}>{mode === 'windows' && <p>In Windows, open the printer’s properties, choose Sharing and give it a short name such as POS.</p>}<Field label="Printer name" name="name" value={p.name} /></div>
    <Row><Select label="Paper" name="width" options={[[42, 'Wide, 80 mm'], [48, 'Wide, small text'], [32, 'Narrow, 58 mm']]} value={p.width} /><Select label="£ sign, from the test page" name="pound" options={[['cp858', 'A'], ['cp437', 'B'], ['cp1252', 'C']]} value={p.pound} /></Row><Check name="cut" on={p.cut}>Printer cuts the paper</Check></>;
}
/** One box of a plug-in's form. */
function PlugBox({ f, value }) {
  if (f.type === 'checkbox') return <Check name={f.name} on={value}>{f.label}</Check>;
  if (f.type === 'select') return <Select label={f.label} name={f.name} options={f.options} value={value} />;
  return <Field label={f.label + (f.secret && f.saved ? ' (saved; leave empty to keep it)' : f.optional ? ' (optional)' : '')} name={f.name} value={f.secret ? '' : value} type={f.secret ? 'password' : f.type === 'url' ? 'url' : 'text'} autoComplete="off" maxLength={f.max ?? 500} required={!f.optional && !f.secret} placeholder={f.hint} />;
}
/** The form for any kind of plug-in, drawn from what the server says each one needs. */
function PlugForm({ k, first }) {
  const [name, set] = useState(first ?? k.chosen), p = k.plugins.find(x => x.name === name);
  return <><Choices legend="Which one?" name="provider" options={k.plugins.map(x => [x.name, x.title])} value={name} onChange={set} /><div className="stack" key={name}><p>{p.about}</p>{p.fields.filter(f => f.type !== 'choice').map(f => <PlugBox key={f.name} f={f} value={k.chosen === name ? k.values[f.name] : undefined} />)}</div><PasswordBox /></>;
}

/** Finish a pay summary: what somebody earned, before any tax. */
async function beforeTax(p, fix) {
  const r = await ask({ title: `${fix ? 'Correction' : 'Pay summary'} for ${p.name}`, pic: 'slip', ok: 'Send pay summary', body: <><p>{fix ? 'Enter only the difference. ' : p.minutes ? `${hm(p.minutes)} approved. ` : ''}This shows pay before tax. Your accountant works out tax and sends the official payslip.</p>{p.belowMinimum && <p className="bad">This is below the minimum wage for the hours worked.</p>}<Money label="Pay before tax" name="gross" value={p.gross} required /><Buttons><button type="submit" name="later" value="1">Save as draft</button><Pick value="discard" look="stop">Discard draft</Pick></Buttons></>,
    save: async f => { await api('/payslips/edit', { id: p.id, gross: pence(f.gross, 'Pay', fix), tax: 0, ni: 0, pension: 0, other: 0 }); if (f.later) return void toast('Draft saved'); await api('/payslips/issue', { id: p.id }); toast('Sent. They will get an email.'); } });
  if (r === 'discard') { await api('/payslips/discard', { id: p.id }); toast('Draft discarded'); }
  refresh();
}
/** What staff can be emailed about. */
const NOTICES = [['shifts', 'Their shifts are planned or changed'], ['hours', 'Their hours are checked or changed'], ['leave', 'Their holiday is answered']];

Object.assign(A, {
  /** Add a person or change one. */
  person: d => {
    const u = S.data.staff.find(x => x.id === Number(d.id)) ?? {}, can = [['sell', 'Use the till'], ['drawer', 'Open the drawer without a sale'], ['deliver', 'Book in deliveries'], ['adjust', 'Count and write off stock']];
    return ask({ title: u.id ? u.name : 'Add person', pic: 'people', ok: u.id ? 'Save' : 'Send invitation', body: <>{!u.id && <p>They get an email with a link to choose their own password.</p>}<Row><Field label="Name" name="name" value={u.name} required /><Field label="Email" name="email" value={u.email} type="email" required /></Row><Row><Select label="Role" name="role" options={[['staff', 'Staff'], ['manager', 'Manager'], ['owner', 'Owner']]} value={u.role} /><Money label="Manual sale limit" name="manualLimit" value={u.manualLimit ?? S.me.rules.manualLimit} required /></Row>
      <Row><Select label="Paid" name="payType" options={[['hourly', 'By the hour'], ['salaried', 'Yearly salary']]} value={u.payType} /><Money label="Hourly rate or yearly salary" name="payRate" value={u.payRate ?? 0} required /></Row><Select label="Minimum wage group" name="wageBand" options={[['21+', '21 or over'], ['18-20', '18 to 20'], ['under18', 'Under 18'], ['apprentice', 'Apprentice']]} value={u.wageBand} />
      <Row><Field label="Holiday days a year" name="leaveDays" value={u.leaveDays ?? S.me.rules.leaveDays} type="number" min="0" max="60" required /><PinBox label={u.id ? 'New till PIN (optional)' : 'Till PIN (optional)'} required={false} /></Row><Ticks legend="This employee can" options={can.map(([k, t]) => [`p_${k}`, t, u.perms?.[k] ?? true])} /><p className="muted">Managers and owners can always do these. Only owners see staff pay and settings.</p><Check name="canReports" on={u.canReports}>Can also see sales and profit</Check><Check name="stockAlerts" on={u.stockAlerts ?? true}>Gets stock alerts by email</Check>{u.id && <Check name="active" on={u.active}>Works here</Check>}</>,
      save: async f => { await api('/staff', { ...f, id: u.id, manualLimit: pence(f.manualLimit, 'Limit'), payRate: pence(f.payRate, 'Pay'), leaveDays: Number(f.leaveDays), canReports: !!f.canReports, stockAlerts: !!f.stockAlerts, active: u.id ? !!f.active : true, perms: Object.fromEntries(can.map(([k]) => [k, !!f[`p_${k}`]])), pin: f.pin || undefined }); toast(u.id ? 'Saved' : 'Invitation sent'); refresh(); } });
  },
  /** Send an invitation again. */
  inviteAgain: async d => { await api('/staff/invite', { id: Number(d.id) }); toast('Invitation sent again'); },
  /** Remove a leaver's details. */
  erase: async d => { const u = S.data.staff.find(x => x.id === Number(d.id)), r = await ask({ title: `Remove ${u.name}’s details?`, pic: 'shield', ok: 'Remove for good', body: <><p>Their name, email, password and pay rate are deleted now and cannot be brought back. Their sales stay under a number, because tax records must stay whole. If they were paid, their name stays locked away with their payslips until the law allows it to go.</p><PasswordBox /></>, save: f => api('/staff/erase', { id: u.id, password: f.password }) }); if (r) { toast(r.keptUntil ? `Removed. Pay records are kept until ${r.keptUntil}.` : 'Removed'); refresh(); } },
  /** Check somebody's hours and approve them. */
  hours: d => { const h = S.data.hours.find(x => x.id === Number(d.id)); return ask({ title: `${h.name}'s hours`, pic: 'hours', ok: 'Approve hours', body: <>{h.query && <p className="bad">They asked: {h.query}</p>}<Field label="Started" name="startedAt" value={localTime(h.startedAt)} type="datetime-local" required /><Field label="Finished" name="endedAt" value={localTime(h.endedAt)} type="datetime-local" required /><Field label="Unpaid break, minutes" name="breakMinutes" value={h.breakMinutes} type="number" min="0" required /></>, save: async f => { await api('/hours', { id: h.id, startedAt: new Date(f.startedAt).toISOString(), endedAt: new Date(f.endedAt).toISOString(), breakMinutes: Number(f.breakMinutes), approve: true }); toast('Hours approved'); refresh(); } }); },
  /** Start a payslip from approved hours. */
  draft: async () => { const p = await ask({ title: 'Prepare pay', ok: 'Work out pay', body: <><p>Uses approved hours that have not been paid yet.</p><Choices legend="What are you making?" name="kind" options={[['1', 'Pay summary before tax. Your accountant sends the official payslip'], ['0', 'Full payslip, with tax and deductions I type in']]} value={S.me.rules.payBeforeTax ? '1' : '0'} /><Select label="Employee" name="userId" options={S.data.staff.filter(u => u.payRate).map(u => [u.id, u.name])} /><Row><Field label="From" name="from" value={daysAgo(27)} type="date" required /><Field label="To" name="to" value={today()} type="date" required /></Row><Field label="Pay date" name="payDate" value={today()} type="date" required /></>, save: f => api('/payslips/draft', { from: f.from, to: f.to, payDate: f.payDate, userId: Number(f.userId), beforeTax: f.kind === '1' }) }); if (p) { S.data.slips.unshift(p); await A.slip({ id: p.id }); refresh(); } },
  /** Finish a draft payslip and issue it. */
  slip: async d => {
    const p = S.data.slips.find(x => x.id === Number(d.id)), fix = !!p.correction_of; if (p.before_tax) return beforeTax(p, fix);
    const r = await ask({ title: `${fix ? 'Correction' : 'Payslip'} for ${p.name}`, pic: 'slip', ok: 'Issue payslip', body: <><p>{fix ? 'Enter only the difference. ' : p.minutes ? `${hm(p.minutes)} approved. ` : ''}Copy tax, National Insurance and pension from your payroll software. This app does not work them out.</p>{p.belowMinimum && <p className="bad">This is below the minimum wage for the hours worked.</p>}
      <Money label="Gross pay" name="gross" value={p.gross} required /><Row><Money label="Income tax" name="tax" value={p.tax} required /><Money label="National Insurance" name="ni" value={p.ni} required /></Row><Row><Money label="Pension" name="pension" value={p.pension} required /><Money label="Other deductions" name="other" value={p.other_deductions} required /></Row><Field label="What the other deduction is for" name="otherNote" value={p.other_note} /><Check name="ok">These figures match my payroll software</Check><Buttons><button type="submit" name="later" value="1">Save as draft</button><Pick value="discard" look="stop">Discard draft</Pick></Buttons></>,
      save: async f => { await api('/payslips/edit', { id: p.id, gross: pence(f.gross, 'Gross pay', fix), tax: pence(f.tax, 'Tax', true), ni: pence(f.ni, 'National Insurance', fix), pension: pence(f.pension, 'Pension', fix), other: pence(f.other, 'Other deductions', fix), otherNote: f.otherNote }); if (f.later) return void toast('Draft saved'); await api('/payslips/issue', { id: p.id, figuresChecked: !!f.ok }); toast('Payslip issued. They will get an email.'); } });
    if (r === 'discard') { await api('/payslips/discard', { id: p.id }); toast('Draft discarded'); }
    refresh();
  },
  /** Download pay for a range of dates, to send to the accountant. */
  payFile: async () => { const f = await ask({ title: 'File for your accountant', pic: 'slip', ok: 'Download', body: <><p>A spreadsheet of hours and pay before tax for everyone paid between these dates.</p><Row><Field label="From" name="from" value={daysAgo(30)} type="date" required /><Field label="To" name="to" value={today()} type="date" required /></Row></> }); if (f) location.href = `/api/payroll.csv?from=${f.from}&to=${f.to}`; },
  /** Tell somebody their wages were sent. */
  sent: async d => { if (await ask({ title: 'Have you sent the wages?', ok: 'Yes, tell them', body: <p>This emails the employee. It does not move any money.</p> })) { await api('/payslips/sent', { id: Number(d.id) }); toast('They will get an email'); refresh(); } },
  /** Add a correction beside an issued payslip. */
  correct: async d => { const p = await ask({ title: 'Correct a payslip', ok: 'Continue', body: <><p>The original stays as it is. This adds a separate correction.</p><Field label="What was wrong?" name="note" required maxLength="200" /></>, save: f => api('/payslips/correct', { id: Number(d.id), note: f.note }) }); if (p) { S.data.slips.unshift(p); await A.slip({ id: p.id }); } },

  /** Say how the receipt printer is connected. */
  printer: () => { const p = S.data.printer; return ask({ title: 'Receipt printer', body: <PrinterForm p={p} />, save: async d => { await api('/settings', { key: 'printer', value: { mode: d.mode, address: d.address, name: d.name, port: p.port, width: Number(d.width), pound: d.pound, cut: !!d.cut } }); await reloadMe(); toast('Printer saved'); refresh(); } }); },
  /** Print a test page, or try to open the drawer. */
  test: async d => {
    const { job } = await api('/settings/test', { what: d.what }); toast('Sent to the printer'); await deliver(job);
    await new Promise(x => setTimeout(x, 2500)); const j = await api('/print/' + job);
    if (j.status === 'printed' && d.what !== 'page') { if (await ask({ title: 'Did the drawer open?', ok: 'Yes, use this socket', cancel: 'No', body: <p>If not, try the other socket. If neither works, check the drawer is unlocked and its cable is in the printer’s drawer port, not a phone or network socket.</p> })) { await api('/settings', { key: 'drawer', value: { ...S.data.drawer, pin: d.what === 'drawer1' ? 1 : 0 } }); toast('Drawer saved'); } }
    else if (j.status !== 'printed') toast(j.error ? `It did not work: ${j.error}` : S.me.shop.printsHere ? 'This till has not picked a printer yet. Choose it above.' : 'The print helper has not collected it. Check it is running.');
    refresh();
  },
  /** Make a new token for the print helper. */
  agent: async () => {
    const r = await ask({ title: 'Print helper', ok: 'Make a new token', body: <><p>The print helper is a small program on the computer beside the printer. A new token replaces the old one.</p><PasswordBox /></>, save: d => api('/settings/agent', d) }), at = location.origin;
    if (r) await ask({ title: 'Start the print helper', ok: 'Done', cancel: null, body: <><p>On that computer, open the project folder and run the command for its system. The token is shown only once.</p><Area label="Mac or Linux" name="unix" readOnly rows={3} value={`SERVER_URL=${at} AGENT_TOKEN=${r.token} npm run agent`} /><Area label="Windows PowerShell" name="windows" readOnly rows={4} value={`$env:SERVER_URL="${at}"; $env:AGENT_TOKEN="${r.token}"; npm run agent`} /></> });
  },
  /** Ask the print helper to look for printers. */
  findPrinters: async () => { await api('/settings/agent/find', {}); toast('Looking for printers'); refresh(); },
  /** When the drawer opens, and what receipts say. */
  drawerSet: () => { const { drawer: w, receipt: c } = S.data; return ask({ title: 'Drawer and receipts', body: <><Check name="openOnCard" on={w.openOnCard}>Also open the drawer for card sales</Check><p className="muted">Most shops leave this off, so the drawer opens less often.</p><Select label="Drawer signal" name="pulse" options={[[50, 'Normal'], [100, 'Longer, if it does not always open'], [200, 'Longest']]} value={w.pulse} /><Select label="Receipts" name="print" options={[['always', 'Print every time'], ['ask', 'Only when asked, from Recent sales']]} value={c.print} /><Check name="email" on={c.email}>Offer receipts by email</Check><Field label="Top line" name="header" value={c.header} maxLength="160" /><Field label="Bottom line" name="footer" value={c.footer} maxLength="160" /></>, save: async d => { await api('/settings', { key: 'drawer', value: { openOnCard: !!d.openOnCard, pin: w.pin, pulse: Number(d.pulse) } }); await api('/settings', { key: 'receipt', value: { print: d.print, header: d.header, footer: d.footer, email: !!d.email } }); toast('Saved'); refresh(); } }); },
  /** The shop's name, VAT number, nation and alcohol hours. */
  shopSet: () => { const s = S.data.shop; return ask({ title: 'Shop details', body: <><Field label="Shop name" name="name" value={s.name} required /><Field label="VAT number (optional)" name="vatNumber" value={s.vatNumber} /><p>Copy the alcohol hours from your premises licence.</p><Select label="Where is the shop?" name="nation" options={S.me.rules.nations.map(n => [n, WORDS[n]])} value={s.nation} /><Row><Field label="Alcohol from" name="alcoholFrom" value={s.alcoholFrom} type="time" required /><Field label="Alcohol until" name="alcoholTo" value={s.alcoholTo} type="time" required /></Row></>, save: async d => { await api('/settings', { key: 'shop', value: d }); await reloadMe(); toast('Saved'); refresh(); } }); },
  /** How long orders last, and when emails go. */
  stockSet: () => { const s = S.data.stock; return ask({ title: 'Ordering and emails', body: <><Field label="Days each order should last" name="coverDays" value={s.coverDays} type="number" min="1" max="60" required /><Field label="Send stock and daily emails from (hour, 0 to 23)" name="alertHour" value={s.alertHour} type="number" min="0" max="23" required /><Check name="summary" on={S.data.daily.summary}>Email owners a summary of yesterday</Check><Ticks legend="Email staff when" options={NOTICES.map(([k, t]) => [k, t, S.data.notices[k]])} /></>, save: async d => { await api('/settings', { key: 'stock', value: { coverDays: Number(d.coverDays), alertHour: Number(d.alertHour) } }); await api('/settings', { key: 'daily', value: { summary: !!d.summary } }); await api('/settings', { key: 'notices', value: Object.fromEntries(NOTICES.map(([k]) => [k, !!d[k]])) }); toast('Saved'); refresh(); } }); },
  /** Add a group of products, or change one of your own. */
  category: d => { const c = S.me.categories.find(x => x.id === Number(d.id)) ?? {}; return ask({ title: c.id ? 'Change category' : 'Add category', body: <><NameBox label="Name" name="name" value={c.name} required maxLength="40" /><Select label="VAT" name="vatRate" options={S.me.rules.vatRates.map(v => [v, v ? `${v}%` : 'No VAT'])} value={c.vat_rate ?? S.me.rules.vatRates.at(-1)} /><Select label="Age check" name="rule" options={Object.entries(S.me.rules.age).map(([k, v]) => [k, v.label])} value={c.rule ?? 'none'} /></>, save: async f => { await api('/categories', { id: c.id, name: f.name, rule: f.rule, vatRate: Number(f.vatRate) }); await reloadMe(); toast(c.id ? 'Category saved' : 'Category added'); refresh(); } }); },
  /** Choose and set up any plug-in. It is tried before it is switched on. */
  connect: async d => {
    const k = S.data.integrations.find(i => i.kind === d.kind), pic = { payments: 'card', catalogue: 'scanner', events: 'chart', accounts: 'chart', alerts: 'phone', shelf: 'printer' }[k.kind] ?? 'van'; let extra = {}, kept, question = null;
    for (;;) {
      const r = await ask({ title: question ? 'One more choice' : k.title, pic, ok: question ? 'Use this one' : 'Check and save',
        body: !question ? <PlugForm k={k} first={d.provider} /> : question.options.length ? <Choices legend="Found on your account" name={question.field} options={question.options.map(o => [o.id, `${o.name}${o.online === false ? ' (switched off)' : ''}`])} /> : <p>Nothing was found on that account yet. Add it there, then come back.</p>,
        save: async f => { if (question) { if (!question.options.length) return { none: true }; extra = { [question.field]: f[question.field] }; } else { const p = k.plugins.find(x => x.name === f.provider); kept = { kind: k.kind, provider: p.name, password: f.password, values: Object.fromEntries(p.fields.map(x => [x.name, x.type === 'checkbox' ? !!f[x.name] : f[x.name] ?? ''])) }; } return api('/settings/integration', { ...kept, values: { ...kept.values, ...extra } }); } });
      if (!r || r.none) return; if (r.choose) { question = r.choose; continue; }
      await reloadMe(); toast('Saved and switched on'); return refresh();
    }
  },
  /** Try a connection. */
  connectTest: async d => { await api('/settings/integration/test', { kind: d.kind }); toast('It answered. All good.'); },
  /** Make a key for another system. */
  keyNew: async () => { const all = Object.entries(S.me.rules.scopes), r = await ask({ title: 'Key for another system', pic: 'shield', ok: 'Make key', body: <><p>Lets accounting or stock software use this shop, and nothing more than you tick.</p><Field label="What is it for?" name="name" required maxLength="60" /><Ticks legend="It may" options={all.map(([k, t]) => [`p_${k}`, t])} /><PasswordBox /></>, save: f => api('/keys', { name: f.name, password: f.password, scopes: all.map(x => x[0]).filter(k => f[`p_${k}`]) }) }); if (r) { await ask({ title: 'Copy this key now', pic: 'shield', ok: 'I have saved it', cancel: null, body: <><p>It is shown once. Treat it like a password.</p><p className="key">{r.key}</p></> }); refresh(); } },
  /** Switch a key off. */
  keyStop: async d => { if (await ask({ title: 'Switch this key off?', pic: 'shield', ok: 'Switch off', body: <p>The other system stops working straight away.</p> })) { await api('/keys/revoke', { id: Number(d.id) }); toast('Key switched off'); refresh(); } },
});
