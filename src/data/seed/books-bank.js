// Seeded bank statement (current month) and GSTR-2B data built from the posted books, with
// deliberate differences so reconciliation has real exceptions to show.
import { bookEntries, bankState } from '../../domain/bankrec.js'
import { accountBalance, accountMap, registers, settingsOf } from '../../domain/ledger.js'
import { splitTax } from '../../domain/gst.js'
import { addDays, monthStart, diffDays, addMonths, monthEnd } from '../../lib/dates.js'
import { makeGstin } from '../../lib/validate.js'

let n = 0
const lid = (p) => `${p}_seed${(n++).toString(36)}`

export function seedStatement(db, eid, bankId, today, { r, bankOnly = [] }) {
  const books = db.books
  const S = Number(today.slice(8, 10)) > 7 ? monthStart(today) : monthStart(addMonths(today, -1))
  const end = addDays(today, -1)
  if (end < S) return
  const all = bookEntries(books, eid, bankId)
  const accs = accountMap(books)
  const jById = new Map(books.journals.map((j) => [j.id, j]))
  const partyName = (e) => {
    const j = jById.get(e.journalId)
    if (j.type === 'contra') return 'CASH DEPOSIT'
    const p = accs.get(j.partyId) || accs.get(j.lines.find((l) => l.accountId !== bankId)?.accountId)
    return (p?.name || 'TRANSFER').toUpperCase().replace(/[^A-Z0-9 &.-]/g, '').slice(0, 30)
  }
  const inPeriod = all.filter((e) => e.date >= S && e.date <= end)
  const open = all.filter((e) => e.date < S && e.date >= addDays(S, -5) && e.amount < 0 && e.type === 'payment').slice(-1)
  const lastW = [...inPeriod].reverse().find((e) => e.amount < 0 && e.type === 'payment' && e.ref.startsWith('CHQ') && diffDays(end, e.date) <= 4)
  const lastD = [...inPeriod].reverse().find((e) => e.amount > 0 && e.type === 'receipt' && diffDays(end, e.date) <= 3)
  const skip = new Set([lastW?.key, lastD?.key].filter(Boolean))
  const lines = []
  for (const e of [...open, ...inPeriod]) {
    if (skip.has(e.key)) continue
    let date = e.date < S ? addDays(S, 1) : addDays(e.date, e.amount > 0 ? r.int(0, 1) : r.int(0, 2))
    if (date > end) date = end
    const kind = e.amount > 0 ? (e.ref.startsWith('UTR') ? 'NEFT CR' : partyName(e) === 'CASH DEPOSIT' ? 'BY CASH' : 'TRF CR') : (e.ref.startsWith('CHQ') ? `CHQ PAID ${e.ref.slice(4)}` : 'NEFT DR')
    lines.push({ id: lid('bl'), date, desc: `${kind}-${partyName(e)}`, ref: e.ref || '', amount: e.amount })
  }
  for (const [desc, paise, offset] of bankOnly) {
    let date = offset >= 0 ? addDays(S, offset) : addDays(end, offset)
    if (date < S) date = S
    if (date > end) date = end
    lines.push({ id: lid('bl'), date, desc, ref: '', amount: paise })
  }
  lines.sort((a, b) => a.date.localeCompare(b.date))
  const opening = accountBalance(books, eid, bankId, addDays(S, -1)) - open.reduce((s, e) => s + e.amount, 0)
  let bal = opening
  for (const l of lines) { bal += l.amount; l.balance = bal }
  const bs = bankState(books, bankId)
  bs.statement = { opening, startDate: S, lines, source: 'Bank statement feed (demo)' }
  bs.openItems = open.map((e) => e.key)
  bs.matches = {}
  bs.reconciledUpTo = addDays(S, -1)
}

export function seed2b(db, eid, month, { extra } = {}) {
  const books = db.books
  const from = `${month}-01`; const to = monthEnd(from)
  const own = settingsOf(books, eid).stateCode
  const rows = registers(books, eid, { from, to, kind: 'purchase' }).filter((x) => x.gstin && !x.rcm && x.taxable > 0)
    .map((x) => ({ id: lid('b2'), gstin: x.gstin, supplier: x.party, invoiceNo: x.invoiceNo, date: x.date, taxable: x.taxable, cgst: x.cgst, sgst: x.sgst, igst: x.igst }))
  if (rows.length >= 3) {
    rows.splice(0, 1) // supplier has not filed GSTR-1 yet → missing in 2B
    const m = rows[1]
    const rate = Math.round(((m.cgst + m.sgst + m.igst) / m.taxable) * 100)
    m.taxable += 100000
    Object.assign(m, splitTax(m.taxable, rate, m.igst === 0))
    delete m.tax
  }
  if (extra) {
    const t = splitTax(extra.taxable, extra.rate, extra.stateCode === own); delete t.tax
    rows.push({ id: lid('b2'), gstin: makeGstin(extra.stateCode, extra.gstinPan, '1'), supplier: extra.supplier, invoiceNo: extra.invoiceNo, date: addDays(to, -6), taxable: extra.taxable, ...t })
  }
  ;(books.gst2b[eid] ||= {})[month] = { month, importedOn: addDays(to, 14), source: 'GSTR-2B (demo import)', rows }
}
