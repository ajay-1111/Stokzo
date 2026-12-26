// Every address the screens can call: [method, path, who, handler, does it change the dashboard?]
//   who: staff, manager or owner is the lowest role allowed. "staff+" is anyone signed in with a password, not a PIN.
//        "reports" is the owner, or someone allowed to see reports. PIN sign-ins always act as staff.
import { fail } from '../shared/errors.js';
import { config } from '../shared/Config.js';
import { sha } from '../shared/tokens.js';
import { local } from '../shared/Clock.js';
import { audit } from '../shared/AuditTrail.js';
import { Guard } from '../shared/Guard.js';
import * as push from '../modules/push.js';
import * as facing from '../modules/screens.js';
import * as sensing from '../modules/sensors.js';
import * as trip from '../modules/trips.js';
import * as shelving from '../modules/shelves.js';
import * as cams from '../modules/cameras.js';
import * as insurance from '../modules/insurance.js';
import * as ids from '../modules/idcheck.js';
import * as legal from '../modules/legal.js';
import * as plans from '../modules/plans.js';
import * as talking from '../modules/talk.js';
import * as sales from '../modules/sales.js';
import * as stock from '../modules/stock.js';
import * as orders from '../modules/orders.js';
import * as imports from '../modules/products-import.js';
import * as customers from '../modules/customers.js';
import * as gifts from '../modules/gifts.js';
import * as receipts from '../modules/receipts.js';
import * as services from '../modules/services.js';
import * as money from '../modules/money.js';
import * as books from '../modules/accounts.js';
import * as care from '../modules/care.js';
import * as tabs from '../modules/tabs.js';
import * as deposits from '../modules/deposits.js';
import * as rescue from '../modules/rescue.js';
import * as counting from '../modules/counts.js';
import * as invoices from '../modules/invoices.js';
import * as papers from '../modules/papers.js';
import * as asks from '../modules/asks.js';
import * as circles from '../modules/circles.js';
import * as web from '../modules/weborders.js';
import * as tickets from '../modules/tickets.js';
import * as help from '../modules/help.js';
import { inspectionPack } from '../modules/inspection.js';
import * as undoing from '../modules/undo.js';
import * as devices from '../modules/devices.js';
import * as edit from '../modules/products-edit.js';
import * as people from '../modules/people.js';
import * as payroll from '../modules/payroll.js';
import * as rota from '../modules/rota.js';
import * as reports from '../modules/reports.js';
import * as setup from '../modules/settings.js';
import * as account from '../modules/account.js';
import * as business from '../modules/business.js';
import * as privacy from '../modules/privacy.js';
import { verifyRecords, checkSeal } from '../modules/records.js';
import { KINDS } from '../integrations/index.js';
import { APPS } from '../integrations/delivery.js';
import { safetyCheck } from '../modules/safety.js';

export { NEEDS } from './needs.js';
/** How senior each role is. */
export const RANK = { staff: 1, manager: 2, owner: 3 };
/** A handler that answers a live stream itself returns this. */
export const STREAM = Symbol('stream');

