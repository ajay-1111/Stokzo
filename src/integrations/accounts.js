// Accounts packages. Each day goes across as one journal that always balances. The owner makes a small app at the company, then signs in there to agree.
import { config } from '../shared/Config.js';
import { fail } from '../shared/errors.js';
import { Registry } from '../shared/Registry.js';

/** Call one of the companies and read its answer. */
async function call(o, url, { method = 'POST', headers = {}, body } = {}) {
  let r; try { r = await (o.http ?? fetch)(url, { method, redirect: 'error', signal: AbortSignal.timeout(config.integrations.timeoutMs), headers: { Accept: 'application/json', ...headers }, body }); } catch { throw Object.assign(new Error('The accounts package could not be reached'), { http: 0 }); }
  const j = await r.json().catch(() => ({})); if (r.ok) return j; throw Object.assign(new Error(String(j.Detail ?? j.Elements?.[0]?.ValidationErrors?.[0]?.Message ?? j.Fault?.Error?.[0]?.Detail ?? j.error_description ?? j.error ?? `It answered ${r.status}`).slice(0, 200)), { http: r.status });
}
/** Swap a code or an old key for a new key. */
const swap = async (o, url, form) => { const j = await call(o, url, { headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: `Basic ${Buffer.from(`${o.client}:${o.secret}`).toString('base64')}` }, body: new URLSearchParams(form).toString() }); return { access: j.access_token, refresh: j.refresh_token, until: Date.now() + (j.expires_in ?? 1800) * 1000 - 60000 }; };
const FIELDS = [{ name: 'client', label: 'Client ID' }, { name: 'secret', label: 'Client secret', type: 'password', secret: true }];

/** No accounts package. Files can still be downloaded. */
const none = { name: 'none', title: 'Files only', about: 'Download each period as a file for your accountant, Xero, QuickBooks or Sage.', fields: [], /** Nothing to connect. */ link: () => fail('invalid', 'Choose an accounts package first'), /** Nothing to finish. */ finish: async () => fail('invalid', 'Choose an accounts package first'), /** Nothing to send. */ send: async () => fail('off', 'No accounts package is connected', 409) };
/** Xero, through its manual journals. */
const xero = { name: 'xero', title: 'Xero', about: 'Sends each day to Xero as a draft journal. Make a web app at developer.xero.com, and give it this server’s address as its redirect address.', fields: FIELDS,
  /** Where the owner goes to agree. */
  link: (o, back, state) => `https://login.xero.com/identity/connect/authorize?${new URLSearchParams({ response_type: 'code', client_id: o.client, redirect_uri: back, scope: 'offline_access accounting.manualjournals', state })}`,
  /** Keep the key and which company it is for. */
  async finish(o, { code, back }) { const t = await swap(o, 'https://identity.xero.com/connect/token', { grant_type: 'authorization_code', code, redirect_uri: back }), list = await call(o, 'https://api.xero.com/connections', { method: 'GET', headers: { Authorization: `Bearer ${t.access}` } }); return { ...t, company: list[0]?.tenantId ?? fail('accounts', 'No Xero organisation was chosen', 409), label: list[0].tenantName ?? '' }; },
  /** Get a fresh key. */
  renew: (o, t) => swap(o, 'https://identity.xero.com/connect/token', { grant_type: 'refresh_token', refresh_token: t.refresh }),
  /** Send one day. */
  send: (o, t, j) => call(o, 'https://api.xero.com/api.xro/2.0/ManualJournals', { headers: { Authorization: `Bearer ${t.access}`, 'Xero-Tenant-Id': t.company, 'Content-Type': 'application/json', 'Idempotency-Key': j.key }, body: JSON.stringify({ ManualJournals: [{ Narration: j.title, Date: j.day, Status: 'DRAFT', LineAmountTypes: 'NoTax', JournalLines: j.lines.map(l => ({ LineAmount: (l.debit - l.credit) / 100, AccountCode: l.code, Description: l.label })) }] }) }) };
/** QuickBooks Online, through its journal entries. Account codes are QuickBooks account numbers (Id). */
const quickbooks = { name: 'quickbooks', title: 'QuickBooks', about: 'Sends each day to QuickBooks Online as a journal. Make an app at developer.intuit.com, and give it this server’s address as its redirect address.', fields: FIELDS,
  /** Where the owner goes to agree. */
  link: (o, back, state) => `https://appcenter.intuit.com/connect/oauth2?${new URLSearchParams({ client_id: o.client, response_type: 'code', scope: 'com.intuit.quickbooks.accounting', redirect_uri: back, state })}`,
  /** Keep the key and which company it is for. */
  async finish(o, { code, back, company }) { if (!/^\d{5,25}$/.test(company ?? '')) fail('accounts', 'QuickBooks did not say which company', 409); return { ...await swap(o, 'https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer', { grant_type: 'authorization_code', code, redirect_uri: back }), company, label: `Company ${company}` }; },
  /** Get a fresh key. */
  renew: (o, t) => swap(o, 'https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer', { grant_type: 'refresh_token', refresh_token: t.refresh }),
  /** Send one day. */
  send: (o, t, j) => call(o, `https://quickbooks.api.intuit.com/v3/company/${t.company}/journalentry?requestid=${j.key}`, { headers: { Authorization: `Bearer ${t.access}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ TxnDate: j.day, PrivateNote: j.title, Line: j.lines.map(l => ({ DetailType: 'JournalEntryLineDetail', Amount: Math.abs(l.debit - l.credit) / 100, Description: l.label, JournalEntryLineDetail: { PostingType: l.debit > l.credit ? 'Debit' : 'Credit', AccountRef: { value: l.code } } })) }) }) };
/** Every accounts package. */
export const accounts = new Registry('Accounts package', ['link', 'finish', 'send']);
for (const p of [none, xero, quickbooks]) accounts.register(p);
