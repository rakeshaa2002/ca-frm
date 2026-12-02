// Double-entry posting engine (blueprint §8). Amounts are integer paise.
// Rules: every journal has ≥2 lines, each line is Dr XOR Cr and non-negative, total Dr = total Cr,
// posted journals are immutable (correct via reversal), balances are always derived from posted lines.
import { fail } from './errors.js'
import { fyOf, nextFy, addDays, diffDays, fyMonths, monthKey, monthEnd } from '../lib/dates.js'
import { uid } from '../lib/rng.js'
import { stockValueAt, notBilledValue } from './stock.js'
export { stockSummary, stockValueAt, stockOnHand } from './stock.js'

export const GROUPS = {
  capital: { label: 'Capital account', nature: 'equity', bs: 'owners' },
  reserves: { label: 'Reserves & surplus', nature: 'equity', bs: 'owners' },
  secured_loans: { label: 'Secured loans', nature: 'liability', bs: 'noncurrent_liab' },
  unsecured_loans: { label: 'Unsecured loans', nature: 'liability', bs: 'noncurrent_liab' },
  bank_od: { label: 'Bank OD / cash credit', nature: 'liability', bs: 'current_liab' },
  sundry_creditors: { label: 'Sundry creditors', nature: 'liability', bs: 'current_liab' },
  duties_taxes: { label: 'Duties & taxes', nature: 'liability', bs: 'current_liab' },
  provisions: { label: 'Provisions', nature: 'liability', bs: 'current_liab' },
  current_liabilities: { label: 'Other current liabilities', nature: 'liability', bs: 'current_liab' },
  fixed_assets: { label: 'Fixed assets', nature: 'asset', bs: 'noncurrent_assets' },
  investments: { label: 'Investments', nature: 'asset', bs: 'noncurrent_assets' },
  stock_in_hand: { label: 'Stock-in-hand', nature: 'asset', bs: 'current_assets' },
  sundry_debtors: { label: 'Sundry debtors', nature: 'asset', bs: 'current_assets' },
  bank_accounts: { label: 'Bank accounts', nature: 'asset', bs: 'current_assets' },
  cash_in_hand: { label: 'Cash-in-hand', nature: 'asset', bs: 'current_assets' },
  loans_advances: { label: 'Loans & advances (asset)', nature: 'asset', bs: 'current_assets' },
  deposits: { label: 'Deposits (asset)', nature: 'asset', bs: 'current_assets' },
  sales: { label: 'Sales accounts', nature: 'income', pl: 'revenue' },
  direct_incomes: { label: 'Direct incomes', nature: 'income', pl: 'revenue' },
  indirect_incomes: { label: 'Indirect incomes', nature: 'income', pl: 'other_income' },
  purchases: { label: 'Purchase accounts', nature: 'expense', pl: 'purchases' },
  direct_expenses: { label: 'Direct expenses', nature: 'expense', pl: 'direct' },
  indirect_expenses: { label: 'Indirect expenses', nature: 'expense', pl: 'other' },
  suspense: { label: 'Suspense account', nature: 'suspense', bs: 'suspense' },
}
export const VTYPES = {
  contra: { label: 'Contra', series: 'CNT', key: 'F4' },
  payment: { label: 'Payment', series: 'PMT', key: 'F5' },
  receipt: { label: 'Receipt', series: 'RCT', key: 'F6' },
  journal: { label: 'Journal', series: 'JV', key: 'F7' },
  sales: { label: 'Sales', series: 'SAL', key: 'F8' },
  purchase: { label: 'Purchase', series: 'PUR', key: 'F9' },
  credit_note: { label: 'Sales credit note', series: 'CRN', key: 'Ctrl+F8' },
  debit_note: { label: 'Purchase debit note', series: 'DBN', key: 'Ctrl+F9' },
  sales_debit_note: { label: 'Sales debit note', series: 'SDN', key: '' },
  purchase_credit_note: { label: 'Purchase credit note', series: 'PCN', key: '' },
  expense: { label: 'Expense', series: 'EXP', key: '' },
  gst_adjustment: { label: 'GST adjustment', series: 'GSTA', key: '' },
  itc_reversal: { label: 'ITC reversal', series: 'ITCR', key: '' },
  cheque_return: { label: 'Cheque return', series: 'CHR', key: '' },
  opening: { label: 'Opening balance', series: 'OPN', key: '' },
  reversal: { label: 'Reversal', series: 'REV', key: '' },
}
export const JSTATUS = {
  draft: { label: 'Draft', tone: 'neutral' },
  submitted: { label: 'Submitted', tone: 'violet' },
  approved: { label: 'Approved', tone: 'info' },
  posted: { label: 'Posted', tone: 'ok' },
}
export const natureOf = (acc) => GROUPS[acc?.group]?.nature
export const isBS = (acc) => ['asset', 'liability', 'equity', 'suspense'].includes(natureOf(acc))
export const isPL = (acc) => ['income', 'expense'].includes(natureOf(acc))
export const isPosted = (j) => j.status === 'posted'
export const isCashBank = (acc) => acc && (acc.group === 'bank_accounts' || acc.group === 'cash_in_hand' || acc.group === 'bank_od')
export const sumLines = (lines = []) => lines.reduce((s, l) => ({ dr: s.dr + (l.dr || 0), cr: s.cr + (l.cr || 0) }), { dr: 0, cr: 0 })
export const journalTotal = (j) => sumLines(j.lines).dr

