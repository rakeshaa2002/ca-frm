// Finance vouchers and registers for client books: post-dated and returned cheques, GST set-off and payment, ITC
// reversal and reclaim, auto-reversing journals, supplier dues, online payment batches and progress milestones.
// Builders return input for the voucher engine. GST, MSME and cheque rules are demo rules: check current law.
import { accountMap, accountsOf, balances, findTagged, gstSetOff, gstSummary, openItems, fyFor } from './ledger.js'
import { settlement, billDateOf } from './trade.js'
import { msmeDue } from './erp.js'
import { fail } from './errors.js'
import { addDays, addMonths, diffDays, monthEnd, monthKey, fmtMonth } from '../lib/dates.js'

const HEADS = ['igst', 'cgst', 'sgst']
const need = (books, entityId, tag) => findTagged(books, entityId, tag) || fail('VALIDATION', `The ledger tagged "${tag}" is missing from this chart of accounts`)
const live = (books, id) => { const j = id && books.journals.find((x) => x.id === id); return j && !j.reversedById ? j : null }

// ───────────────────────── cheques ─────────────────────────
// Post-dated cheques stay out of the ledger until they are deposited (received) or released (issued).
export const PDC_STATUS = {
  held: { label: 'Held', tone: 'info' }, due: { label: 'Due now', tone: 'warn' }, stale: { label: 'Out of date', tone: 'bad' },
  entry: { label: 'Entry waiting for approval', tone: 'violet' }, done: { label: 'Deposited', tone: 'ok' }, returned: { label: 'Returned unpaid', tone: 'bad' }, cancelled: { label: 'Cancelled', tone: 'neutral' },
}
export const chequeReturned = (books, journalId) => books.journals.find((j) => j.meta?.returnOf === journalId && !j.reversedById)
export function pdcStage(books, p, today) {
  if (p.cancelled) return { key: 'cancelled', ...PDC_STATUS.cancelled }
  const j = live(books, p.journalId) // a deleted or reversed entry puts the cheque back in hand
  if (j) {
    if (j.status !== 'posted') return { key: 'entry', ...PDC_STATUS.entry }
    const back = chequeReturned(books, j.id)
    if (back?.status === 'posted') return { key: 'returned', ...PDC_STATUS.returned }
    return { key: 'done', ...PDC_STATUS.done, label: p.dir === 'in' ? 'Deposited' : 'Released' }
  }
  if (today > addMonths(p.chequeDate, 3)) return { key: 'stale', ...PDC_STATUS.stale } // banks refuse cheques after three months
  return p.chequeDate <= today ? { key: 'due', ...PDC_STATUS.due } : { key: 'held', ...PDC_STATUS.held }
}
// Bank receipts and payments that can still come back unpaid.
export function chequeEntries(books, entityId) {
  const accs = accountMap(books)
  return books.journals.filter((j) => j.entityId === entityId && j.status === 'posted' && ['receipt', 'payment'].includes(j.type) && !j.reversedById && !chequeReturned(books, j.id)).map((j) => {
    const banks = j.lines.filter((l) => ['bank_accounts', 'bank_od'].includes(accs.get(l.accountId)?.group))
    const others = j.lines.filter((l) => !banks.includes(l) && !accs.get(l.accountId)?.tags?.some((t) => t.startsWith('tds_')))
    const [bank] = banks, [other] = others
    return banks.length === 1 && others.length === 1 ? { j, bankId: bank.accountId, otherId: other.accountId, amount: (bank.dr || 0) + (bank.cr || 0), name: accs.get(other.accountId)?.name || '' } : null
  }).filter(Boolean).sort((a, b) => b.j.date.localeCompare(a.j.date))
}
export const CHEQUE_REASONS = ['Funds insufficient', 'Exceeds arrangement', 'Signature differs', 'Payment stopped', 'Account closed', 'Out of date', 'Other']
// Puts the money back on the party's account. Charges recovered from the customer are not a supply, so carry no GST
// (CBIC circular 178/10/2022). TDS on the original entry stays.
export function buildChequeReturn(books, f) {
  const e = chequeEntries(books, f.entityId).find((x) => x.j.id === f.entryId) || fail('VALIDATION', 'Choose the receipt or payment that was returned')
  if (!f.date || f.date < e.j.date) fail('VALIDATION', 'The return date cannot be before the entry')
  if (!CHEQUE_REASONS.includes(f.reason)) fail('VALIDATION', 'Choose the reason')
  const charges = Math.round(f.charges || 0), recover = e.j.type === 'receipt' ? Math.round(f.recover || 0) : 0
  if (charges < 0 || recover < 0) fail('VALIDATION', 'Charges cannot be negative')
  const lines = e.j.type === 'receipt'
    ? [{ accountId: e.otherId, dr: e.amount + recover, cr: 0 }, { accountId: e.bankId, dr: 0, cr: e.amount }]
    : [{ accountId: e.bankId, dr: e.amount, cr: 0 }, { accountId: e.otherId, dr: 0, cr: e.amount }]
  // the charges are their own bank line, because the bank statement shows them separately
  if (charges) lines.push({ accountId: e.bankId, dr: 0, cr: charges }, { accountId: (accountsOf(books, f.entityId).find((a) => a.code === 'bchg') || accountsOf(books, f.entityId).find((a) => /bank charge/i.test(a.name)) || fail('VALIDATION', 'Add a “Bank charges” ledger first')).id, dr: charges, cr: 0 })
  if (recover) lines.push({ accountId: need(books, f.entityId, 'cheque_charges').id, dr: 0, cr: recover })
  return { entityId: f.entityId, type: 'cheque_return', date: f.date, partyId: e.j.partyId || null, ref: e.j.ref || e.j.number, narration: `Cheque returned (${f.reason.toLowerCase()}): ${e.j.number}, ${e.name}`, lines, meta: { returnOf: e.j.id, reason: f.reason, memoOn: f.date } }
}
// Dishonour timeline under section 138, NI Act: notice within 30 days of the return memo, 15 days to pay, then one
// month to complain. Latest dates, counted from the memo and assuming the notice is received the day it is sent.
export const dishonourDates = (memoOn) => { const notice = addDays(memoOn, 30); const payBy = addDays(notice, 15); return { notice, payBy, complaint: addMonths(payBy, 1) } }

