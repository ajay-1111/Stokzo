// Turns a queued email into a designed one. The plain text version is always sent with it.
import { readFileSync } from 'node:fs';
import { config } from '../shared/Config.js';
/** Make text safe to put inside HTML. */
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
/** The pictures an email can have, in assets/email. */
export const PICTURES = ['low', 'list', 'payslip', 'wages', 'daily', 'security', 'shifts', 'hours', 'receipt', 'support'];
const INK = '#1c1014', SOFT = '#6d5b60', LINE = '#f1e9eb', ROSE = '#fbf1f3', BRAND = '#9c1433', AMBER = '#a65a00';
const FONT = `font-family:'Albert Sans',-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif`;
/** One paragraph. */
const p = (text, style = '') => `<p style="margin:0 0 14px;font-size:16px;line-height:1.55;color:${SOFT};${style}">${esc(text)}</p>`;

/**
 * view: { pic, title, lead, stats: [[label, value]], groups: [{ title, items: [[name, detail, action]] }], tips: [[title, why]], note, button, shop }
 * Mail apps differ widely, so this uses tables, inline styles and a solid colour behind every gradient.
 */
export function renderEmail(view, { appUrl = '', picture = k => `cid:${k}@stokzo` } = {}) {
  const row = html => `<tr><td style="padding:0 32px">${html}</td></tr>`;
  const link = /^https?:\/\//.test(appUrl) ? (view.link?.startsWith(`${appUrl}/`) ? view.link : appUrl) : '';
  const stats = view.stats?.length ? row(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:4px 0 20px;background:${ROSE};border-radius:12px"><tr>${view.stats.map(([label, value]) => `<td style="padding:14px 16px;${FONT};font-size:13px;color:${SOFT};vertical-align:top">${esc(label)}<div style="font-size:21px;line-height:1.35;color:${INK}">${esc(value)}</div></td>`).join('')}</tr></table>`) : '';
  const groups = (view.groups ?? []).map(g => row(`<div style="font-size:14px;font-weight:600;color:${INK};padding:2px 0 6px">${esc(g.title)}</div><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:20px">${g.items.map(([name, detail, action]) => `<tr><td style="padding:10px 8px 10px 0;border-top:1px solid ${LINE};${FONT};font-size:15px;color:${INK}">${esc(name)}</td><td style="padding:10px 8px;border-top:1px solid ${LINE};${FONT};font-size:14px;color:${AMBER};white-space:nowrap" align="right">${esc(detail)}</td>${action === undefined ? '' : `<td style="padding:10px 0 10px 8px;border-top:1px solid ${LINE};${FONT};font-size:14px;font-weight:600;color:${INK};white-space:nowrap" align="right">${esc(action)}</td>`}</tr>`).join('')}</table>`)).join('');
  const tips = view.tips?.length ? row(`<div style="font-size:14px;font-weight:600;color:${INK};padding:2px 0 8px">Worth knowing</div>${view.tips.map(([t, why]) => `<div style="border-left:3px solid #ffbf47;padding:1px 0 1px 12px;margin-bottom:14px;font-size:15px;line-height:1.45;color:${INK}">${esc(t)}<div style="font-size:14px;color:${SOFT}">${esc(why)}</div></div>`).join('')}`) : '';
  const button = view.button && link ? row(`<table role="presentation" cellpadding="0" cellspacing="0" style="margin:4px 0 24px"><tr><td bgcolor="${BRAND}" style="border-radius:9px;background:${BRAND};background-image:linear-gradient(118deg,#560a2b,${BRAND})"><a href="${esc(link)}" style="display:inline-block;padding:13px 24px;${FONT};font-size:16px;font-weight:600;color:#ffffff;text-decoration:none">${esc(view.button)}</a></td></tr></table>`) : '';
  return `<!DOCTYPE html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>${esc(view.title)}</title></head>
<body style="margin:0;padding:0;background:#ffffff;${FONT}"><div style="display:none;max-height:0;overflow:hidden">${esc(view.lead)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#ffffff"><tr><td align="center" style="padding:20px 10px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;border:1px solid ${LINE};border-radius:16px;overflow:hidden;${FONT}">
<tr><td bgcolor="${BRAND}" style="height:5px;line-height:5px;font-size:0;background:${BRAND};background-image:linear-gradient(90deg,#560a2b,${BRAND} 46%,#cf3f1b 84%,#ffbf47)">&nbsp;</td></tr>
<tr><td style="padding:18px 32px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="${FONT};font-size:20px;font-weight:700;letter-spacing:-.8px;color:${INK}">${esc(config.app.name)}</td><td align="right" style="${FONT};font-size:14px;color:${SOFT}">${esc(view.shop)}</td></tr></table></td></tr>
<tr><td><img src="${picture(view.pic)}" width="600" alt="" style="display:block;width:100%;height:auto;border:0"></td></tr>
<tr><td style="padding:26px 32px 0"><h1 style="margin:0 0 8px;font-size:25px;line-height:1.25;font-weight:500;letter-spacing:-.5px;color:${INK}">${esc(view.title)}</h1>${p(view.lead)}</td></tr>
${stats}${groups}${tips}${button}${view.note ? row(p(view.note, 'font-size:13px;word-break:break-word')) : ''}
<tr><td bgcolor="${ROSE}" style="padding:16px 32px;background:${ROSE};font-size:13px;line-height:1.5;color:${SOFT}">Sent by ${esc(config.app.title)} for ${esc(view.shop)}.</td></tr>
</table></td></tr></table></body></html>`;
}

/** Pictures already read from disk. */
const saved = {};
/** What goes to the mail library for one queued email. */
export function message(m, { appUrl }) {
  const base = { to: m.recipient, subject: m.subject, text: m.body }, view = m.view ? JSON.parse(m.view) : null;
  if (!view || !PICTURES.includes(view.pic)) return base;
  saved[view.pic] ??= readFileSync(new URL(`../../assets/email/${view.pic}.png`, import.meta.url));
  return { ...base, html: renderEmail(view, { appUrl }), attachments: [{ filename: `${view.pic}.png`, content: saved[view.pic], cid: `${view.pic}@stokzo`, contentDisposition: 'inline' }] };
}