export const settingsOf = (books, entityId) => books.settings[entityId]
export const accountsOf = (books, entityId) => books.accounts.filter((a) => a.entityId === entityId)
const accCache = new WeakMap()
export function accountMap(books) {
  const arr = books.accounts
  const hit = accCache.get(arr)
  if (hit && hit.n === arr.length) return hit.map
  const map = new Map(arr.map((a) => [a.id, a]))
  accCache.set(arr, { n: arr.length, map })
  return map
}
export const findTagged = (books, entityId, tag) => books.accounts.find((a) => a.entityId === entityId && a.tags?.includes(tag))
// Ledgers the ERP vouchers post to. They are part of every chart of accounts; ensureLedgers adds any that are missing.
export const SYSTEM_LEDGERS = {
  grni: ['Goods received, not billed', 'current_liabilities'],
  round_off: ['Round off', 'indirect_expenses'],
  itc_hold: ['ITC reversed, can be reclaimed', 'loans_advances'],
  itc_lost: ['ITC reversed, cannot be reclaimed', 'indirect_expenses'],
  gst_late: ['GST interest, late fee and penalty', 'indirect_expenses'],
  gst_tcs: ['GST TCS deducted by marketplaces', 'loans_advances'],
  stock_issue: ['Materials issued from stock (contra)', 'purchases'],
  discount: ['Discount allowed or received', 'indirect_expenses'],
  bad_debts: ['Bad debts written off', 'indirect_expenses'],
  commission: ['Commission and brokerage', 'indirect_expenses'],
  cheque_charges: ['Cheque return charges recovered', 'indirect_incomes'],
  upi_card: ['UPI and card collections due', 'loans_advances'],
}
export function ensureLedgers(books, entityId, tags = Object.keys(SYSTEM_LEDGERS)) {
  for (const tag of tags) {
    if (findTagged(books, entityId, tag)) continue
    const [name, group] = SYSTEM_LEDGERS[tag]
    books.accounts.push({ id: `${entityId}:sys_${tag}`, entityId, code: `sys_${tag}`, name, group, tags: [tag] })
  }
}
export const journalsOf = (books, entityId) => books.journals.filter((j) => j.entityId === entityId)

export function fyFor(books, entityId, date) {
  const st = settingsOf(books, entityId)
  return st?.fys.find((f) => date >= f.start && date <= f.end) || null
}
export function ensureFy(books, entityId, fy) {
  const st = settingsOf(books, entityId)
  let f = st.fys.find((x) => x.id === fy.id)
  if (!f) { f = { id: fy.id, start: fy.start, end: fy.end, label: fy.label, short: fy.short, status: 'open' }; st.fys.push(f); st.fys.sort((a, b) => a.start.localeCompare(b.start)) }
  return f
}

// ───────────────────────── validation & lifecycle ─────────────────────────
export function validateJournal(books, j) {
  const errs = []
  const st = settingsOf(books, j.entityId)
  if (!st) return [{ code: 'NOT_FOUND', message: 'Accounting entity not found' }]
  if (!j.date) errs.push({ code: 'VALIDATION', message: 'Voucher date is required' })
  const fy = j.date && fyFor(books, j.entityId, j.date)
  if (j.date && !fy) errs.push({ code: 'VALIDATION', message: 'Date is outside any financial year of these books' })
  if (fy && fy.status === 'closed' && j.type !== 'opening') errs.push({ code: 'LOCKED_PERIOD', message: `${fy.label} is closed` })
  if (st.lockedUpTo && j.date <= st.lockedUpTo && j.type !== 'opening') errs.push({ code: 'LOCKED_PERIOD', message: `Books are locked up to ${st.lockedUpTo}` })
  const lines = Array.isArray(j.lines) ? j.lines : []
  if (lines.length < 2) errs.push({ code: 'UNBALANCED', message: 'A journal needs at least two lines' })
  const accs = accountMap(books)
  lines.forEach((l, i) => {
    const a = accs.get(l.accountId)
    if (!a) { errs.push({ code: 'VALIDATION', message: `Line ${i + 1}: select a ledger` }); return }
    if (a.entityId !== j.entityId) errs.push({ code: 'CROSS_ENTITY', message: `Line ${i + 1}: ${a.name} belongs to another entity — cross-entity posting is not allowed` })
    const dr = l.dr || 0, cr = l.cr || 0
    if (!Number.isInteger(dr) || !Number.isInteger(cr) || dr < 0 || cr < 0) errs.push({ code: 'VALIDATION', message: `Line ${i + 1}: amounts must be positive` })
    if (dr > 0 && cr > 0) errs.push({ code: 'VALIDATION', message: `Line ${i + 1}: a line cannot be both debit and credit` })
    if (dr === 0 && cr === 0) errs.push({ code: 'VALIDATION', message: `Line ${i + 1}: amount is zero` })
    if (st.inventory && a.tags?.includes('stock') && j.type !== 'opening') errs.push({ code: 'VALIDATION', message: `Line ${i + 1}: stock is valued from inventory — post item movements instead` })
  })
  const { dr, cr } = sumLines(lines)
  if (dr !== cr) errs.push({ code: 'UNBALANCED', message: `Debit ${(dr / 100).toFixed(2)} ≠ Credit ${(cr / 100).toFixed(2)}` })
  if (lines.length >= 2 && dr === 0) errs.push({ code: 'UNBALANCED', message: 'Voucher total is zero' })
  return errs
}
function assertValid(books, j) {
  const errs = validateJournal(books, j)
  if (errs.length) fail(errs[0].code, errs[0].message, errs)
}
const hist = (j, by, action, now, note = '') => (j.history ||= []).push({ at: now, by, action, note })
const getJ = (books, id) => books.journals.find((x) => x.id === id) || fail('NOT_FOUND', 'Voucher not found')

export function allocateNumber(books, j) {
  const fy = fyFor(books, j.entityId, j.date)
  const series = VTYPES[j.type]?.series || 'JV'
  const key = `${j.entityId}|${fy.id}|${series}`
  const n = (books.counters[key] || 0) + 1
  books.counters[key] = n
  return `${series}/${fy.short}/${String(n).padStart(4, '0')}`
}

