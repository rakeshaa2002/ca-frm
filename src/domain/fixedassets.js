// Fixed assets & depreciation (Practice OS 03: fixed assets, depreciation; blueprint §8 schedules).
// The ledger stays the source of truth: the schedule is built from postings to each fixed-asset ledger,
// depreciation is credited to the asset ledger (WDV presentation), and the run only books the shortfall.
// Rates are master data on the asset ledger (book rate + Income-tax block rate) — confirm with the firm's policy.
import { accountsOf, findTagged } from './ledger.js'
import { diffDays, addDays } from '../lib/dates.js'

const isDepJournal = (j, depId) => j.lines.some((l) => l.accountId === depId && (l.dr || 0) > 0)

export function faSchedule(books, entityId, fy, asOf) {
  const to = asOf < fy.end ? asOf : fy.end
  const dep = findTagged(books, entityId, 'depreciation')
  const accs = accountsOf(books, entityId).filter((a) => a.group === 'fixed_assets')
  const yearDays = diffDays(fy.end, fy.start) + 1
  // after a year-end close the opening journal carries prior balances — then earlier years must be ignored
  const carried = books.journals.some((j) => j.entityId === entityId && j.type === 'opening' && j.status === 'posted' && j.date >= fy.start && j.date <= fy.end)
  const rows = accs.map((a) => {
    let opening = 0; const additions = [], disposals = []; let depCharged = 0
    for (const j of books.journals) {
      if (j.entityId !== entityId || j.status !== 'posted' || j.date > to) continue
      if (carried && j.date < fy.start) continue
      for (const l of j.lines) {
        if (l.accountId !== a.id) continue
        const amt = (l.dr || 0) - (l.cr || 0)
        if (j.date < fy.start || j.type === 'opening') { opening += amt; continue }
        if (amt > 0) additions.push({ date: j.date, amount: amt, ref: j.number, journalId: j.id })
        else if (dep && isDepJournal(j, dep.id)) depCharged += -amt
        else disposals.push({ date: j.date, amount: -amt, ref: j.number, journalId: j.id })
      }
    }
    const rate = (a.depRate ?? 0) / 100
    // book depreciation for the year to date: opening WDV for the days elapsed + each addition from its date
    const elapsed = diffDays(to, fy.start) + 1
    let expected = Math.round(opening * rate * elapsed / yearDays)
    for (const x of additions) expected += Math.round(x.amount * rate * (diffDays(to, x.date) + 1) / yearDays)
    const addTotal = additions.reduce((s, x) => s + x.amount, 0), dispTotal = disposals.reduce((s, x) => s + x.amount, 0)
    const closing = opening + addTotal - dispTotal - depCharged
    return { account: a, rate: a.depRate ?? 0, itRate: a.itRate ?? a.depRate ?? 0, opening, additions, addTotal, disposals, dispTotal, depCharged, expected, shortfall: Math.max(0, expected - depCharged), closing }
  })
  return { rows, to, totals: ['opening', 'addTotal', 'dispTotal', 'depCharged', 'expected', 'shortfall', 'closing'].reduce((t, k) => ({ ...t, [k]: rows.reduce((s, r) => s + r[k], 0) }), {}), depAccount: dep }
}

// Income-tax depreciation by block: full rate on opening WDV and additions used ≥180 days, half rate otherwise.
export function itBlocks(books, entityId, fy) {
  const s = faSchedule(books, entityId, fy, fy.end)
  const halfFrom = addDays(fy.end, -179) // put to use on/after this date → < 180 days in the year
  const blocks = {}
  for (const r of s.rows) {
    const b = (blocks[r.itRate] ||= { rate: r.itRate, accounts: [], opening: 0, addFull: 0, addHalf: 0, sales: 0 })
    b.accounts.push(r.account.name); b.opening += r.opening; b.sales += r.dispTotal
    for (const x of r.additions) { if (x.date >= halfFrom) b.addHalf += x.amount; else b.addFull += x.amount }
  }
  return Object.values(blocks).map((b) => {
    const base = Math.max(0, b.opening + b.addFull - b.sales)
    const dep = Math.round(base * b.rate / 100 + b.addHalf * b.rate / 200)
    return { ...b, dep, closing: base + b.addHalf - dep }
  }).sort((a, b) => b.rate - a.rate)
}

// Lines for the depreciation shortfall journal (Dr Depreciation, Cr each asset ledger).
export function depreciationLines(books, entityId, fy, asOf) {
  const s = faSchedule(books, entityId, fy, asOf)
  if (!s.depAccount) return { lines: [], schedule: s }
  const cr = s.rows.filter((r) => r.shortfall > 0).map((r) => ({ accountId: r.account.id, dr: 0, cr: r.shortfall, memo: `${r.rate}% WDV` }))
  const total = cr.reduce((t, l) => t + l.cr, 0)
  return { lines: total ? [{ accountId: s.depAccount.id, dr: total, cr: 0 }, ...cr] : [], schedule: s, total }
}

// Register (sub-ledger of physical items) vs ledger: the register's cost by ledger should not exceed what was capitalised.
export function registerCheck(books, entityId, fy, asOf) {
  const s = faSchedule(books, entityId, fy, asOf)
  return s.rows.map((r) => {
    const items = (books.assets || []).filter((x) => x.entityId === entityId && x.accountId === r.account.id && !x.disposedOn)
    const unverified = items.filter((x) => !x.verifiedOn || diffDays(asOf, x.verifiedOn) > 365).length
    return { account: r.account, items: items.length, unverified, closing: r.closing }
  })
}
