// Budgets, cost centres and the Accounting Quality Checker (Practice OS 03).
import { accountsOf, accountMap, balances, natureOf, isPL, validateJournal, findDuplicates, findTagged } from './ledger.js'
import { detectAnomalies } from './anomalies.js'
import { reconciliation, bankState } from './bankrec.js'
import { tdsRegister } from './trade.js'
import { faSchedule } from './fixedassets.js'
import { fyMonths, monthKey, diffDays } from '../lib/dates.js'

// ── Budgets: annual amount per P&L ledger, phased evenly by month; variance on year-to-date actuals ──
export function budgetVsActual(books, entityId, fy, asOf) {
  const b = books.budgets?.[entityId]?.[fy.id] || {}
  const months = fyMonths(fy)
  const elapsed = months.filter((m) => m <= monthKey(asOf)).length
  const to = asOf < fy.end ? asOf : fy.end
  const bal = balances(books, entityId, { from: fy.start, to })
  const accs = accountsOf(books, entityId).filter(isPL)
  const mv = (id) => { const m = bal.get(id); return m ? m.dr - m.cr : 0 }
  const rows = accs.filter((a) => b[a.id] != null || mv(a.id) !== 0).map((a) => {
    const nat = natureOf(a)
    const actual = nat === 'income' ? -mv(a.id) : mv(a.id)
    const annual = b[a.id] ?? null
    const ytdBudget = annual == null ? null : Math.round(annual * elapsed / 12)
    const variance = ytdBudget == null ? null : actual - ytdBudget
    const adverse = variance == null ? false : nat === 'income' ? variance < 0 : variance > 0
    return { account: a, nature: nat, annual, ytdBudget, actual, variance, pct: ytdBudget ? variance / ytdBudget : null, adverse }
  })
  rows.sort((x, y) => (x.nature === y.nature ? Math.abs(y.actual) - Math.abs(x.actual) : x.nature === 'income' ? -1 : 1))
  const sum = (nat, k) => rows.filter((r) => r.nature === nat && r[k] != null).reduce((s, r) => s + r[k], 0)
  return { rows, elapsed, totals: { incomeBudget: sum('income', 'ytdBudget'), incomeActual: sum('income', 'actual'), expenseBudget: sum('expense', 'ytdBudget'), expenseActual: sum('expense', 'actual') } }
}

// ── Cost centres: P&L by centre from posted journals tagged at voucher level ──
export function costCentreReport(books, entityId, { from, to }) {
  const centres = (books.costCentres || []).filter((c) => c.entityId === entityId)
  const accs = accountMap(books)
  const out = new Map([...centres.map((c) => [c.id, { centre: c, income: 0, expense: 0 }]), ['__none', { centre: { id: '__none', name: 'Not allocated' }, income: 0, expense: 0 }]])
  for (const j of books.journals) {
    if (j.entityId !== entityId || j.status !== 'posted' || j.date < from || j.date > to || j.type === 'opening') continue
    const row = out.get(j.costCentre && out.has(j.costCentre) ? j.costCentre : '__none')
    for (const l of j.lines) {
      const nat = natureOf(accs.get(l.accountId))
      if (nat === 'income') row.income += (l.cr || 0) - (l.dr || 0)
      if (nat === 'expense') row.expense += (l.dr || 0) - (l.cr || 0)
    }
  }
  return [...out.values()].map((r) => ({ ...r, profit: r.income - r.expense, margin: r.income ? (r.income - r.expense) / r.income : null })).filter((r) => r.centre.id !== '__none' || r.income || r.expense)
}