// Compact storage: zero amounts, empty memos and empty collections are omitted.
const cleanLines = (lines = []) => lines.filter((l) => l.accountId || l.dr || l.cr).map((l) => {
  const o = { accountId: l.accountId }
  const dr = Math.round(l.dr || 0), cr = Math.round(l.cr || 0)
  if (dr) o.dr = dr
  if (cr) o.cr = cr
  if (l.memo) o.memo = l.memo
  return o
})

export function createJournal(books, input, { by, now = Date.now() }) {
  const j = { id: input.id || uid('jv'), entityId: input.entityId, type: input.type || 'journal', number: null, date: input.date, narration: input.narration || '', lines: cleanLines(input.lines), status: 'draft', createdBy: by, createdAt: now }
  if (input.ref) j.ref = input.ref
  if (input.partyId) j.partyId = input.partyId
  if (input.meta && Object.keys(input.meta).length) j.meta = input.meta
  if (input.attachments?.length) j.attachments = input.attachments
  if (input.source && input.source !== 'manual') j.source = input.source
  hist(j, by, 'created', now)
  books.journals.push(j)
  return j
}
export function updateDraft(books, id, patch, { by, now = Date.now() }) {
  const j = getJ(books, id)
  if (j.status !== 'draft') fail('IMMUTABLE', 'Only drafts can be edited — posted vouchers are corrected by reversal')
  for (const k of ['date', 'narration', 'ref', 'partyId', 'meta', 'attachments', 'type']) if (k in patch) j[k] = patch[k]
  if (patch.lines) j.lines = cleanLines(patch.lines)
  hist(j, by, 'edited', now)
  return j
}
export function deleteDraft(books, id) {
  const j = getJ(books, id)
  if (j.status !== 'draft') fail('IMMUTABLE', 'Only drafts can be deleted')
  books.journals = books.journals.filter((x) => x.id !== id)
}
export function submitJournal(books, id, { by, now = Date.now() }) {
  const j = getJ(books, id)
  if (j.status !== 'draft') fail('INVALID_TRANSITION', 'Only drafts can be submitted')
  assertValid(books, j)
  j.status = 'submitted'; j.submittedBy = by; j.submittedAt = now
  hist(j, by, 'submitted', now)
  return j
}
export function rejectJournal(books, id, { by, now = Date.now(), note = '' }) {
  const j = getJ(books, id)
  if (!['submitted', 'approved'].includes(j.status)) fail('INVALID_TRANSITION', 'Nothing to send back')
  if (!note.trim()) fail('VALIDATION', 'Add a comment for the maker')
  j.status = 'draft'; j.approvedBy = null; j.rejectionNote = note
  hist(j, by, 'sent back', now, note)
  return j
}
export function approveJournal(books, id, { by, now = Date.now() }) {
  const j = getJ(books, id)
  if (j.status !== 'submitted') fail('INVALID_TRANSITION', 'Only submitted vouchers can be approved')
  const st = settingsOf(books, j.entityId)
  if (st.makerChecker && (by === j.createdBy || by === j.submittedBy)) fail('MAKER_CHECKER', 'Maker-checker: the person who entered a voucher cannot approve it')
  assertValid(books, j)
  j.status = 'approved'; j.approvedBy = by; j.approvedAt = now
  hist(j, by, 'approved', now)
  return j
}
// direct=true lets a permitted user (partner/system) post a draft in one step; it is logged as self-approved.
export function postJournal(books, id, { by, now = Date.now(), direct = false }) {
  const j = getJ(books, id)
  if (j.status === 'posted') fail('INVALID_TRANSITION', 'Voucher already posted')
  const st = settingsOf(books, j.entityId)
  if (!direct && st.makerChecker && j.status !== 'approved') fail('MAKER_CHECKER', 'Voucher must be approved by a checker before posting')
  assertValid(books, j)
  if (direct && j.status !== 'approved') { j.approvedBy = by; j.approvedAt = now; hist(j, by, 'self-approved (direct post)', now) }
  j.number = allocateNumber(books, j)
  j.status = 'posted'; j.postedBy = by; j.postedAt = now
  hist(j, by, 'posted', now, j.number)
  return j
}
export function postDirect(books, input, { by = 'system', now = Date.now() } = {}) {
  const j = createJournal(books, input, { by, now })
  try { return postJournal(books, j.id, { by, now, direct: true }) } catch (e) { books.journals = books.journals.filter((x) => x.id !== j.id); throw e }
}
export function reverseJournal(books, id, { by, now = Date.now(), date, reason = '' }) {
  const j = getJ(books, id)
  if (j.status !== 'posted') fail('INVALID_TRANSITION', 'Only posted vouchers can be reversed')
  if (j.reversedById) fail('INVALID_TRANSITION', 'Voucher already reversed')
  if (j.reversalOf) fail('INVALID_TRANSITION', 'A reversal cannot itself be reversed — post a fresh entry')
  if (!reason.trim()) fail('VALIDATION', 'Give a reason for the reversal')
  const r = createJournal(books, {
    entityId: j.entityId, type: 'reversal', date: date || j.date, narration: `Reversal of ${j.number}: ${reason}`, ref: j.number,
    partyId: j.partyId, lines: j.lines.map((l) => ({ accountId: l.accountId, dr: l.cr, cr: l.dr, memo: l.memo })),
    meta: { reversalOfType: j.type, ...(j.meta?.gst ? { gst: negateGst(j.meta.gst), items: (j.meta.items || []).map((it) => ({ ...it, qty: -it.qty, amount: -it.amount })) } : {}), ...(j.meta?.itcRev ? { itcRev: j.meta.itcRev } : {}), ...(j.meta?.placeId ? { placeId: j.meta.placeId } : {}) }, source: 'reversal',
  }, { by, now })
  r.reversalOf = j.id
  postJournal(books, r.id, { by, now, direct: true })
  j.reversedById = r.id; j.reversedAt = now
  hist(j, by, 'reversed', now, `${r.number} — ${reason}`)
  return r
}
function negateGst(g) {
  return { ...g, taxable: -g.taxable, cgst: -g.cgst, sgst: -g.sgst, igst: -g.igst, total: -g.total, lines: (g.lines || []).map((l) => ({ ...l, taxable: -l.taxable, cgst: -l.cgst, sgst: -l.sgst, igst: -l.igst })) }
}
export function findDuplicates(books, j) {
  const total = journalTotal(j)
  const keyAcc = j.partyId || j.lines.find((l) => l.dr > 0)?.accountId
  return books.journals.filter((x) => x.id !== j.id && x.entityId === j.entityId && x.type === j.type && !x.reversedById && !x.reversalOf &&
    journalTotal(x) === total && Math.abs(diffDays(x.date, j.date)) <= 3 &&
    ((x.partyId && x.partyId === keyAcc) || x.lines.some((l) => l.accountId === keyAcc)))
}

