// Firm invoices (retainers, quarterly and annual fees), payments with client TDS, and the
// extra-work queue in every state. Invoices post to the firm's books in books-firm.js.
import { rng } from '../../lib/rng.js'
import { addDays, fyMonths, fmtMonth, isSunday, diffDays, msOf, dateOf } from '../../lib/dates.js'
import { invoiceTotals, SAC } from '../../domain/billing.js'

const MONTHLY = ['gst_monthly', 'bookkeeping', 'vcfo', 'payroll']
const wd = (d) => (isSunday(d) ? addDays(d, 1) : d)

export function seedBilling(db, { curFy, today }) {
  const r = rng('billing-v2')
  const yesterday = addDays(today, -1)
  const raw = []
  for (const e of db.entities) {
    const gs = db.engagements.filter((g) => g.entityId === e.id)
    const monthly = gs.filter((g) => MONTHLY.includes(g.service))
    for (const mk of fyMonths(curFy)) {
      const date = wd(`${mk}-01`)
      if (date > yesterday) break
      if (monthly.length) raw.push({ entityId: e.id, date, lines: monthly.map((g) => ({ desc: `${g.name} — ${fmtMonth(mk)}`, sac: SAC, qty: 1, rate: g.fee, amount: g.fee, source: 'engagement', refId: g.id })) })
      const m = Number(mk.slice(5))
      const tds = gs.find((g) => g.service === 'tds')
      if (tds && [4, 7, 10, 1].includes(m)) raw.push({ entityId: e.id, date, lines: [{ desc: `TDS compliance — Q${[4, 7, 10, 1].indexOf(m) + 1} ${curFy.label}`, sac: SAC, qty: 1, rate: tds.fee, amount: tds.fee, source: 'engagement', refId: tds.id }] })
    }
    const once = (g, date, desc, amount) => { if (g && date <= yesterday) raw.push({ entityId: e.id, date: wd(date), lines: [{ desc, sac: SAC, qty: 1, rate: amount, amount, source: 'engagement', refId: g.id }] }) }
    const audit = e.type === 'Pvt Ltd' || e.type === 'Public Ltd' || e.flags?.taxAudit || e.type === 'Trust'
    const prevLabel = `FY ${curFy.startYear - 1}-${String(curFy.startYear).slice(2)}`
    once(gs.find((g) => g.service === 'itr'), dateOf(curFy.startYear, audit ? 10 : 7, audit ? 27 : 26), `Income-tax return & computation — ${prevLabel}`, gs.find((g) => g.service === 'itr')?.fee)
    once(gs.find((g) => g.service === 'roc_annual'), dateOf(curFy.startYear, 10, 29), `ROC annual filings (AOC-4, MGT-7, DIR-3 KYC) — ${prevLabel}`, gs.find((g) => g.service === 'roc_annual')?.fee)
    once(gs.find((g) => g.service === 'llp_annual'), dateOf(curFy.startYear, 10, 29), `LLP annual filings (Form 8 & 11) — ${prevLabel}`, gs.find((g) => g.service === 'llp_annual')?.fee)
    const sa = gs.find((g) => g.service === 'stat_audit')
    if (sa) { once(sa, dateOf(curFy.startYear, 7, 15), `Statutory audit ${prevLabel} — fieldwork (40%)`, Math.round(sa.fee * 0.4)); once(sa, dateOf(curFy.startYear, 9, 25), `Statutory audit ${prevLabel} — report (60%)`, Math.round(sa.fee * 0.6)) }
  }
  raw.sort((a, b) => a.date.localeCompare(b.date) || a.entityId.localeCompare(b.entityId))
  const ent = (id) => db.entities.find((e) => e.id === id)
  const invoices = raw.map((x, i) => {
    const e = ent(x.entityId)
    const t = invoiceTotals(x.lines, db.firm.stateCode, e.stateCode)
    return { id: `inv_${i + 1}`, number: `IMA/${curFy.short}/${String(i + 1).padStart(4, '0')}`, entityId: e.id, date: x.date, dueDate: addDays(x.date, 30), lines: x.lines, ...t, status: 'sent', payments: [], createdBy: 'u_lakshmi', approvedBy: 'u_rajiv', sentAt: msOf(x.date, 12), sentVia: ['email', 'whatsapp'], extraWorkIds: [] }
  })
  // extra work already invoiced (Mehta & Sons)
  const xDate = wd(addDays(today, -26))
  if (xDate >= curFy.start) {
    const e = ent('e_mehta'); const lines = [{ desc: 'Representation before GST officer — ASMT-10 hearing (extra work, client-approved)', sac: SAC, qty: 5, rate: 5000, amount: 25000, source: 'extra_work', refId: 'x4' }]
    invoices.push({ id: `inv_${invoices.length + 1}`, number: `IMA/${curFy.short}/${String(invoices.length + 1).padStart(4, '0')}`, entityId: e.id, date: xDate, dueDate: addDays(xDate, 15), lines, ...invoiceTotals(lines, db.firm.stateCode, e.stateCode), status: 'sent', payments: [], createdBy: 'u_lakshmi', approvedBy: 'u_rajiv', sentAt: msOf(xDate, 12), sentVia: ['email'], extraWorkIds: ['x4'] })
  }
  // payments by client behaviour
  const byEnt = (id) => invoices.filter((v) => v.entityId === id).sort((a, b) => a.date.localeCompare(b.date))
  for (const v of invoices) {
    const e = ent(v.entityId)
    const list = byEnt(v.entityId); const idx = list.indexOf(v); const fromEnd = list.length - 1 - idx
    if (e.id === 'e_mehta' && fromEnd < 3) continue
    if (e.id === 'e_lakshmi' && fromEnd < 2) continue
    if (e.id === 'e_greenfield' && v.lines[0].desc.includes('report (60%)')) continue
    const lag = e.id === 'e_mehta' ? r.int(30, 45) : e.id === 'e_nova' ? r.int(4, 9) : r.int(8, 26)
    const date = wd(addDays(v.date, lag))
    if (date > yesterday) continue
    const tds = e.tan ? Math.round(v.taxable * 0.1 * 100) / 100 : 0
    let amount = Math.round((v.total - tds) * 100) / 100
    if (e.id === 'e_kavya' && fromEnd === 1) amount = Math.round(amount * 0.5)
    v.payments.push({ id: `pay_${v.id}`, date, amount, tds, mode: r.pick(['NEFT', 'NEFT', 'UPI', 'RTGS']), ref: `UTR${r.int(1000000, 9999999)}` })
  }
  db.invoices = invoices
  // a draft for the next quarterly bill (shows the draft → approve → send flow)
  const coastal = ent('e_coastal')
  const dl = [{ desc: `GST QRMP returns & IFF — current quarter`, sac: SAC, qty: 1, rate: 9000, amount: 9000, source: 'engagement', refId: 'g_coastal_gst_monthly' }]
  db.invoices.push({ id: `inv_${db.invoices.length + 1}`, number: '', entityId: coastal.id, date: today, dueDate: addDays(today, 15), lines: dl, ...invoiceTotals(dl, db.firm.stateCode, coastal.stateCode), status: 'draft', payments: [], createdBy: 'u_lakshmi', approvedBy: null, extraWorkIds: [] })

  const X = (id, entityId, description, hours, rate, loggedBy, daysAgo, status, extra = {}) => ({ id, entityId, engagementId: db.engagements.find((g) => g.entityId === entityId)?.id, description, hours, rate, loggedBy, date: addDays(today, -daysAgo), loggedAt: msOf(addDays(today, -daysAgo), 18), status, outOfScope: status !== 'in_scope', history: [{ at: msOf(addDays(today, -daysAgo), 18), by: loggedBy, action: 'logged', note: '' }], ...extra })
  db.extraWork = [
    X('x1', 'e_sharma', 'Reconciled FY 2024-25 GSTR-2A mismatches for department query', 6, 1500, 'u_meera', 6, 'logged'),
    X('x2', 'e_bluepeak', 'ESOP valuation memo & board note (outside retainer scope)', 10, 3000, 'u_prakash', 9, 'client_approval', { reviewedBy: 'u_arun', reviewNote: 'Out of scope — fee to be approved by client' }),
    X('x3', 'e_sundaram', 'Additional stock audit — Tiruppur warehouse (2 days)', 14, 1800, 'u_vikram', 14, 'billable', { reviewedBy: 'u_deepa', clientApproval: { approved: true, by: 'c_ramesh', at: msOf(addDays(today, -10), 11), evidence: 'Approved by Ramesh Sundaram on the client portal' } }),
    X('x4', 'e_mehta', 'Represented before GST officer — ASMT-10 hearing', 5, 5000, 'u_arun', 30, 'invoiced', { reviewedBy: 'u_rajiv', invoiceId: invoices.find((v) => v.extraWorkIds.includes('x4'))?.id }),
    X('x5', 'e_kavya', 'Drafted reply to TDS short-deduction notice', 3, 1500, 'u_meera', 12, 'logged'),
    X('x6', 'e_nova', 'Investor due-diligence data-room support', 8, 3000, 'u_prakash', 18, 'in_scope', { reviewedBy: 'u_rajiv', reviewNote: 'Covered under vCFO retainer' }),
  ]
  db.extraWork[1].history.push({ at: msOf(addDays(today, -8), 12), by: 'u_arun', action: 'approved — sent for client approval', note: 'Out of scope' })
  db.extraWork[2].history.push({ at: msOf(addDays(today, -12), 12), by: 'u_deepa', action: 'approved — sent for client approval', note: '' }, { at: msOf(addDays(today, -10), 11), by: 'c_ramesh', action: 'client approved fee', note: 'Portal approval' })
  db.extraWork[3].history.push({ at: msOf(addDays(today, -28), 12), by: 'u_rajiv', action: 'approved — sent for client approval', note: '' }, { at: msOf(addDays(today, -27), 10), by: 'u_arun', action: 'client approved fee', note: 'Email from Hitesh Mehta' }, { at: msOf(addDays(today, -26), 12), by: 'u_lakshmi', action: 'invoiced', note: '' })
  db.extraWork[5].history.push({ at: msOf(addDays(today, -17), 12), by: 'u_rajiv', action: 'approved — within scope', note: 'Covered under vCFO retainer' })
  return invoices
}
export const isOverdueDays = (inv, today) => diffDays(today, inv.dueDate)
