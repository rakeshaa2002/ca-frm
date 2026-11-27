// Bank reconciliation (blueprint §8 Banking, §18 acceptance: matched marked, exceptions visible,
// totals validated). Amounts in paise; statement amounts are + for deposits, − for withdrawals.
import { accountBalance, accountMap } from './ledger.js'
import { diffDays, toIso } from '../lib/dates.js'
import { parseAmount, toPaise } from '../lib/amount.js'
import { uid } from '../lib/rng.js'
import { fail } from './errors.js'

export const bankState = (books, bankAccId) => (books.bank[bankAccId] ||= { statement: { opening: 0, startDate: null, lines: [] }, matches: {}, openItems: [], imports: [], reconciledUpTo: null })

export function bookEntries(books, entityId, bankAccId, { to } = {}) {
  const st = bankState(books, bankAccId)
  const start = st.statement.startDate
  const open = new Set(st.openItems)
  const out = []
  for (const j of books.journals) {
    if (j.entityId !== entityId || j.status !== 'posted' || j.type === 'opening') continue
    if (to && j.date > to) continue
    j.lines.forEach((l, i) => {
      if (l.accountId !== bankAccId) return
      const key = `${j.id}:${i}`
      if (start && j.date < start && !open.has(key)) return
      out.push({ key, journalId: j.id, number: j.number, type: j.type, date: j.date, amount: (l.dr || 0) - (l.cr || 0), narration: j.narration, ref: j.ref || '' })
    })
  }
  return out.sort((a, b) => a.date.localeCompare(b.date))
}
const matchedBookKeys = (st) => new Set(Object.values(st.matches))

function score(line, entry) {
  if (line.amount !== entry.amount) return -1
  const dd = Math.abs(diffDays(line.date, entry.date))
  if (dd > 7) return -1
  let s = 100 - dd * 6
  const refs = [entry.ref, entry.number].filter(Boolean).map((r) => r.toLowerCase())
  const text = `${line.desc} ${line.ref}`.toLowerCase()
  if (refs.some((r) => r.length > 3 && text.includes(r)) || (line.ref && `${entry.narration} ${entry.ref}`.toLowerCase().includes(line.ref.toLowerCase()))) s += 25
  return s
}
// Proposes one-to-one matches for unmatched lines (does not mutate).
export function proposeMatches(books, entityId, bankAccId) {
  const st = bankState(books, bankAccId)
  const used = matchedBookKeys(st)
  const entries = bookEntries(books, entityId, bankAccId).filter((e) => !used.has(e.key))
  const props = []
  for (const line of st.statement.lines) {
    if (st.matches[line.id]) continue
    let best = null
    for (const e of entries) {
      if (used.has(e.key)) continue
      const sc = score(line, e)
      if (sc >= 0 && (!best || sc > best.score)) best = { lineId: line.id, key: e.key, score: sc }
    }
    if (best) { props.push(best); used.add(best.key) }
  }
  return props
}
export function applyMatch(books, entityId, bankAccId, lineId, key) {
  const st = bankState(books, bankAccId)
  const line = st.statement.lines.find((l) => l.id === lineId) || fail('NOT_FOUND', 'Statement line not found')
  const entry = bookEntries(books, entityId, bankAccId).find((e) => e.key === key) || fail('NOT_FOUND', 'Book entry not found')
  if (st.matches[lineId]) fail('CONFLICT', 'Statement line already matched')
  if (matchedBookKeys(st).has(key)) fail('CONFLICT', 'Book entry already matched')
  if (line.amount !== entry.amount) fail('VALIDATION', 'Amounts differ — matching requires equal amounts (post an adjustment for the difference)')
  st.matches[lineId] = key
}
export function unmatch(books, bankAccId, lineId) { delete bankState(books, bankAccId).matches[lineId] }