// ───────────────────────── period lock & year end ─────────────────────────
export function lockPeriod(books, entityId, date) {
  const st = settingsOf(books, entityId)
  const closedEnd = st.fys.filter((f) => f.status === 'closed').map((f) => f.end).sort().pop()
  if (closedEnd && date < closedEnd) fail('VALIDATION', 'Cannot set the lock before a closed financial year')
  const pending = books.journals.filter((j) => j.entityId === entityId && j.status !== 'posted' && j.date <= date)
  if (pending.length) fail('VALIDATION', `${pending.length} unposted voucher(s) on or before ${date} — post or delete them first`)
  st.lockedUpTo = date
}
export function reopenPeriod(books, entityId, date) {
  const st = settingsOf(books, entityId)
  const closedEnd = st.fys.filter((f) => f.status === 'closed').map((f) => f.end).sort().pop()
  if (closedEnd && date < closedEnd) fail('VALIDATION', 'Closed financial years cannot be reopened here')
  st.lockedUpTo = date
}
export function closeYear(books, entityId, fyId, { by, now = Date.now() }) {
  const st = settingsOf(books, entityId)
  const fy = st.fys.find((f) => f.id === fyId) || fail('NOT_FOUND', 'Financial year not found')
  if (fy.status === 'closed') fail('INVALID_TRANSITION', `${fy.label} is already closed`)
  const pending = books.journals.filter((j) => j.entityId === entityId && j.date >= fy.start && j.date <= fy.end && j.status !== 'posted')
  if (pending.length) fail('VALIDATION', `${pending.length} unposted voucher(s) in ${fy.label}`)
  const nfy = ensureFy(books, entityId, nextFy(fy))
  if (books.journals.some((j) => j.entityId === entityId && j.type === 'opening' && j.date === nfy.start && j.source === 'close')) fail('CONFLICT', 'Opening balances already carried forward')
  const bal = balances(books, entityId, { to: fy.end })
  const pl = profitAndLoss(books, entityId, { from: fy.start, to: fy.end })
  if (pl.notBilled) ensureLedgers(books, entityId, ['grni'])
  const closing = new Map()
  for (const a of accountsOf(books, entityId)) {
    if (!isBS(a)) continue
    let c = bal.get(a.id)?.closing || 0
    if (st.inventory && a.tags?.includes('stock')) c = pl.closingStock
    if (st.inventory && a.tags?.includes('grni')) c = -pl.notBilled
    if (c) closing.set(a.id, c)
  }
  const profitAcc = findTagged(books, entityId, 'profit_transfer') || fail('VALIDATION', 'Tag a capital/reserves ledger as the profit transfer account')
  closing.set(profitAcc.id, (closing.get(profitAcc.id) || 0) - pl.profit)
  const lines = [...closing.entries()].filter(([, c]) => c !== 0).map(([accountId, c]) => ({ accountId, dr: c > 0 ? c : 0, cr: c < 0 ? -c : 0 }))
  const j = postDirect(books, { entityId, type: 'opening', date: nfy.start, narration: `Balances brought forward from ${fy.label} (net profit ${(pl.profit / 100).toFixed(2)} to ${profitAcc.name})`, lines, source: 'close' }, { by, now })
  fy.status = 'closed'; fy.closedAt = now; fy.closedBy = by
  if (!st.lockedUpTo || st.lockedUpTo < fy.end) st.lockedUpTo = fy.end
  return j
}

// ───────────────────────── balances & statements ─────────────────────────
// FY-aware: balances are computed inside the financial year containing `to`; the FY's opening
// journal (carried forward at year-end) supplies opening balances for balance-sheet ledgers.
export function balances(books, entityId, { from, to }) {
  const fy = fyFor(books, entityId, to) || fyOf(to)
  const start = from && from > fy.start ? from : fy.start
  const res = new Map()
  for (const a of accountsOf(books, entityId)) res.set(a.id, { opening: 0, dr: 0, cr: 0, closing: 0 })
  for (const j of books.journals) {
    if (j.entityId !== entityId || j.status !== 'posted' || j.date < fy.start || j.date > to) continue
    const asOpening = j.type === 'opening' || j.date < start
    for (const l of j.lines) {
      const r = res.get(l.accountId); if (!r) continue
      if (asOpening) r.opening += (l.dr || 0) - (l.cr || 0)
      else { r.dr += l.dr || 0; r.cr += l.cr || 0 }
    }
  }
  for (const r of res.values()) r.closing = r.opening + r.dr - r.cr
  return res
}
export function accountBalance(books, entityId, accountId, to) {
  return balances(books, entityId, { to }).get(accountId)?.closing || 0
}