// ───────────────────────── GST set-off and payment ─────────────────────────
export const gstMonthEntry = (books, entityId, month) => books.journals.find((j) => j.entityId === entityId && !j.reversedById && !j.reversalOf && ((j.meta?.gstAdj?.kind === 'setoff' && j.meta.gstAdj.month === month) || j.ref === `GST-${month}`))
// What the GST ledgers show at the end of a month, so credit brought forward is included.
export function gstPosition(books, entityId, month) {
  const end = monthEnd(`${month}-01`)
  const bal = balances(books, entityId, { to: end })
  const closing = (tag) => { const a = findTagged(books, entityId, tag); return a ? bal.get(a.id)?.closing || 0 : 0 }
  const output = {}, credit = {}
  for (const h of HEADS) { output[h] = Math.max(0, -closing(`output_${h}`)); credit[h] = Math.max(0, closing(`input_${h}`)) }
  const rcm = Math.max(0, -closing('rcm_payable'))
  const setOff = gstSetOff(output, credit)
  const before = monthKey(addMonths(`${month}-01`, -1))
  const fy = fyFor(books, entityId, end)
  let missing = null
  if (fy && `${before}-01` >= fy.start && !gstMonthEntry(books, entityId, before)) { const s = gstSummary(books, entityId, { from: `${before}-01`, to: monthEnd(`${before}-01`) }); if (s.totalOut || s.totalIn) missing = before }
  const unposted = books.journals.filter((j) => j.entityId === entityId && j.status !== 'posted' && j.date <= end && fyFor(books, entityId, j.date)).length
  return { month, end, output, credit, rcm, setOff, cash: setOff.cash + rcm, done: gstMonthEntry(books, entityId, month) || null, missing, unposted }
}
export function buildGstAdjustment(books, f) {
  const pay = Math.round(f.interest || 0), late = Math.round(f.lateFee || 0)
  if (pay < 0 || late < 0) fail('VALIDATION', 'Interest and late fee cannot be negative')
  const lines = []
  const add = (accountId, dr, cr) => { if (dr || cr) lines.push({ accountId, dr, cr }) }
  if (f.kind === 'transfer') {
    const accs = accountMap(books), from = accs.get(f.fromId), to = accs.get(f.toId)
    const gst = (a) => a?.tags?.some((t) => /^(input_|output_)|^(rcm_payable|gst_tcs|itc_hold)$/.test(t))
    if (!from || !to || from.id === to.id || !gst(from) && !gst(to)) fail('VALIDATION', 'Choose two different ledgers, at least one of them a GST ledger')
    if (!(f.amount > 0)) fail('VALIDATION', 'Enter the amount')
    if (!(f.narration || '').trim()) fail('VALIDATION', 'Say why the amount is moved')
    add(to.id, Math.round(f.amount), 0); add(from.id, 0, Math.round(f.amount))
    return { entityId: f.entityId, type: 'gst_adjustment', date: f.date, ref: f.ref || '', narration: f.narration, lines, meta: { gstAdj: { kind: 'transfer' } } }
  }
  const bank = accountMap(books).get(f.bankId)
  if (f.kind === 'late') {
    if (!(pay + late > 0)) fail('VALIDATION', 'Enter the interest, late fee or penalty')
    if (!bank) fail('VALIDATION', 'Choose the bank account')
    add(need(books, f.entityId, 'gst_late').id, pay + late, 0); add(bank.id, 0, pay + late)
    return { entityId: f.entityId, type: 'gst_adjustment', date: f.date, ref: f.ref || '', narration: f.narration || 'GST interest, late fee and penalty', lines, meta: { gstAdj: { kind: 'late', interest: pay, lateFee: late } } }
  }
  const p = gstPosition(books, f.entityId, f.month)
  if (p.done) fail('CONFLICT', `GST for ${fmtMonth(f.month)} is already entered (${p.done.number || 'waiting for approval'})`)
  if (p.missing) fail('CONFLICT', `Enter GST for ${fmtMonth(p.missing)} first`)
  if (!f.date || f.date <= p.end) fail('VALIDATION', `Choose a date after ${fmtMonth(f.month)} ends`)
  const cash = p.cash + pay + late
  if (!cash && !p.setOff.uses.length) fail('VALIDATION', `There is no GST to set off or pay for ${fmtMonth(f.month)}`)
  if (cash && !bank) fail('VALIDATION', 'Choose the bank account')
  for (const h of HEADS) if (p.output[h]) add(need(books, f.entityId, `output_${h}`).id, p.output[h], 0)
  if (p.rcm) add(need(books, f.entityId, 'rcm_payable').id, p.rcm, 0)
  if (pay + late) add(need(books, f.entityId, 'gst_late').id, pay + late, 0)
  for (const h of HEADS) if (p.setOff.used[h]) add(need(books, f.entityId, `input_${h}`).id, 0, p.setOff.used[h])
  if (cash) add(bank.id, 0, cash)
  return { entityId: f.entityId, type: 'gst_adjustment', date: f.date, ref: f.ref || `GST-${f.month}`, narration: f.narration || `GST for ${fmtMonth(f.month)}: credit used and cash paid`, lines, meta: { gstAdj: { kind: 'setoff', month: f.month, uses: p.setOff.uses, cash, rcm: p.rcm, interest: pay, lateFee: late } } }
}