/** Who is signed in, what they may do, and the rules the till needs, including when it is offline. */
async function me(c) {
  const { db, shop } = c, cfg = await setup.settings(db, shop.id), pay = cfg.payments, payments = KINDS.payments.registry;
  return {
    user: { id: c.person.id, name: c.person.name, role: c.person.role, lang: c.person.lang, auth: c.auth, manualLimit: c.person.manual_limit, perms: people.permsOf(c.person), reports: c.level === 3 || (c.auth === 'password' && !!c.person.can_reports), hasEmail: !!c.person.email_enc, twoStep: !!c.person.totp_on, needsTwoStep: config.security.ownersNeedTwoStep && c.person.role === 'owner' && !c.person.totp_on },
    shop: { id: shop.id, name: shop.name, timezone: shop.timezone, nation: shop.nation, alcoholFrom: shop.alcohol_from, alcoholTo: shop.alcohol_to, linkedCard: payments.get(pay.provider).linked, practice: payments.get(pay.provider).linked && !pay.live, printer: cfg.printer.mode !== 'none', printsHere: cfg.printer.mode === 'till', askReceipt: cfg.receipt.print === 'ask', lookup: cfg.catalogue.provider !== 'none', loyalty: cfg.loyalty.on ? cfg.loyalty : null, gifts: cfg.gifts.on, services: cfg.services.on, emailReceipts: cfg.receipt.email, tabs: cfg.tabs.on, takesBack: cfg.deposit.returns && local(shop.timezone).date >= config.deposit.from, web: cfg.web.on || Object.keys(APPS).some(k => cfg[k].provider !== 'none'), kiosk: cfg.kiosk.on, screen: { ...cfg.screen, charity: cfg.screen.charity && cfg.services.on.includes('charity') }, digital: ids.digitalRules(shop, cfg.idcheck.provider), cameras: cfg.cameras.list.length > 0 },
    terms: c.level === 3 ? await legal.legalDue(db) : [], late: c.level === 3 && config.plans.provider !== 'none' ? (await db.get('SELECT standing,late_since FROM my_plan()')).late_since : null,
    rules: { deposit: config.deposit, tabMost: config.tabs.ceiling, photoBytes: config.invoice.photoBytes, age: config.age.rules, looksOver: config.age.looksOver, reasons: config.till.reasons, vatRates: config.tax.vatRates, maxQty: config.till.maxQty, passwordMin: config.security.passwordMin, replyDays: config.privacy.replyDays, breachHours: config.privacy.breachHours, leaveDays: config.pay.defaultLeaveDays, payBeforeTax: config.pay.beforeTax, labels: config.printing.labels, listMost: config.lists.most, noPoints: config.loyalty.never, neverShown: config.customerScreen.never, screenMs: config.customerScreen.refreshMs, gifts: config.gifts, services: config.services, scaleLabels: config.till.scaleLabels, maxGrams: config.till.maxGrams, manualLimit: config.till.manualLimit, scopes: setup.SCOPES, nations: setup.NATIONS },
    news: await tickets.newsNow(db), cuts: await rescue.liveReductions(db, local(shop.timezone).date), deals: await stock.liveDeals(db, shop, local(shop.timezone).date), shops: await business.myShops({ db, user: c.person }),
    categories: await db.all('SELECT id,name,vat_rate,rule,shop_id IS NOT NULL AS own FROM categories ORDER BY id'), suppliers: await db.all('SELECT id,name,lead_days FROM suppliers ORDER BY name'),
    team: await db.all('SELECT id,name,role FROM people WHERE active=1 ORDER BY name'),
    shift: await db.get('SELECT id,opened_at,float_pence FROM shifts WHERE user_id=? AND closed_at IS NULL', c.person.id) ?? null,
    clockedIn: !!await db.get('SELECT 1 FROM time_entries WHERE user_id=? AND ended_at IS NULL', c.person.id),
  };
}

/** Check that nothing was altered, and an old seal if one is given. */
async function checkRecords({ db, shop, user }, b) {
  const r = await verifyRecords(db), out = { ...r, sealOk: b.seal ? await checkSeal(db, b.seal) : null };
  await audit(db, shop.id, user.id, 'records_checked', '', { ok: r.ok, sealOk: out.sealOk }); return out;
}