export function trialBalance(books, entityId, { from, to }) {
  const bal = balances(books, entityId, { from, to })
  const accs = accountMap(books)
  const rows = []
  const t = { openingDr: 0, openingCr: 0, dr: 0, cr: 0, debit: 0, credit: 0 }
  for (const [id, r] of bal) {
    if (!r.opening && !r.dr && !r.cr) continue
    const acc = accs.get(id)
    const row = { acc, ...r, debit: r.closing > 0 ? r.closing : 0, credit: r.closing < 0 ? -r.closing : 0 }
    rows.push(row)
    if (r.opening > 0) t.openingDr += r.opening; else t.openingCr -= r.opening
    t.dr += r.dr; t.cr += r.cr; t.debit += row.debit; t.credit += row.credit
  }
  const order = Object.keys(GROUPS)
  rows.sort((a, b) => order.indexOf(a.acc.group) - order.indexOf(b.acc.group) || a.acc.name.localeCompare(b.acc.name))
  return { rows, totals: t, balanced: t.debit === t.credit && t.dr === t.cr }
}

const PL_SECTIONS = [
  ['revenue', 'Revenue from operations', 'income'], ['other_income', 'Other income', 'income'],
  ['purchases', 'Purchases of stock-in-trade / materials', 'expense'], ['inventory_change', 'Changes in inventories', 'expense'],
  ['direct', 'Direct expenses', 'expense'], ['employee', 'Employee benefits expense', 'expense'], ['finance', 'Finance costs', 'expense'],
  ['depreciation', 'Depreciation & amortisation', 'expense'], ['other', 'Other expenses', 'expense'],
]
function plSectionOf(acc) {
  const base = GROUPS[acc.group]?.pl
  if (natureOf(acc) === 'expense' && base === 'other') {
    if (acc.tags?.includes('employee')) return 'employee'
    if (acc.tags?.includes('finance')) return 'finance'
    if (acc.tags?.includes('depreciation')) return 'depreciation'
  }
  if (acc.tags?.includes('inventory_change')) return 'inventory_change'
  return base
}
export function profitAndLoss(books, entityId, { from, to }) {
  const st = settingsOf(books, entityId)
  const fy = fyFor(books, entityId, to) || fyOf(to)
  const start = from && from > fy.start ? from : fy.start
  const bal = balances(books, entityId, { from: start, to })
  const accs = accountMap(books)
  const sec = Object.fromEntries(PL_SECTIONS.map(([k, label, kind]) => [k, { key: k, label, kind, amount: 0, accounts: [] }]))
  for (const [id, r] of bal) {
    const acc = accs.get(id)
    if (!isPL(acc)) continue
    const movement = r.dr - r.cr
    if (!movement) continue
    const amount = natureOf(acc) === 'income' ? -movement : movement
    const s = sec[plSectionOf(acc)] || sec.other
    s.amount += amount; s.accounts.push({ acc, amount })
  }
  let openingStock = 0, closingStock = 0, notBilled = 0
  if (st?.inventory) {
    openingStock = stockValueAt(books, entityId, addDays(start, -1))
    closingStock = stockValueAt(books, entityId, to)
    sec.inventory_change.amount += openingStock - closingStock
    sec.inventory_change.accounts.push({ acc: { id: 'stock-change', name: 'Opening stock − closing stock (from inventory valuation)' }, amount: openingStock - closingStock })
    // goods already in stock whose bills are still to come are a purchase of this period
    notBilled = notBilledValue(books, entityId, to)
    const change = notBilled - notBilledValue(books, entityId, addDays(start, -1))
    if (change) { sec.purchases.amount += change; sec.purchases.accounts.push({ acc: { id: 'not-billed', name: 'Goods received, not billed (change)' }, amount: change }) }
  }
  for (const s of Object.values(sec)) s.accounts.sort((a, b) => b.amount - a.amount)
  const revenue = sec.revenue.amount, otherIncome = sec.other_income.amount
  const totalIncome = revenue + otherIncome
  const totalExpenses = PL_SECTIONS.filter(([, , k]) => k === 'expense').reduce((s, [key]) => s + sec[key].amount, 0)
  const grossProfit = revenue - sec.purchases.amount - sec.inventory_change.amount - sec.direct.amount
  return { from: start, to, sections: PL_SECTIONS.map(([k]) => sec[k]), revenue, otherIncome, totalIncome, totalExpenses, grossProfit, profit: totalIncome - totalExpenses, openingStock, closingStock, notBilled }
}

const BS_LIAB = [['owners', "Owners' funds"], ['noncurrent_liab', 'Non-current liabilities'], ['current_liab', 'Current liabilities']]
const BS_ASSET = [['noncurrent_assets', 'Non-current assets'], ['current_assets', 'Current assets'], ['suspense', 'Suspense (to be cleared)']]
export function balanceSheet(books, entityId, { to }) {
  const st = settingsOf(books, entityId)
  const fy = fyFor(books, entityId, to) || fyOf(to)
  const bal = balances(books, entityId, { to })
  const pl = profitAndLoss(books, entityId, { from: fy.start, to })
  const accs = accountMap(books)
  const mk = (list) => Object.fromEntries(list.map(([k, label]) => [k, { key: k, label, amount: 0, groups: {} }]))
  const L = mk(BS_LIAB), A = mk(BS_ASSET)
  for (const [id, r] of bal) {
    const acc = accs.get(id)
    if (!isBS(acc) || (st?.inventory && acc.tags?.includes('grni'))) continue
    let c = r.closing
    if (st?.inventory && acc.tags?.includes('stock')) c = pl.closingStock
    if (!c) continue
    const nat = natureOf(acc); const key = GROUPS[acc.group].bs
    const side = nat === 'asset' || nat === 'suspense' ? A : L
    const amount = side === A ? c : -c
    const sec = side[key]
    sec.amount += amount
    const g = (sec.groups[acc.group] ||= { group: acc.group, label: GROUPS[acc.group].label, amount: 0, accounts: [] })
    g.amount += amount; g.accounts.push({ acc, amount })
  }
  if (pl.notBilled) {
    const [sec, label] = pl.notBilled > 0 ? [L.current_liab, 'Goods received, not billed'] : [A.current_assets, 'Goods in transit (billed, not received)']
    sec.amount += Math.abs(pl.notBilled)
    sec.groups.__grni = { group: '__grni', label, amount: Math.abs(pl.notBilled), accounts: [] }
  }
  L.owners.amount += pl.profit
  L.owners.groups.__profit = { group: '__profit', label: `Profit & loss — ${fy.label} to date`, amount: pl.profit, accounts: [] }
  const finish = (side) => Object.values(side).map((s) => ({ ...s, groups: Object.values(s.groups).sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount)) }))
  const liabilities = finish(L), assets = finish(A).filter((s) => s.key !== 'suspense' || s.amount !== 0)
  const totalLiabilities = liabilities.reduce((s, x) => s + x.amount, 0)
  const totalAssets = assets.reduce((s, x) => s + x.amount, 0)
  return { to, fy, liabilities, assets, totalLiabilities, totalAssets, profit: pl.profit, balanced: totalLiabilities === totalAssets, difference: totalAssets - totalLiabilities }
}