// ───────────────────────── ITC reversal and reclaim ─────────────────────────
// table = where it goes in GSTR-3B. 4(B)(1) cannot be claimed again. 4(B)(2) can: the reclaim goes in 4(A)(5) and is
// also shown in 4(D)(1) (CBIC circular 170/02/2022).
export const ITC_RULES = {
  rule37: { label: 'Supplier not paid within 180 days (rule 37)', table: '4B2' },
  rule37a: { label: 'Supplier has not filed GSTR-3B (rule 37A)', table: '4B2' },
  other: { label: 'Other reversal that can be claimed later', table: '4B2' },
  rule42: { label: 'Inputs partly used for exempt or personal purposes (rule 42)', table: '4B1' },
  rule43: { label: 'Capital goods partly used for exempt purposes (rule 43)', table: '4B1' },
  s17_5: { label: 'Blocked credit, or goods lost, destroyed or given free (section 17(5))', table: '4B1' },
}
export const ITC_TABLES = { '4B1': '4(B)(1): cannot be reclaimed', '4B2': '4(B)(2): can be reclaimed', '4D1': '4(D)(1): reclaimed' }
export function buildItcReversal(books, f) {
  const rule = ITC_RULES[f.rule] || fail('VALIDATION', 'Choose the reason')
  if (f.reclaim && rule.table !== '4B2') fail('VALIDATION', 'This credit cannot be reclaimed')
  const x = Object.fromEntries(HEADS.map((h) => [h, Math.round(f[h] || 0)]))
  if (HEADS.some((h) => x[h] < 0)) fail('VALIDATION', 'Amounts cannot be negative')
  const total = HEADS.reduce((t, h) => t + x[h], 0)
  if (!total) fail('VALIDATION', 'Enter the credit to reverse or reclaim')
  const bal = balances(books, f.entityId, { to: f.date })
  const hold = findTagged(books, f.entityId, 'itc_hold')
  if (f.reclaim && total > (bal.get(hold?.id)?.closing || 0)) fail('VALIDATION', 'This is more than the credit reversed earlier')
  for (const h of HEADS) if (!f.reclaim && x[h] > Math.max(0, bal.get(findTagged(books, f.entityId, `input_${h}`)?.id)?.closing || 0)) fail('VALIDATION', `There is not enough ${h.toUpperCase()} credit in the books on that date to reverse this much`)
  const other = need(books, f.entityId, rule.table === '4B1' ? 'itc_lost' : 'itc_hold').id
  const credit = HEADS.filter((h) => x[h]).map((h) => ({ accountId: need(books, f.entityId, `input_${h}`).id, dr: f.reclaim ? x[h] : 0, cr: f.reclaim ? 0 : x[h] }))
  const lines = f.reclaim ? [...credit, { accountId: other, dr: 0, cr: total }] : [{ accountId: other, dr: total, cr: 0 }, ...credit]
  return { entityId: f.entityId, type: 'itc_reversal', date: f.date, ref: f.ref || '', narration: f.narration || `${f.reclaim ? 'ITC reclaimed' : 'ITC reversed'}: ${rule.label}`, lines, meta: { itcRev: { rule: f.rule, table: f.reclaim ? '4D1' : rule.table, ...x, ...(f.bills?.length ? { bills: f.bills } : {}) } } }
}
// Rule 37: credit on bills still unpaid 180 days after the bill date, in proportion to what is unpaid, less what is
// already reversed. A bill paid later shows the amount that can be reclaimed. Reverse-charge bills are excluded.
export function rule37Rows(books, entityId, asOf) {
  const done = new Map()
  for (const j of books.journals) {
    const x = j.meta?.itcRev
    if (j.entityId !== entityId || j.reversedById || j.reversalOf || x?.rule !== 'rule37') continue
    for (const b of x.bills || []) { const t = done.get(b.id) || { igst: 0, cgst: 0, sgst: 0 }; for (const h of HEADS) t[h] += x.table === '4D1' ? -b[h] : b[h]; done.set(b.id, t) }
  }
  const rows = []
  const seen = new Set()
  const row = (j, party, open) => {
    if (seen.has(j.id)) return; seen.add(j.id)
    const g = j.meta?.gst; if (!g || g.itc === false || g.rcm || !(g.cgst + g.sgst + g.igst > 0) || j.reversedById) return
    const age = diffDays(asOf, billDateOf(j)), prior = done.get(j.id) || { igst: 0, cgst: 0, sgst: 0 }
    const due = {}, change = {}
    for (const h of HEADS) { due[h] = age > 180 ? Math.round((g[h] * Math.min(open, g.total)) / g.total) : 0; change[h] = due[h] - prior[h] }
    const total = HEADS.reduce((t, h) => t + change[h], 0)
    if (total) rows.push({ j, party, open, age, invoiceNo: g.invoiceNo || j.number, change, total, reclaim: total < 0 })
  }
  for (const p of openItems(books, entityId, { asOf, kind: 'payable' })) for (const b of p.bills) if (['purchase', 'expense'].includes(b.j.type)) row(b.j, p.party, b.open)
  // bills from a closed year that have been paid since
  const accs = accountMap(books)
  for (const id of done.keys()) { const j = books.journals.find((x) => x.id === id); if (j) row(j, accs.get(j.partyId), 0) }
  return rows.sort((a, b) => b.age - a.age)
}