/** The whole table. */
export const routes = ({ live, cookies }) => [
  ['GET', '/api/me', 'staff', me],
  ['POST', '/api/logout', 'staff', async c => { await c.db.run('DELETE FROM sessions WHERE token_hash=?', sha(c.sid)); await audit(c.db, c.shop.id, c.user.id, 'signed_out'); cookies.clear(c.res); return { ok: true }; }],
  ['POST', '/api/switch', 'staff', async (c, b) => { cookies.set(c.res, await account.switchPerson(c, b)); return { ok: true }; }],
  ['POST', '/api/password', 'staff+', account.changePassword], ['POST', '/api/pin', 'staff+', account.changePin], ['POST', '/api/two-step', 'staff+', account.twoStep],
  ['GET', '/api/my/devices', 'staff+', account.mySessions], ['POST', '/api/my/devices/end', 'staff+', account.endSession],

  ['GET', '/api/products', 'staff', stock.products], ['POST', '/api/products', 'manager', stock.saveProduct, true],
  ['POST', '/api/products/import', 'manager', imports.importProducts, true], ['POST', '/api/products/lookup', 'staff', imports.lookupBarcode],
  ['POST', '/api/products/change', 'manager', edit.changeProducts, true], ['GET', '/api/products/history', 'manager', edit.priceHistory], ['POST', '/api/labels/done', 'manager', edit.labelsDone],
  ['GET', '/api/labels.pdf', 'manager', async (c, b, _, q) => ({ raw: await edit.labels(c, q), type: 'application/pdf', name: 'shelf-labels.pdf' })],
  ['POST', '/api/suppliers', 'manager', stock.saveSupplier], ['GET', '/api/suppliers', 'manager', stock.suppliers],
  ['POST', '/api/stock/receive', 'staff', stock.receive, true], ['POST', '/api/stock/adjust', 'staff', stock.adjust, true],
  ['GET', '/api/stock/order', 'manager', stock.orderList], ['GET', '/api/stock/expiring', 'staff', stock.expiringSoon], ['POST', '/api/stock/expiring', 'staff', stock.clearBatch, true],
  ['GET', '/api/orders', 'manager', orders.orders], ['POST', '/api/orders', 'manager', orders.createOrder], ['POST', '/api/orders/send', 'manager', orders.sendOrder], ['POST', '/api/orders/receive', 'staff', orders.receiveOrder, true], ['POST', '/api/orders/cancel', 'manager', orders.cancelOrder],
  ['GET', '/api/transfers', 'staff', orders.transfers], ['POST', '/api/transfers', 'manager', orders.sendTransfer, true], ['POST', '/api/transfers/finish', 'staff', orders.finishTransfer, true],
  ['GET', '/api/deals', 'manager', orders.deals], ['POST', '/api/deals', 'manager', orders.saveDeal],

  ['POST', '/api/sales/check', 'staff', async (c, b) => { const s = await sales.checkBasket(c, { ...b, offline: false }); return { total: s.total, due: s.due, vat: s.vat, points: s.points }; }],
  ['POST', '/api/sales', 'staff', sales.createSale, true], ['GET', '/api/sales', 'staff', sales.recentSales],
  ['GET', /^\/api\/sales\/([0-9a-f-]{36})$/, 'staff', (c, b, id) => sales.saleDetail(c, id)], ['POST', /^\/api\/sales\/([0-9a-f-]{36})\/print$/, 'staff', (c, b, id) => sales.reprint(c, id)],
  ['POST', /^\/api\/sales\/([0-9a-f-]{36})\/email$/, 'staff', receipts.emailReceipt],
  ['POST', '/api/customers/find', 'staff', customers.findCustomer], ['POST', '/api/customers', 'staff', customers.saveCustomer], ['GET', '/api/customers', 'manager', customers.customers], ['POST', '/api/customers/points', 'manager', customers.adjustPoints], ['POST', '/api/customers/erase', 'manager', customers.eraseCustomer], ['GET', /^\/api\/customers\/(\d{1,9})\/data$/, 'manager', customers.customerData],
  ['POST', '/api/gifts/check', 'staff', gifts.checkGift], ['GET', '/api/gifts', 'manager', gifts.gifts], ['GET', '/api/gifts/history', 'manager', gifts.giftHistory], ['POST', '/api/gifts/block', 'manager', gifts.blockGift],
  ['GET', '/api/services', 'manager', (c, b, _, q) => services.serviceReport(c, q)], ['GET', '/api/services.csv', 'manager', async (c, b, _, q) => ({ raw: await services.servicesCsv(c, q), type: 'text/csv; charset=utf-8', name: `services-${q.from}-to-${q.to}.csv` })],
  ['POST', '/api/refunds', 'staff', sales.refund, true], ['GET', '/api/manual', 'manager', sales.toFix], ['POST', '/api/manual', 'manager', sales.fixManual, true],
  ['POST', '/api/card', 'staff', sales.takeCard], ['GET', /^\/api\/card\/([0-9a-f-]{36})$/, 'staff', (c, b, id) => sales.lookupCard(c, id)], ['POST', /^\/api\/card\/([0-9a-f-]{36})\/cancel$/, 'staff', (c, b, id) => sales.cancelCard(c, id)],
  ['POST', /^\/api\/card\/([0-9a-f-]{36})\/signature$/, 'staff', (c, b, id) => sales.signCard(c, id, b.accepted === true)],
  ['GET', /^\/api\/print\/(\d{1,15})$/, 'staff', async (c, b, id) => await c.db.get('SELECT status,error FROM print_jobs WHERE id=?', Number(id)) ?? fail('missing', 'Not found', 404)],
  ['POST', /^\/api\/print\/(\d{1,15})\/take$/, 'staff', (c, b, id) => devices.takePrint(c, id)], ['POST', /^\/api\/print\/(\d{1,15})\/done$/, 'staff', (c, b, id) => devices.printDone(c, id, b)], ['POST', '/api/settings/agent/find', 'owner', devices.findPrinters],
  ['GET', '/api/undo', 'staff', undoing.undoList], ['POST', /^\/api\/undo\/(\d{1,15})$/, 'staff', undoing.undo, true],
  ['POST', '/api/shift/open', 'staff', sales.openShift, true], ['POST', '/api/shift/close', 'staff', sales.closeShift, true], ['POST', '/api/drawer', 'staff', sales.drawer, true],

  ['POST', '/api/log', 'staff', reports.addEntry, true], ['GET', '/api/logs', 'manager', reports.logs], ['GET', '/api/dashboard', 'reports', reports.dashboard],
  ['GET', '/api/reports', 'reports', async (c, b, _, q) => { const r = await reports.report(c, q); if (q.format !== 'csv') return r; await audit(c.db, c.shop.id, c.user.id, 'report_downloaded', r.group, { from: r.from, to: r.to }); return { raw: reports.toCsv(r), type: 'text/csv; charset=utf-8', name: `${r.group}-${r.from}-to-${r.to}.csv` }; }],
  ['GET', '/api/events', 'reports', c => { live.add(c.shop.id, c.res, async () => !!await c.db.get('SELECT 1 FROM session_get(?,make_interval(mins=>?))', sha(c.sid), config.security.session.idleMinutes)); return STREAM; }],

  ['POST', '/api/clock', 'staff', people.clock, true], ['GET', '/api/my/hours', 'staff', people.myHours], ['POST', '/api/my/hours/query', 'staff', people.queryHours],
  ['GET', '/api/my/payslips', 'staff+', payroll.myPayslips], ['GET', /^\/api\/payslips\/(\d{1,9})\.pdf$/, 'staff+', async (c, b, id) => ({ raw: await payroll.payslipPdf(c, Number(id)), type: 'application/pdf', name: `payslip-${id}.pdf` })],
  ['GET', '/api/rota', 'staff', rota.week], ['POST', '/api/rota', 'manager', rota.saveShift], ['POST', '/api/rota/remove', 'manager', rota.removeShift], ['POST', '/api/rota/copy', 'manager', rota.copyWeek],
  ['GET', '/api/my/shifts', 'staff', rota.myShifts], ['GET', '/api/my/leave', 'staff', rota.myLeave], ['POST', '/api/my/leave', 'staff', rota.askLeave], ['POST', '/api/my/leave/cancel', 'staff', rota.cancelLeave], ['GET', '/api/leave', 'manager', rota.allLeave], ['POST', '/api/leave', 'manager', rota.decideLeave],

  ['GET', '/api/settings', 'owner', setup.getAll], ['POST', '/api/settings', 'owner', setup.saveSettings, true], ['POST', '/api/settings/integration', 'owner', setup.saveIntegration, true], ['POST', '/api/settings/integration/test', 'owner', setup.testIntegration],
  ['POST', '/api/settings/test', 'owner', setup.testPrinter], ['POST', '/api/settings/agent', 'owner', setup.newAgentToken], ['POST', '/api/categories', 'owner', setup.saveCategory], ['POST', '/api/keys', 'owner', setup.newKey], ['POST', '/api/keys/revoke', 'owner', setup.revokeKey],
  ['GET', '/api/safety', 'owner', safetyCheck], ['POST', '/api/sign-out-everyone', 'owner', account.signOutEverywhere], ['GET', '/api/security', 'owner', account.securityLog], ['POST', '/api/records/check', 'owner', checkRecords],
  ['GET', '/api/audit', 'owner', async (c, b, _, q) => { if (q.format === 'csv') await audit(c.db, c.shop.id, c.user.id, 'records_downloaded', '', { from: q.from, to: q.to }); return reports.auditSearch(c, q); }],
  ['GET', '/api/staff', 'owner', people.staffList], ['POST', '/api/staff', 'owner', people.saveStaff], ['POST', '/api/staff/invite', 'owner', account.reinvite], ['GET', '/api/hours', 'owner', people.allHours], ['POST', '/api/hours', 'owner', people.editHours, true],
  ['GET', '/api/payslips', 'owner', payroll.allPayslips], ['GET', '/api/payroll.csv', 'owner', async (c, b, _, q) => ({ raw: await payroll.payrollCsv(c, q), type: 'text/csv; charset=utf-8', name: `pay-${q.from}-to-${q.to}.csv` })], ['POST', '/api/payslips/draft', 'owner', payroll.draftPayslip], ['POST', '/api/payslips/edit', 'owner', payroll.editPayslip], ['POST', '/api/payslips/discard', 'owner', payroll.discardPayslip], ['POST', '/api/payslips/issue', 'owner', payroll.issuePayslip], ['POST', '/api/payslips/sent', 'owner', payroll.wagesSent], ['POST', '/api/payslips/correct', 'owner', payroll.correctPayslip],
  ['GET', '/api/shops', 'owner', business.allShops], ['POST', '/api/shops', 'owner', business.addShop], ['POST', '/api/shops/open', 'staff+', business.openShop], ['GET', '/api/access', 'owner', business.access], ['POST', '/api/access', 'owner', business.setAccess],

  ['GET', '/api/privacy', 'staff', privacy.notice], ['GET', '/api/my/data', 'staff+', privacy.myData], ['POST', '/api/my/privacy', 'staff', privacy.askPrivacy],
  ['GET', /^\/api\/staff\/(\d{1,9})\/data$/, 'owner', privacy.staffData], ['POST', '/api/staff/erase', 'owner', privacy.erase], ['GET', '/api/privacy/requests', 'owner', privacy.register], ['POST', '/api/privacy/requests', 'owner', privacy.saveRequest], ['POST', '/api/privacy/requests/update', 'owner', privacy.updateRequest],

  ['GET', '/api/bills', 'owner', money.bills], ['POST', '/api/bills', 'owner', money.saveBill], ['POST', '/api/bills/pay', 'owner', money.payBill], ['POST', '/api/bills/remove', 'owner', money.dropBill],
  ['GET', '/api/losses', 'reports', (c, b, _, q) => money.losses(c, q)], ['GET', '/api/cash-ahead', 'owner', money.cashAhead], ['POST', '/api/try', 'owner', money.tryIt],
  ['GET', '/api/accounts', 'owner', books.accountsView], ['GET', '/api/accounts.csv', 'owner', books.accountsFile], ['POST', '/api/accounts/connect', 'owner', books.connectAccounts], ['POST', '/api/accounts/finish', 'owner', books.finishAccounts], ['POST', '/api/accounts/send', 'owner', books.sendAccounts],
  ['GET', '/api/checks', 'staff', care.checks], ['POST', '/api/checks/do', 'staff', care.doCheck, true], ['POST', '/api/checks', 'manager', care.saveCheck], ['GET', '/api/recalls', 'staff', care.recalls], ['POST', '/api/recalls', 'manager', care.startRecall, true], ['POST', '/api/recalls/end', 'manager', care.endRecall, true],
  ['GET', '/api/staff-records', 'owner', care.staffRecords], ['POST', '/api/staff-records', 'owner', care.saveStaffRecord], ['POST', '/api/staff-records/remove', 'owner', care.dropStaffRecord], ['GET', '/api/laws', 'manager', care.laws], ['POST', '/api/laws', 'owner', care.lawDone], ['GET', '/api/inspection.pdf', 'owner', inspectionPack],
  ['GET', '/api/tabs', 'staff', tabs.tabs], ['POST', '/api/tabs', 'manager', tabs.saveTab], ['GET', '/api/tabs/history', 'manager', tabs.tabHistory], ['POST', '/api/tabs/write-off', 'owner', tabs.writeOffTab], ['GET', '/api/deposits', 'manager', (c, b, _, q) => deposits.depositReport(c, q)],
  ['GET', '/api/rescue', 'manager', rescue.rescues], ['POST', '/api/rescue', 'manager', rescue.reduce, true], ['POST', '/api/rescue/end', 'manager', rescue.endReduction, true], ['GET', '/api/rescue.pdf', 'manager', rescue.reductionLabels],
  ['GET', '/api/counts', 'manager', counting.missing], ['GET', '/api/counts/today', 'staff', counting.toCount], ['POST', '/api/deliveries/check', 'staff', invoices.readInvoice], ['POST', '/api/deliveries', 'manager', invoices.bookInvoice, true], ['GET', '/api/claims', 'manager', invoices.claims], ['POST', '/api/claims', 'manager', invoices.updateClaim],
  ['GET', '/api/papers', 'staff', papers.papers], ['POST', '/api/papers', 'staff', papers.savePapers, true], ['GET', '/api/asks', 'manager', asks.askedList], ['POST', '/api/asks', 'staff', asks.askedFor], ['POST', '/api/asks/done', 'manager', asks.askDone],
  ['GET', '/api/groups', 'manager', circles.circles], ['POST', '/api/groups', 'owner', circles.makeCircle], ['POST', '/api/groups/join', 'owner', circles.joinCircle], ['POST', '/api/groups/leave', 'owner', circles.leaveCircle], ['POST', '/api/groups/post', 'manager', circles.postCircle], ['POST', '/api/groups/reply', 'manager', circles.replyCircle], ['POST', '/api/groups/answer', 'manager', circles.answerCircle, true], ['POST', '/api/groups/close', 'manager', circles.closePost],
  ['GET', '/api/web-orders', 'staff', web.webOrders], ['GET', '/api/web-orders/waiting', 'staff', web.waitingOrders], ['POST', '/api/web-orders/change', 'staff', web.changeOrder, true],
  ['GET', '/api/support', 'staff', tickets.shopHelp], ['POST', '/api/support', 'staff', tickets.askHelp], ['GET', '/api/support/ticket', 'staff', tickets.shopTicket], ['GET', '/api/support/file', 'staff', tickets.shopFile], ['POST', '/api/support/say', 'staff', tickets.shopSays], ['POST', '/api/support/change', 'staff', tickets.shopChanges],
  ['POST', '/api/talk', 'staff', talking.talk],
  ['GET', '/api/alerts', 'staff', push.pushView], ['POST', '/api/alerts', 'staff', push.pushOn], ['POST', '/api/alerts/off', 'staff', push.pushOff],
  ['GET', '/api/screens', 'staff', facing.screens], ['POST', '/api/screens', 'staff', facing.pairScreen], ['POST', '/api/screens/show', 'staff', facing.showScreen], ['POST', '/api/screens/end', 'staff', facing.endScreen],
  ['POST', '/api/id-check', 'staff', ids.startId], ['GET', '/api/id-check', 'staff', ids.lookId],
  ['GET', '/api/sensors', 'staff', sensing.sensors],
  ['GET', '/api/trip', 'manager', trip.trips], ['POST', '/api/trip/order', 'manager', trip.orderTrip], ['POST', '/api/trip/price', 'manager', trip.savePrice], ['POST', '/api/trip/list', 'manager', trip.importPrices], ['POST', '/api/trip/link', 'owner', trip.saveLink], ['POST', '/api/trip/ask', 'manager', trip.askPrices],
  ['GET', '/api/shelves', 'staff', shelving.shelves], ['GET', '/api/shelves/photo', 'staff', shelving.shelfPhoto], ['POST', '/api/shelves', 'manager', shelving.saveShelf], ['POST', '/api/shelves/remove', 'manager', shelving.dropShelf],
  ['GET', '/api/moments', 'manager', cams.moments], ['POST', '/api/moments/looked', 'manager', cams.cameraLooked],
  ['GET', '/api/claim', 'owner', insurance.claimView], ['GET', '/api/claim.pdf', 'owner', insurance.claimPack],
  ['GET', '/api/terms', 'owner', legal.accepted], ['POST', '/api/terms', 'owner', legal.acceptLegal],
  ['GET', '/api/plan', 'owner', plans.myPlan], ['POST', '/api/plan/start', 'owner', plans.startPlan], ['POST', '/api/plan/manage', 'owner', plans.managePlan], ['POST', '/api/plan/shops', 'owner', plans.resizePlan],
  ['POST', '/api/language', 'staff', help.setLanguage], ['POST', '/api/help-pin', 'staff+', help.setHelpPin], ['POST', '/api/look', 'staff', help.quietCheck], ['POST', '/api/own-pin', 'staff', async (c, b) => { if (!await Guard.pin(c.db, c.person, b.pin) && !await help.wasHelpPin(c.db, c.shop, c.person, b.pin)) fail('wrong', 'That PIN is not right', 403); return { ok: true }; }],
];
