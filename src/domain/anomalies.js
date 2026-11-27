// Rule-based anomaly checks over posted books ("AI-flagged anomalies before sign-off").
// Every flag is a deterministic rule with provenance — a prompt for human review, not a conclusion.
import { accountMap, balances, journalTotal, aging, natureOf } from './ledger.js'
import { isSunday, monthKey, diffDays } from '../lib/dates.js'

const RS = (n) => n * 100 // rupees → paise
export function detectAnomalies(books, entityId, { from, to }) {
  const accs = accountMap(books)
  const out = []
  const add = (a) => out.push({ confidence: 'Rule-based check', ...a })
  const js = books.journals.filter((j) => j.entityId === entityId && j.status === 'posted' && !j.reversedById && !j.reversalOf && j.type !== 'opening' && j.date >= from && j.date <= to)

  for (const j of js) {
    // 1. Cash payment above ₹10,000 in a single voucher (cash deposits into bank are contra, not payments)
    for (const l of j.lines) {
      const a = accs.get(l.accountId)
      if (j.type !== 'contra' && a?.group === 'cash_in_hand' && l.cr > RS(10000) && !j.lines.some((x) => x.dr && ['bank_accounts', 'bank_od'].includes(accs.get(x.accountId)?.group))) {
        const to2 = j.lines.find((x) => x.dr > 0); const payee = accs.get(to2?.accountId)
        add({ id: `cash40a:${j.id}`, rule: 'Cash payment > ₹10,000', severity: 'high', title: `Cash payment of ₹${(l.cr / 100).toLocaleString('en-IN')} to ${payee?.name || 'payee'}`, detail: 'Single cash payment above ₹10,000 — check whether the expense may be disallowed under section 40A(3).', amount: l.cr, date: j.date, journalIds: [j.id], suggestion: 'Confirm payment mode / exception; prefer banking channel.' })
      }
    }
    // 2. Round-sum manual journal ≥ ₹1,00,000
    const total = journalTotal(j)
    if (j.type === 'journal' && total >= RS(100000) && total % RS(10000) === 0) add({ id: `round:${j.id}`, rule: 'Round-sum manual journal', severity: 'medium', title: `Round-sum journal ₹${(total / 100).toLocaleString('en-IN')} — ${j.number}`, detail: `Manual journal with a round amount: “${j.narration || 'no narration'}”. Verify supporting evidence.`, amount: total, date: j.date, journalIds: [j.id], suggestion: 'Attach working / approval for the adjustment.' })
    // 3. Manual journal dated on a Sunday
    if (j.type === 'journal' && isSunday(j.date)) add({ id: `sunday:${j.id}`, rule: 'Weekend manual entry', severity: 'low', title: `Manual journal dated Sunday — ${j.number}`, detail: 'Manual adjustments dated on a non-working day deserve a second look.', amount: total, date: j.date, journalIds: [j.id], suggestion: 'Confirm the voucher date with the source document.' })
    // 8. ITC claimed on a blocked-credit expense
    if (j.type === 'purchase' && j.meta?.gst?.itc && j.meta.gst.lines?.some((gl) => accs.get(gl.accountId)?.tags?.includes('blocked_itc'))) {
      const acc = accs.get(j.meta.gst.lines.find((gl) => accs.get(gl.accountId)?.tags?.includes('blocked_itc')).accountId)
      add({ id: `itc:${j.id}`, rule: 'ITC on blocked credit', severity: 'high', title: `ITC claimed on ${acc.name} — ${j.number}`, detail: 'Input tax credit was taken on an expense ledger marked as a blocked credit. Review eligibility before filing GSTR-3B.', amount: j.meta.gst.cgst + j.meta.gst.sgst + j.meta.gst.igst, date: j.date, journalIds: [j.id], suggestion: 'Reverse ITC or reclassify the expense.' })
    }
    // 10. Professional fees above ₹30,000 paid without TDS
    if (j.type === 'payment' && !j.meta?.tds && total > RS(30000)) {
      const payee = accs.get(j.lines.find((x) => x.dr > 0)?.accountId)
      if (payee?.tags?.includes('professional')) add({ id: `tds:${j.id}`, rule: 'TDS not deducted', severity: 'medium', title: `No TDS on ₹${(total / 100).toLocaleString('en-IN')} paid to ${payee.name}`, detail: 'Payee is tagged as a professional and the amount exceeds the usual threshold — check TDS applicability.', amount: total, date: j.date, journalIds: [j.id], suggestion: 'Deduct/deposit TDS or document why it is not applicable.' })
    }
  }
  // 4. Duplicate purchase bills
  const purchases = js.filter((j) => j.type === 'purchase')
  for (let i = 0; i < purchases.length; i++) for (let k = i + 1; k < purchases.length; k++) {
    const a = purchases[i], b = purchases[k]
    if (a.partyId && a.partyId === b.partyId && journalTotal(a) === journalTotal(b) && Math.abs(diffDays(a.date, b.date)) <= 3) {
      add({ id: `dup:${a.id}:${b.id}`, rule: 'Possible duplicate bill', severity: 'high', title: `Possible duplicate bill from ${accs.get(a.partyId)?.name}`, detail: `${a.number} and ${b.number} have the same supplier and amount within ${Math.abs(diffDays(a.date, b.date))} day(s). Supplier refs: ${a.ref || '—'} / ${b.ref || '—'}.`, amount: journalTotal(b), date: b.date, journalIds: [a.id, b.id], suggestion: 'Check the supplier invoice numbers; reverse the duplicate.' })
    }
  }
  // 5. Suspense balance
  const bal = balances(books, entityId, { to })
  for (const [id, r] of bal) {
    const a = accs.get(id)
    if (a.group === 'suspense' && r.closing !== 0) add({ id: `susp:${id}`, rule: 'Suspense not cleared', severity: 'medium', title: `Suspense balance ₹${(Math.abs(r.closing) / 100).toLocaleString('en-IN')}`, detail: 'Unexplained balance in the suspense account must be cleared before finalisation.', amount: Math.abs(r.closing), date: to, journalIds: [], accountId: id, suggestion: 'Identify and reclassify the entries.' })
  }
  // 6. Negative cash-in-hand on any day
  for (const a of books.accounts.filter((x) => x.entityId === entityId && x.group === 'cash_in_hand')) {
    let run = bal.get(a.id)?.opening || 0
    const days = js.filter((j) => j.lines.some((l) => l.accountId === a.id)).sort((x, y) => x.date.localeCompare(y.date))
    for (const j of days) { for (const l of j.lines) if (l.accountId === a.id) run += (l.dr || 0) - (l.cr || 0); if (run < 0) { add({ id: `negcash:${a.id}:${j.date}`, rule: 'Negative cash balance', severity: 'high', title: `${a.name} negative on ${j.date}`, detail: 'Cash cannot go negative — an entry is missing or misdated.', amount: -run, date: j.date, journalIds: [j.id], accountId: a.id, suggestion: 'Check cash receipts and voucher dates.' }); break } }
  }
  // 7. Expense spikes vs trailing 3-month average
  const byAccMonth = new Map()
  for (const j of js) for (const l of j.lines) {
    const a = accs.get(l.accountId)
    if (natureOf(a) !== 'expense' || a.group === 'purchases') continue
    const key = `${a.id}|${monthKey(j.date)}`
    byAccMonth.set(key, (byAccMonth.get(key) || 0) + (l.dr || 0) - (l.cr || 0))
  }
  const months = [...new Set([...byAccMonth.keys()].map((k) => k.split('|')[1]))].sort()
  const accIds = [...new Set([...byAccMonth.keys()].map((k) => k.split('|')[0]))]
  for (const id of accIds) for (let i = 3; i < months.length; i++) {
    const cur = byAccMonth.get(`${id}|${months[i]}`) || 0
    const prev = [1, 2, 3].map((d) => byAccMonth.get(`${id}|${months[i - d]}`) || 0)
    const avg = prev.reduce((s, x) => s + x, 0) / 3
    if (avg > 0 && cur > avg * 2.5 && cur > RS(20000)) add({ id: `spike:${id}:${months[i]}`, rule: 'Expense spike', severity: 'low', title: `${accs.get(id).name} up ${Math.round((cur / avg - 1) * 100)}% in ${months[i]}`, detail: `₹${(cur / 100).toLocaleString('en-IN')} vs 3-month average ₹${Math.round(avg / 100).toLocaleString('en-IN')}.`, amount: cur, date: `${months[i]}-28`, journalIds: [], accountId: id, suggestion: 'Confirm the spend is genuine and correctly classified.' })
  }
  // 9. Receivables older than 180 days
  const ag = aging(books, entityId, { asOf: to, kind: 'receivable' })
  for (const r of ag.rows) if (r.buckets[4] > 0) add({ id: `age:${r.acc.id}`, rule: 'Old receivable', severity: 'low', title: `${r.acc.name}: ₹${(r.buckets[4] / 100).toLocaleString('en-IN')} outstanding > 180 days`, detail: 'Consider recoverability and provisioning.', amount: r.buckets[4], date: to, journalIds: [], accountId: r.acc.id, suggestion: 'Obtain confirmation or provide for doubtful debts.' })

  const order = { high: 0, medium: 1, low: 2 }
  return out.sort((a, b) => order[a.severity] - order[b.severity] || b.amount - a.amount)
}