// ───────────────────────── auto-reversing journals ─────────────────────────
// A provision or accrual that is reversed on a chosen later date, usually the first day of the next month.
export const autoReversals = (books, entityId, today) => books.journals.filter((j) => j.entityId === entityId && j.meta?.autoReverse).map((j) => ({ j, on: j.meta.autoReverse, done: j.reversedById ? books.journals.find((x) => x.id === j.reversedById) : null, due: j.status === 'posted' && !j.reversedById && j.meta.autoReverse <= today })).sort((a, b) => b.j.date.localeCompare(a.j.date))

// ───────────────────────── supplier dues and online payments ─────────────────────────
// Open bills by the date they must be paid: the credit terms, or the MSME limit if that is earlier.
export function paymentDues(books, entityId, asOf) {
  const held = new Map() // already on an online payment batch that is not paid yet
  for (const r of books.paymentRuns || []) if (r.entityId === entityId && ['submitted', 'approved'].includes(r.status)) for (const l of r.lines) held.set(`${l.billId}|${l.partyId}`, (held.get(`${l.billId}|${l.partyId}`) || 0) + l.amount)
  return settlement(books, entityId, { asOf, kind: 'purchase' }).docs.filter((d) => d.open > 0).map((d) => {
    const msme = d.isOpening && d.j.type === 'opening' ? null : msmeDue(d.party, billDateOf(d.j))
    const payBy = msme && msme.due < d.dueDate ? msme.due : d.dueDate
    const inBatch = Math.min(d.open, held.get(`${d.j.id}|${d.party.id}`) || 0)
    return { ...d, msme, payBy, inBatch, payable: d.open - inBatch, late: payBy < asOf ? diffDays(asOf, payBy) : 0 }
  }).sort((a, b) => a.payBy.localeCompare(b.payBy))
}
export const RUN_STATUS = { submitted: { label: 'Waiting for approval', tone: 'violet' }, approved: { label: 'Approved, ready to pay', tone: 'info' }, paid: { label: 'Paid', tone: 'ok' }, rejected: { label: 'Rejected', tone: 'bad' } }
// One transfer per supplier. Account numbers come from the supplier master when the file is made.
export function payees(books, run) {
  const accs = accountMap(books), out = new Map()
  for (const l of run.lines) { const p = out.get(l.partyId) || { party: accs.get(l.partyId), amount: 0, bills: [] }; p.amount += l.amount; p.bills.push(l); out.set(l.partyId, p) }
  return [...out.values()]
}

// ───────────────────────── progress milestones ─────────────────────────
export function milestoneStage(books, m) {
  if (live(books, m.journalId)) return { key: 'billed', label: 'Billed', tone: 'ok' }
  if (m.certifiedBy) return { key: 'certified', label: 'Certified, bill due', tone: 'info' }
  return m.doneOn ? { key: 'done', label: 'Done, to be certified', tone: 'violet' } : { key: 'open', label: 'Not started', tone: 'neutral' }
}