// Ledger with running balance; particulars show the counter ledgers (To/By convention).
export function ledgerOf(books, entityId, accountId, { from, to }) {
  const fy = fyFor(books, entityId, to) || fyOf(to)
  const start = from && from > fy.start ? from : fy.start
  const opening = balances(books, entityId, { from: start, to }).get(accountId)?.opening || 0
  const accs = accountMap(books)
  const rows = []
  const js = books.journals.filter((j) => j.entityId === entityId && j.status === 'posted' && j.type !== 'opening' && j.date >= start && j.date <= to && j.lines.some((l) => l.accountId === accountId))
  js.sort((a, b) => a.date.localeCompare(b.date) || (a.postedAt || 0) - (b.postedAt || 0))
  let bal = opening
  for (const j of js) {
    for (const l of j.lines) {
      if (l.accountId !== accountId) continue
      const others = j.lines.filter((o) => o.accountId !== accountId && (l.dr ? o.cr : o.dr)).map((o) => accs.get(o.accountId)?.name)
      bal += (l.dr || 0) - (l.cr || 0)
      rows.push({ id: `${j.id}:${rows.length}`, date: j.date, journal: j, particulars: `${l.dr ? 'To' : 'By'} ${others.join(', ') || '—'}`, dr: l.dr || 0, cr: l.cr || 0, balance: bal })
    }
  }
  return { opening, rows, closing: bal, from: start, to }
}

export function dayBook(books, entityId, { from, to, type, status } = {}) {
  return books.journals.filter((j) => j.entityId === entityId && (!from || j.date >= from) && (!to || j.date <= to) && (!type || j.type === type) && (!status || j.status === status))
    .sort((a, b) => b.date.localeCompare(a.date) || (b.postedAt || b.createdAt || 0) - (a.postedAt || a.createdAt || 0))
}

// Direct-method cash flow: classify cash/bank movements by the counter ledgers.
export function cashFlow(books, entityId, { from, to }) {
  const fy = fyFor(books, entityId, to) || fyOf(to)
  const start = from && from > fy.start ? from : fy.start
  const accs = accountMap(books)
  const cat = (acc) => {
    if (['fixed_assets', 'investments'].includes(acc.group)) return 'investing'
    if (['capital', 'reserves', 'secured_loans', 'unsecured_loans'].includes(acc.group)) return 'financing'
    return 'operating'
  }
  const out = { operating: 0, investing: 0, financing: 0, lines: { operating: {}, investing: {}, financing: {} } }
  for (const j of books.journals) {
    if (j.entityId !== entityId || j.status !== 'posted' || j.type === 'opening' || j.date < start || j.date > to) continue
    const cashLines = j.lines.filter((l) => isCashBank(accs.get(l.accountId)))
    const other = j.lines.filter((l) => !isCashBank(accs.get(l.accountId)))
    if (!cashLines.length || !other.length) continue
    const net = cashLines.reduce((s, l) => s + (l.dr || 0) - (l.cr || 0), 0)
    const weight = other.reduce((s, l) => s + (l.dr || 0) + (l.cr || 0), 0) || 1
    let allocated = 0
    other.forEach((l, i) => {
      const acc = accs.get(l.accountId)
      const part = i === other.length - 1 ? net - allocated : Math.round((net * ((l.dr || 0) + (l.cr || 0))) / weight)
      allocated += part
      const c = cat(acc); out[c] += part
      const label = GROUPS[acc.group].label
      out.lines[c][label] = (out.lines[c][label] || 0) + part
    })
  }
  const cashAccs = accountsOf(books, entityId).filter(isCashBank)
  const bal = balances(books, entityId, { from: start, to })
  const opening = cashAccs.reduce((s, a) => s + (bal.get(a.id)?.opening || 0), 0)
  const closing = cashAccs.reduce((s, a) => s + (bal.get(a.id)?.closing || 0), 0)
  const net = out.operating + out.investing + out.financing
  return { ...out, net, opening, closing, reconciles: opening + net === closing }
}