// ── Accounting Quality Checker ──
export function qualityCheck(books, entityId, fy, asOf) {
  const to = asOf < fy.end ? asOf : fy.end
  const accs = accountMap(books)
  const checks = []
  const add = (id, label, severity, items, help) => checks.push({ id, label, severity, items, help, count: items.length })
  const name = (id) => accs.get(id)?.name || id
  const js = books.journals.filter((j) => j.entityId === entityId)
  // 1 duplicates among posted vouchers this FY
  const seen = new Set(); const dups = []
  for (const j of js.filter((x) => x.status === 'posted' && x.date >= fy.start && x.date <= to && ['purchase', 'payment', 'sales', 'receipt'].includes(x.type))) {
    for (const d of findDuplicates(books, j)) { const k = [j.id, d.id].sort().join('|'); if (!seen.has(k) && d.status === 'posted') { seen.add(k); dups.push({ text: `${j.number} and ${d.number} — same party & amount within 7 days`, link: `/accounting/${entityId}/daybook?open=${j.id}` }) } }
  }
  add('duplicates', 'Possible duplicate vouchers', 'high', dups, 'Same party, amount and date range. Reverse the duplicate if confirmed.')
  // 2 drafts that would not post (unbalanced / invalid) and stale drafts
  const bad = js.filter((j) => j.status !== 'posted').map((j) => ({ j, errs: validateJournal(books, { ...j, lines: j.lines.map((l) => ({ ...l, dr: l.dr || 0, cr: l.cr || 0 })) }) })).filter((x) => x.errs.length)
  add('unbalanced', 'Drafts that cannot post (unbalanced / invalid)', 'high', bad.map((x) => ({ text: `${x.j.type} draft dated ${x.j.date}: ${x.errs[0].message}`, link: `/accounting/${entityId}/daybook?open=${x.j.id}` })), 'Debits must equal credits; fix or delete the draft.')
  const stale = js.filter((j) => ['draft', 'submitted'].includes(j.status) && diffDays(to, j.date) > 7)
  add('stale', 'Drafts / submissions older than 7 days', 'medium', stale.map((j) => ({ text: `${j.type} ${j.status} since ${j.date} — ${j.narration}`, link: `/accounting/${entityId}/daybook?open=${j.id}` })), 'Unposted entries distort reports; post or delete.')
  // 3 unusual balances
  const bal = balances(books, entityId, { to })
  const unusual = []
  for (const a of accountsOf(books, entityId)) {
    const c = bal.get(a.id)?.closing || 0; if (!c) continue
    const nat = natureOf(a)
    if (a.group === 'cash_in_hand' && c < 0) unusual.push({ text: `${a.name} is negative (₹${(-c / 100).toLocaleString('en-IN')} Cr)`, link: `/accounting/${entityId}/ledgers?acc=${encodeURIComponent(a.id)}` })
    else if (nat === 'expense' && c < 0) unusual.push({ text: `Expense ledger ${a.name} has a credit balance`, link: `/accounting/${entityId}/ledgers?acc=${encodeURIComponent(a.id)}` })
    else if (nat === 'income' && c > 0) unusual.push({ text: `Income ledger ${a.name} has a debit balance`, link: `/accounting/${entityId}/ledgers?acc=${encodeURIComponent(a.id)}` })
    else if (a.group === 'suspense') unusual.push({ text: `Suspense ${a.name} not cleared (₹${(Math.abs(c) / 100).toLocaleString('en-IN')})`, link: `/accounting/${entityId}/ledgers?acc=${encodeURIComponent(a.id)}` })
    else if (a.group === 'sundry_creditors' && c > 0) unusual.push({ text: `Vendor ${a.name} has a debit balance (advance or double payment?)`, link: `/accounting/${entityId}/ledgers?acc=${encodeURIComponent(a.id)}` })
  }
  add('unusual', 'Unusual balances', 'medium', unusual, 'Negative cash, wrong-side P&L balances, uncleared suspense, vendors in debit.')
  // 4 unreconciled bank items older than 30 days
  const unrec = []
  for (const b of accountsOf(books, entityId).filter((a) => a.group === 'bank_accounts')) {
    if (!bankState(books, b.id).statement?.startDate) continue
    try { const r = reconciliation(books, entityId, b.id, to); for (const x of (r.unmatchedBook || [])) if (diffDays(to, x.date) > 30) unrec.push({ text: `${b.name}: ${x.date} ${x.narration || x.desc || ''} not on the bank statement`, link: `/accounting/${entityId}/banking` }) } catch { /* no statement */ }
  }
  add('unreconciled', 'Book entries unreconciled for 30+ days', 'medium', unrec, 'Possible stale cheques or wrong postings.')
  // 5 B2B sales without customer GSTIN
  const noGstin = js.filter((j) => j.status === 'posted' && j.type === 'sales' && j.date >= fy.start && j.date <= to && j.meta?.gst && !j.meta.gst.partyGstin && (j.meta.gst.total || 0) > 25000000)
  add('gstin', 'Large sales (> ₹2.5 L) to parties without GSTIN', 'low', noGstin.map((j) => ({ text: `${j.number} — ${name(j.partyId)} ₹${(j.meta.gst.total / 100).toLocaleString('en-IN')}`, link: `/accounting/${entityId}/daybook?open=${j.id}` })), 'Check whether the buyer is registered (B2B vs B2C large).')
  // 6 depreciation not booked & TDS deposits late
  const fa = faSchedule(books, entityId, fy, to)
  add('depreciation', 'Depreciation not booked to date', 'low', fa.rows.filter((r) => r.shortfall > 100000).map((r) => ({ text: `${r.account.name}: ₹${(r.shortfall / 100).toLocaleString('en-IN')} short at ${r.rate}%`, link: `/accounting/${entityId}/assets` })), 'Run depreciation (creates a draft journal for review).')
  const tds = findTagged(books, entityId, 'tds_payable') ? tdsRegister(books, entityId, { from: fy.start, to }).byMonth.filter((m) => (m.short > 0 && m.due < to) || m.late) : []
  add('tds', 'TDS deposited late or not deposited', 'high', tds.map((m) => ({ text: `${m.month}: ${m.short > 0 ? `₹${(m.short / 100).toLocaleString('en-IN')} pending (due ${m.due})` : `paid ${m.paidOn}, due ${m.due}`}`, link: `/accounting/${entityId}/tds` })), 'Interest u/s 201(1A) applies; deposit and file correction if needed.')
  // 7 rule-based anomalies (cash > 10k, round sums, weekend entries, blocked ITC …)
  const an = detectAnomalies(books, entityId, { from: fy.start, to }).filter((a) => !/duplicate/i.test(a.rule))
  add('anomalies', 'Rule-based anomalies', 'medium', an.map((a) => ({ text: `${a.rule}: ${a.title}`, link: a.journalIds?.[0] ? `/accounting/${entityId}/daybook?open=${a.journalIds[0]}` : `/accounting/${entityId}` })), 'Cash > ₹10,000, round-sum journals, weekend entries, blocked ITC and spikes.')
  const weight = { high: 10, medium: 4, low: 2 }
  const penalty = checks.reduce((s, c) => s + Math.min(30, c.count * weight[c.severity]), 0)
  return { checks, score: Math.max(0, 100 - penalty), issues: checks.reduce((s, c) => s + c.count, 0), asOf: to }
}
