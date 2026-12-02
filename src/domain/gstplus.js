// GST working aids (Practice OS 04): GST Readiness / Return Completion Checklist, e-invoice & e-way bill records,
// GSTR-9 annual summary from books. Records only — IRN / EWB generation is simulated; real generation needs an
// authorised IRP / GSP connection (blueprint §9: do not claim direct filing until integrated and tested).
import { registers, gstSummary, findTagged, balances, REGISTER_TYPES } from './ledger.js'
import { reconcile2b } from './gst2b.js'
import { obligationState, effectiveDue } from './compliance.js'
import { fyMonths, monthEnd, fmtMonth, diffDays } from '../lib/dates.js'

export const EINV_THRESHOLD_CR = 5 // aggregate turnover above which B2B invoices need an IRN (demo master value)
export const EWB_THRESHOLD = 5000000 // ₹50,000 in paise — goods movement value for e-way bill

// Return completion checklist for one client and month: each item is computed from data, not ticked by hand.
export function gstReadiness(db, entityId, month, today) {
  const e = db.entities.find((x) => x.id === entityId)
  const books = db.books; const hasBooks = !!books.settings[entityId]
  const from = `${month}-01`, to = monthEnd(from)
  const items = []
  const add = (key, label, ok, detail, link) => items.push({ key, label, ok, detail, link })
  const reqs = db.docRequests.filter((r) => r.entityId === entityId && ['sales_register', 'purchase_register', 'bank_statement'].includes(r.docType) && (r.period === fmtMonth(month) || r.title.includes(fmtMonth(month))))
  const open = reqs.filter((r) => r.status !== 'accepted')
  add('docs', 'Sales, purchase & bank data received', !open.length, open.length ? `${open.length} request(s) pending: ${open.map((r) => r.title.split(' — ')[0]).join(', ')}` : reqs.length ? 'all accepted' : hasBooks ? 'books maintained by the firm' : 'no requests raised', `/documents?view=requests&entity=${entityId}`)
  if (hasBooks) {
    const drafts = books.journals.filter((j) => j.entityId === entityId && j.status !== 'posted' && j.date >= from && j.date <= to && [...REGISTER_TYPES.sales, ...REGISTER_TYPES.purchase].includes(j.type))
    add('drafts', 'All sales & purchase vouchers posted', !drafts.length, drafts.length ? `${drafts.length} unposted voucher(s) in ${fmtMonth(month)}` : 'nothing pending', `/accounting/${entityId}/daybook?status=submitted`)
    const sales = registers(books, entityId, { from, to, kind: 'sales' })
    const noGstin = sales.filter((r) => !r.gstin && r.total > 25000000)
    add('b2b', 'B2B invoices carry buyer GSTIN', !noGstin.length, noGstin.length ? `${noGstin.length} large invoice(s) without GSTIN` : `${sales.length} invoices checked`, `/accounting/${entityId}/gst`)
    const r2b = reconcile2b(books, entityId, month)
    add('2b', 'Purchase ITC reconciled with GSTR-2B', r2b.available && r2b.summary.exceptions === 0, r2b.available ? `${r2b.summary.matched} matched · ${r2b.summary.exceptions} exception(s) · ITC at risk ₹${Math.round(r2b.summary.atRisk / 100).toLocaleString('en-IN')}` : 'GSTR-2B not imported', `/accounting/${entityId}/gst`)
    const blocked = registers(books, entityId, { from, to, kind: 'purchase' }).filter((r) => r.itc && /motor|food|club|gift|personal/i.test(r.party))
    add('blocked', 'Blocked credits (17(5)) reviewed', !blocked.length, blocked.length ? `${blocked.length} purchase(s) to review for blocked ITC` : 'none flagged', `/accounting/${entityId}/gst`)
    const s = gstSummary(books, entityId, { from, to })
    const rcm = s.rcm.cgst + s.rcm.sgst + s.rcm.igst
    add('rcm', 'Reverse-charge liability identified', true, rcm ? `RCM ₹${Math.round(rcm / 100).toLocaleString('en-IN')} included in liability` : 'no RCM purchases', `/accounting/${entityId}/gst`)
    const cash = findTagged(books, entityId, 'bank') || books.accounts.find((a) => a.entityId === entityId && a.group === 'bank_accounts')
    const bal = cash ? (balances(books, entityId, { to: today < to ? today : to }).get(cash.id)?.closing || 0) : 0
    add('cash', 'Funds available for net GST payable', bal >= s.netPayable, `net payable ₹${Math.round(s.netPayable / 100).toLocaleString('en-IN')} · bank ₹${Math.round(bal / 100).toLocaleString('en-IN')}`, `/accounting/${entityId}/banking`)
    const einv = einvoiceRegister(db, entityId, { from, to }).filter((x) => x.required && !x.irn)
    add('einv', 'IRN generated for e-invoice-mandatory invoices', !einv.length, (e?.turnoverCr || 0) >= EINV_THRESHOLD_CR ? einv.length ? `${einv.length} invoice(s) without IRN` : 'all IRNs recorded' : `turnover below ₹${EINV_THRESHOLD_CR} Cr — not applicable`, `/compliance?view=gst`)
  }
  const tasks = db.tasks.filter((t) => t.entityId === entityId && /GSTR-(1|3B)/.test(t.title) && t.title.includes(fmtMonth(month)))
  const t3b = tasks.find((t) => t.title.includes('3B'))
  add('review', 'Return reviewed and client approval obtained', !!t3b && ['approved', 'filed'].includes(t3b.status), t3b ? `GSTR-3B task: ${t3b.status.replace(/_/g, ' ')}${t3b.clientApproval ? ` · client ${t3b.clientApproval}` : ''}` : 'no GSTR-3B task for this month', t3b ? `/work/task/${t3b.id}` : '/work')
  const obs = db.obligations.filter((o) => o.status !== 'na' && o.entityId === entityId && o.category === 'GST' && o.period?.key === month)
  const filed = obs.filter((o) => obligationState(o, o.taskId && db.tasks.find((t) => t.id === o.taskId), today) === 'filed').length
  const due = obs.map((o) => effectiveDue(o)).sort()[0]
  const score = items.filter((i) => i.ok).length / (items.length || 1)
  return { entity: e, month, items, score, filed, total: obs.length, due, daysToDue: due ? diffDays(due, today) : null, ready: items.every((i) => i.ok) }
}