// Bill-wise balances of every party for the financial year containing `asOf`. Money is matched in this order:
//   1. a reversal or a bounced cheque cancels the entry it belongs to
//   2. bills chosen on the receipt, payment or note   3. bills chosen later (books.allocs)
//   4. the rest goes to the oldest bill first, unless it was kept as an advance (meta.onAccount)
// After a year-end close the opening balance is split back into the bills that were open, so ages stay right.
// Each match records how it was made: 'cancel' (1), 'chosen' (2 and 3) or 'auto' (4). Money matched automatically can
// still be linked to other bills.
// net = outstanding − advance always equals the party's ledger balance.
export function openItems(books, entityId, { asOf, kind = 'receivable', partyId = null }) {
  const fy = fyFor(books, entityId, asOf) || fyOf(asOf)
  const receivable = kind === 'receivable'
  const parties = accountsOf(books, entityId).filter((a) => a.group === (receivable ? 'sundry_debtors' : 'sundry_creditors') && (!partyId || a.id === partyId))
  const per = new Map(parties.map((p) => [p.id, []]))
  let last = null // open items at the end of the closed year
  for (const j of books.journals) {
    if (j.entityId !== entityId || j.status !== 'posted' || j.date < fy.start || j.date > asOf) continue
    for (const l of j.lines) {
      const list = per.get(l.accountId); if (!list) continue
      const amt = receivable ? (l.dr || 0) - (l.cr || 0) : (l.cr || 0) - (l.dr || 0)
      if (list.at(-1)?.j === j) list.at(-1).amt += amt; else list.push({ j, amt })
    }
  }
  const broughtForward = (party, e) => {
    if (e.j.type !== 'opening' || e.j.source !== 'close') return [e]
    const prev = settingsOf(books, entityId)?.fys.find((f) => f.end === addDays(fy.start, -1))
    if (!prev) return [e]
    last ||= new Map(openItems(books, entityId, { asOf: prev.end, kind, partyId }).map((r) => [r.party.id, r]))
    const was = last.get(party.id)
    if (!was || was.net !== e.amt) return [e]
    return [...was.bills.filter((b) => b.open).map((b) => ({ j: b.j, amt: b.open, carried: true })), ...was.credits.filter((c) => c.open).map((c) => ({ j: c.j, amt: -c.open, carried: true }))]
  }
  return parties.map((party) => {
    const list = per.get(party.id).flatMap((e) => broughtForward(party, e)).filter((e) => e.amt)
      .sort((a, b) => a.j.date.localeCompare(b.j.date) || (a.j.postedAt || 0) - (b.j.postedAt || 0))
    const bills = list.filter((e) => e.amt > 0).map((e) => ({ ...e, open: e.amt, by: [] }))
    const credits = list.filter((e) => e.amt < 0).map((e) => ({ ...e, amt: -e.amt, open: -e.amt, hold: !!e.j.meta?.onAccount, to: [] }))
    const apply = (c, b, how, max = Infinity) => {
      if (!c || !b) return
      const amt = Math.min(c.open, b.open, max)
      if (amt > 0) { c.open -= amt; b.open -= amt; b.by.push({ j: c.j, amt, how }); c.to.push({ j: b.j, amt, how }) }
    }
    const bill = (id) => bills.find((b) => b.j.id === id), credit = (id) => credits.find((c) => c.j.id === id)
    for (const e of list) { const id = !e.carried && (e.j.reversalOf || e.j.meta?.returnOf); if (id) { if (e.amt > 0) apply(credit(id), bill(e.j.id), 'cancel'); else apply(credit(e.j.id), bill(id), 'cancel') } }
    for (const c of credits) if (!c.carried) { for (const a of c.j.meta?.alloc || []) apply(c, bill(a.id), 'chosen', a.amt); if (c.j.meta?.against) apply(c, bill(c.j.meta.against), 'chosen') }
    for (const a of books.allocs || []) if (a.entityId === entityId && a.date >= fy.start && a.date <= asOf) apply(credit(a.creditId), bill(a.billId), 'chosen', a.amt)
    for (const b of bills) { if (b.open) for (const c of credits) { if (!c.hold) apply(c, b, 'auto'); if (!b.open) break } }
    const outstanding = bills.reduce((t, b) => t + b.open, 0), advance = credits.reduce((t, c) => t + c.open, 0)
    return { party, bills, credits, outstanding, advance, net: outstanding - advance }
  })
}

// Ageing of open bills by bill date (an unsplit opening balance counts as one bill).
export function aging(books, entityId, { asOf, kind = 'receivable' }) {
  const buckets = ['0–30', '31–60', '61–90', '91–180', '180+']
  const bucketOf = (age) => (age <= 30 ? 0 : age <= 60 ? 1 : age <= 90 ? 2 : age <= 180 ? 3 : 4)
  const rows = []; const totals = [0, 0, 0, 0, 0]
  for (const p of openItems(books, entityId, { asOf, kind })) {
    const open = p.bills.filter((b) => b.open)
    if (!p.net && !open.length) continue
    const bk = [0, 0, 0, 0, 0]
    for (const b of open) { const i = bucketOf(diffDays(asOf, b.j.date)); bk[i] += b.open; totals[i] += b.open }
    rows.push({ acc: p.party, total: p.net, advance: p.advance, buckets: bk, bills: open.map((b) => ({ date: b.j.date, amt: b.amt, ref: b.j.number, open: b.open, age: diffDays(asOf, b.j.date) })) })
  }
  rows.sort((a, b) => b.total - a.total)
  return { buckets, rows, totals, total: rows.reduce((t, r) => t + r.total, 0) }
}

export const REGISTER_TYPES = { sales: ['sales', 'sales_debit_note', 'credit_note'], purchase: ['purchase', 'purchase_credit_note', 'expense', 'debit_note'] }
export function registers(books, entityId, { from, to, kind = 'sales' }) {
  const kinds = REGISTER_TYPES[kind === 'sales' ? 'sales' : 'purchase']
  const accs = accountMap(books)
  const typeOf = (j) => (j.type === 'reversal' ? j.meta.reversalOfType : j.type) // reversals are stored negated, so they take the sign of what they reverse
  return books.journals.filter((j) => j.entityId === entityId && j.status === 'posted' && j.meta?.gst && kinds.includes(typeOf(j)) && j.date >= from && j.date <= to)
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((j) => ({ j, date: j.date, number: j.number, party: accs.get(j.partyId)?.name || '—', gstin: j.meta.gst.partyGstin || '', invoiceNo: j.meta.gst.invoiceNo || j.ref, ...pickTax(j.meta.gst, ['credit_note', 'debit_note'].includes(typeOf(j))) }))
}
const pickTax = (g, neg) => { const s = neg ? -1 : 1; return { taxable: s * g.taxable, cgst: s * g.cgst, sgst: s * g.sgst, igst: s * g.igst, total: s * g.total, rcm: !!g.rcm, itc: g.itc !== false } }