export function reconciliation(books, entityId, bankAccId, asOf) {
  const st = bankState(books, bankAccId)
  const accs = accountMap(books)
  const entries = bookEntries(books, entityId, bankAccId, { to: asOf })
  const used = matchedBookKeys(st)
  const stmtLines = st.statement.lines.filter((l) => l.date <= asOf)
  const unmatchedBook = entries.filter((e) => !used.has(e.key))
  const unmatchedStmt = stmtLines.filter((l) => !st.matches[l.id])
  const matched = stmtLines.filter((l) => st.matches[l.id]).map((l) => ({ line: l, entry: entries.find((e) => e.key === st.matches[l.id]) }))
  const bookBalance = accountBalance(books, entityId, bankAccId, asOf)
  const stmtBalance = st.statement.opening + stmtLines.reduce((s, l) => s + l.amount, 0)
  const sum = (arr, f) => arr.filter(f).reduce((s, x) => s + x.amount, 0)
  const adj = {
    depositsNotCredited: sum(unmatchedBook, (e) => e.amount > 0),
    chequesNotPresented: -sum(unmatchedBook, (e) => e.amount < 0),
    creditsNotInBooks: sum(unmatchedStmt, (l) => l.amount > 0),
    debitsNotInBooks: -sum(unmatchedStmt, (l) => l.amount < 0),
  }
  const computedBank = bookBalance - adj.depositsNotCredited + adj.chequesNotPresented + adj.creditsNotInBooks - adj.debitsNotInBooks
  return {
    account: accs.get(bankAccId), asOf, bookBalance, stmtBalance, computedBank, difference: stmtBalance - computedBank,
    valid: stmtBalance === computedBank, matched, unmatchedBook, unmatchedStmt, adj, statementStart: st.statement.startDate,
    lastLineDate: st.statement.lines.at(-1)?.date || null, reconciledUpTo: st.reconciledUpTo,
  }
}

// CSV import with validation preview and duplicate detection (blueprint §4: imports with preview).
const parseDate = (s) => {
  const t = String(s || '').trim()
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t); if (m) return t
  m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(t)
  if (m) { const d = new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1])); if (d.getDate() === Number(m[1])) return toIso(d) }
  return null
}
export function previewStatement(books, bankAccId, rows) {
  const st = bankState(books, bankAccId)
  const header = rows[0]?.map((h) => h.trim().toLowerCase()) || []
  const idx = (names) => header.findIndex((h) => names.some((n) => h.includes(n)))
  const ci = { date: idx(['date']), desc: idx(['desc', 'narration', 'particular']), ref: idx(['ref', 'chq', 'utr']), dr: idx(['withdraw', 'debit', 'dr']), cr: idx(['deposit', 'credit', 'cr']), bal: idx(['balance']) }
  const out = []
  const seen = new Set(st.statement.lines.map((l) => `${l.date}|${l.amount}|${(l.ref || l.desc).toLowerCase()}`))
  rows.slice(1).forEach((r, i) => {
    const rowNo = i + 2
    const date = parseDate(r[ci.date])
    const dr = ci.dr >= 0 && String(r[ci.dr] || '').trim() ? parseAmount(r[ci.dr]) : 0
    const cr = ci.cr >= 0 && String(r[ci.cr] || '').trim() ? parseAmount(r[ci.cr]) : 0
    const desc = (r[ci.desc] || '').trim(); const ref = ci.ref >= 0 ? (r[ci.ref] || '').trim() : ''
    const errors = []
    if (!date) errors.push('Invalid date')
    if (dr == null || cr == null) errors.push('Amount is not a number')
    else if (dr && cr) errors.push('Both withdrawal and deposit filled')
    else if (!dr && !cr) errors.push('No amount')
    const amount = toPaise((cr || 0) - (dr || 0))
    const key = `${date}|${amount}|${(ref || desc).toLowerCase()}`
    const duplicate = !errors.length && seen.has(key)
    if (!errors.length && !duplicate) seen.add(key)
    out.push({ rowNo, date, desc, ref, amount, balance: ci.bal >= 0 ? toPaise(parseAmount(r[ci.bal]) || 0) : null, errors, duplicate })
  })
  return { rows: out, valid: out.filter((r) => !r.errors.length && !r.duplicate), invalid: out.filter((r) => r.errors.length), duplicates: out.filter((r) => r.duplicate), columnsFound: ci }
}
export function applyStatement(books, bankAccId, preview, { by, now = Date.now(), file = 'statement.csv', openingBalance } = {}) {
  const st = bankState(books, bankAccId)
  const add = preview.valid.map((r) => ({ id: uid('bl'), date: r.date, desc: r.desc, ref: r.ref, amount: r.amount, balance: r.balance, importedAt: now }))
  if (!st.statement.startDate && add.length) {
    st.statement.startDate = add.map((a) => a.date).sort()[0]
    if (openingBalance != null) st.statement.opening = openingBalance
  }
  st.statement.lines.push(...add)
  st.statement.lines.sort((a, b) => a.date.localeCompare(b.date))
  st.imports.push({ at: now, by, file, added: add.length, duplicates: preview.duplicates.length, invalid: preview.invalid.length })
  return add
}