// e-invoice (IRN) and e-way bill record keeping for sales vouchers.
export function einvoiceRegister(db, entityId, { from, to }) {
  const e = db.entities.find((x) => x.id === entityId)
  const mandatory = (e?.turnoverCr || 0) >= EINV_THRESHOLD_CR
  const rec = db.books.einvoice || {}
  return registers(db.books, entityId, { from, to, kind: 'sales' }).filter((r) => r.j.type === 'sales').map((r) => {
    const x = rec[r.j.id] || {}
    const goods = (r.j.meta?.items || []).length > 0
    return { j: r.j, date: r.date, number: r.number, party: r.party, gstin: r.gstin, total: r.total, required: mandatory && !!r.gstin, irn: x.irn || null, ackNo: x.ackNo || null, irnAt: x.irnAt || null, ewbRequired: goods && r.total >= EWB_THRESHOLD, ewb: x.ewb || null, cancelled: !!x.cancelled }
  })
}

// GSTR-9 working: month-wise outward / inward / tax from posted books for the financial year.
export function gstr9Summary(books, entityId, fy) {
  const months = fyMonths(fy).map((m) => {
    const s = gstSummary(books, entityId, { from: `${m}-01`, to: monthEnd(`${m}-01`) })
    return { month: m, outward: s.taxableSales, inward: s.taxablePurchases, outTax: s.totalOut, itc: s.totalIn, rcm: s.rcm.cgst + s.rcm.sgst + s.rcm.igst, cash: s.netPayable }
  })
  const t = months.reduce((a, m) => ({ outward: a.outward + m.outward, inward: a.inward + m.inward, outTax: a.outTax + m.outTax, itc: a.itc + m.itc, rcm: a.rcm + m.rcm, cash: a.cash + m.cash }), { outward: 0, inward: 0, outTax: 0, itc: 0, rcm: 0, cash: 0 })
  return { months, totals: t }
}
export const NOTICE_STATUS = { received: { label: 'Received', tone: 'warn' }, drafting: { label: 'Reply drafting', tone: 'info' }, replied: { label: 'Reply filed', tone: 'violet' }, hearing: { label: 'Hearing scheduled', tone: 'warn' }, closed: { label: 'Closed', tone: 'ok' } }