// Uses input credit in the order the law allows (s.49, 49A, 49B, rule 88A): IGST credit first (IGST, then CGST / SGST
// where their own credit falls short), then CGST against CGST and IGST, then SGST against SGST and IGST. CGST and SGST
// credit never pay each other. Returns what to use, what is payable in cash and the credit left.
export function gstSetOff(output, credit) {
  const due = { igst: Math.max(0, output.igst), cgst: Math.max(0, output.cgst), sgst: Math.max(0, output.sgst) }
  const left = { igst: Math.max(0, credit.igst), cgst: Math.max(0, credit.cgst), sgst: Math.max(0, credit.sgst) }
  const used = { igst: 0, cgst: 0, sgst: 0 }, uses = []
  const pay = (from, head, max = Infinity) => { const amt = Math.min(left[from], due[head], Math.max(0, max)); if (amt > 0) { left[from] -= amt; due[head] -= amt; used[from] += amt; uses.push({ from, head, amt }) } }
  pay('igst', 'igst')
  const short = { cgst: Math.max(0, due.cgst - left.cgst), sgst: Math.max(0, due.sgst - left.sgst) }
  if (left.igst < short.cgst + short.sgst) { const share = Math.round((left.igst * short.cgst) / (short.cgst + short.sgst)); pay('igst', 'cgst', share); pay('igst', 'sgst', short.sgst) } else { pay('igst', 'cgst', short.cgst); pay('igst', 'sgst', short.sgst) }
  pay('igst', 'cgst'); pay('igst', 'sgst')
  pay('cgst', 'cgst'); pay('cgst', 'igst'); pay('sgst', 'sgst'); pay('sgst', 'igst')
  return { uses, used, payable: due, left, cash: due.igst + due.cgst + due.sgst }
}

const HEADS = ['igst', 'cgst', 'sgst']
const sumHeads = (x) => HEADS.reduce((t, h) => t + x[h], 0)
export function gstSummary(books, entityId, { from, to }) {
  const zero = () => ({ cgst: 0, sgst: 0, igst: 0 })
  const out = zero(), gross = zero(), rcm = zero(), permanent = zero(), temporary = zero(), reclaimed = zero()
  let taxableSales = 0, taxablePurchases = 0
  for (const r of registers(books, entityId, { from, to, kind: 'sales' })) { out.cgst += r.cgst; out.sgst += r.sgst; out.igst += r.igst; taxableSales += r.taxable }
  for (const r of registers(books, entityId, { from, to, kind: 'purchase' })) {
    taxablePurchases += r.taxable
    if (r.rcm) { rcm.cgst += r.cgst; rcm.sgst += r.sgst; rcm.igst += r.igst }
    if (r.itc) { gross.cgst += r.cgst; gross.sgst += r.sgst; gross.igst += r.igst }
  }
  for (const j of books.journals) {
    const x = j.meta?.itcRev
    if (!x || j.entityId !== entityId || j.status !== 'posted' || j.date < from || j.date > to) continue
    const box = x.table === '4B1' ? permanent : x.table === '4B2' ? temporary : reclaimed
    for (const h of HEADS) box[h] += j.type === 'reversal' ? -x[h] : x[h]
  }
  // credit available to use: table 4(A) (with reclaimed credit) less the reversals in 4(B)(1) and 4(B)(2)
  const inp = zero()
  for (const h of HEADS) inp[h] = gross[h] + reclaimed[h] - permanent[h] - temporary[h]
  const liability = { cgst: out.cgst + rcm.cgst, sgst: out.sgst + rcm.sgst, igst: out.igst + rcm.igst }
  const setOff = gstSetOff(out, inp)
  return { output: out, input: inp, grossItc: gross, permanent, temporary, reclaimed, rcm, liability, taxableSales, taxablePurchases, totalOut: sumHeads(liability), totalIn: sumHeads(inp), setOff, netPayable: setOff.cash + Math.max(0, sumHeads(rcm)), carryForward: sumHeads(setOff.left) }
}

export function monthlySeries(books, entityId, fy) {
  const months = fyMonths(fy)
  const accs = accountMap(books)
  const m = Object.fromEntries(months.map((k) => [k, { key: k, sales: 0, expenses: 0, purchases: 0, income: 0, cash: 0 }]))
  for (const j of books.journals) {
    if (j.entityId !== entityId || j.status !== 'posted' || j.type === 'opening' || j.date < fy.start || j.date > fy.end) continue
    const row = m[monthKey(j.date)]; if (!row) continue
    for (const l of j.lines) {
      const a = accs.get(l.accountId); const nat = natureOf(a)
      if (nat === 'income') { row.income += (l.cr || 0) - (l.dr || 0); if (a.group === 'sales' || a.group === 'direct_incomes') row.sales += (l.cr || 0) - (l.dr || 0) }
      if (nat === 'expense') { row.expenses += (l.dr || 0) - (l.cr || 0); if (a.group === 'purchases') row.purchases += (l.dr || 0) - (l.cr || 0) }
    }
  }
  const cashAccs = accountsOf(books, entityId).filter((a) => a.group === 'bank_accounts' || a.group === 'cash_in_hand')
  for (const k of months) {
    const end = monthEnd(`${k}-01`)
    if (end > fy.end) continue
    const bal = balances(books, entityId, { to: end })
    m[k].cash = cashAccs.reduce((s, a) => s + (bal.get(a.id)?.closing || 0), 0)
  }
  return months.map((k) => m[k])
}
