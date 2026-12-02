// Finance work on client books: post-dated and returned cheques, GST adjustments, ITC reversal, auto-reversing
// journals, linking money to bills, write-offs, online payment batches and progress milestones.
import { fail } from '../../domain/errors.js'
import { requirePerm, can } from '../../domain/rbac.js'
import * as L from '../../domain/ledger.js'
import * as F from '../../domain/finance.js'
import * as E from '../../domain/erp.js'
import { buildVoucher, buildPayment, buildReceipt, buildJournal } from '../../domain/gst.js'
import { uid } from '../../lib/rng.js'
import { fyOf, diffDays, fmtDate } from '../../lib/dates.js'
import { booksKit, rupees } from './booksKit.js'

const BANK_HOLD = 30 // days after a change of bank details during which whoever changed them cannot approve a payment

export function financeApi(ctx) {
  const { tx, done, now } = ctx
  const { guard, openDate, checkAlloc, tellChecker, enterVoucher, enterApproved, doneWord } = booksKit(ctx)
  const text = (v) => String(v || '').trim()
  const mine = (list, id, entityId, what) => (list || []).find((x) => x.id === id && x.entityId === entityId) || fail('NOT_FOUND', `${what} not found`)
  const bankOf = (d, entityId, id) => d.books.accounts.find((a) => a.id === id && a.entityId === entityId && a.group === 'bank_accounts') || fail('VALIDATION', 'Choose the bank account')
  const partyOf = (d, entityId, id, group) => d.books.accounts.find((a) => a.id === id && a.entityId === entityId && a.group === group) || fail('VALIDATION', group === 'sundry_creditors' ? 'Choose the supplier' : 'Choose the customer')
  const serial = (d, entityId, key, series, date) => { const fy = fyOf(date); d.books.docCounters ||= {}; const k = `${entityId}|${key}|${fy.id}`; d.books.docCounters[k] = (d.books.docCounters[k] || 0) + 1; return `${series}/${fy.short}/${String(d.books.docCounters[k]).padStart(3, '0')}` }
  const edit = (action, fn) => (actorId, entityId, ...rest) => tx(actorId, action, (d, u) => { requirePerm(u, 'accounting.create', 'change these books'); guard(d, u, entityId); return fn(d, u, entityId, ...rest) })
  const entered = (j, action, what) => done({ id: j.id, status: j.status, number: j.number }, { target: { type: 'journal', id: j.id }, entityId: j.entityId, summary: `${what} ${doneWord(j, action)} — ${rupees(L.journalTotal(j))}` })

  return {
    // ───────────── cheques ─────────────
    savePdc: edit('pdc.save', (d, u, entityId, f) => {
      const b = d.books
      const old = f.id ? mine(b.pdcs, f.id, entityId, 'Cheque') : null
      const dir = old?.dir || f.dir
      if (!['in', 'out'].includes(dir)) fail('VALIDATION', 'Choose received or issued')
      if (old && !['held', 'due', 'stale'].includes(F.pdcStage(b, old, ctx.today()).key)) fail('IMMUTABLE', 'This cheque can no longer be changed')
      const party = partyOf(d, entityId, f.partyId, dir === 'in' ? 'sundry_debtors' : 'sundry_creditors')
      const chequeNo = text(f.chequeNo), amount = Math.round(Number(f.amount) || 0)
      if (!/^\d{6}$/.test(chequeNo)) fail('VALIDATION', 'A cheque number has 6 digits')
      if (!(amount > 0)) fail('VALIDATION', 'Enter the amount')
      for (const [v, what] of [[f.on, dir === 'in' ? 'date received' : 'date issued'], [f.chequeDate, 'date on the cheque']]) if (!/^\d{4}-\d{2}-\d{2}$/.test(v || '')) fail('VALIDATION', `Enter the ${what}`)
      if (f.on > ctx.today()) fail('VALIDATION', 'That date cannot be in the future')
      if (f.chequeDate < f.on) fail('VALIDATION', 'A post-dated cheque is dated after the day it is given')
      if (dir === 'in' && !text(f.bank)) fail('VALIDATION', 'Enter the customer’s bank')
      const bankId = dir === 'out' ? bankOf(d, entityId, f.bankId).id : ''
      if ((b.pdcs || []).some((p) => p.entityId === entityId && p.id !== old?.id && !p.cancelled && p.dir === dir && p.chequeNo === chequeNo && (dir === 'out' ? p.bankId === bankId : p.partyId === party.id))) fail('DUPLICATE', 'This cheque is already in the list')
      const row = old || { id: uid('pdc'), entityId, dir, createdBy: u.id, createdAt: now() }
      Object.assign(row, { partyId: party.id, chequeNo, amount, on: f.on, chequeDate: f.chequeDate, bank: dir === 'in' ? text(f.bank) : '', bankId, notes: text(f.notes), alloc: (f.alloc || []).filter((a) => a.amt > 0).map((a) => ({ id: a.id, amt: Math.round(a.amt) })) })
      checkAlloc(d, { entityId, date: ctx.today(), lines: [{ accountId: party.id, dr: amount }], meta: { alloc: row.alloc } })
      if (!old) (b.pdcs ||= []).unshift(row)
      return done(row.id, { target: { type: 'account', id: party.id, label: party.name }, entityId, summary: `Post-dated cheque ${chequeNo} ${dir === 'in' ? 'from' : 'to'} ${party.name} ${old ? 'updated' : 'added'}: ${rupees(amount)}, dated ${fmtDate(f.chequeDate)}` })
    }),
    cancelPdc: edit('pdc.cancel', (d, u, entityId, id, reason) => {
      const p = mine(d.books.pdcs, id, entityId, 'Cheque')
      if (!['held', 'due', 'stale'].includes(F.pdcStage(d.books, p, ctx.today()).key)) fail('INVALID_TRANSITION', 'This cheque is already in the books')
      if (!text(reason)) fail('VALIDATION', 'Give the reason')
      p.cancelled = { by: u.id, at: now(), reason: text(reason) }
      return done(true, { entityId, summary: `Post-dated cheque ${p.chequeNo} cancelled (${text(reason)})` })
    }),
    // Banking a received cheque, or releasing one we issued, makes the receipt or payment voucher.
    depositPdc: edit('pdc.deposit', (d, u, entityId, id, { date, bankId }, { action = 'submit' } = {}) => {
      const b = d.books
      const p = mine(b.pdcs, id, entityId, 'Cheque')
      const stage = F.pdcStage(b, p, date || ctx.today())
      if (stage.key === 'stale') fail('VALIDATION', 'This cheque is more than 3 months old, so the bank will refuse it. Ask for a new one')
      if (!['held', 'due'].includes(stage.key)) fail('INVALID_TRANSITION', 'This cheque is already in the books or cancelled')
      if (!date || date < p.chequeDate) fail('VALIDATION', `This cheque cannot be banked before ${fmtDate(p.chequeDate)}`)
      const bank = bankOf(d, entityId, p.dir === 'out' ? p.bankId : bankId)
      // bills paid some other way since the cheque was recorded are left out
      const open = L.openItems(b, entityId, { asOf: date, kind: p.dir === 'in' ? 'receivable' : 'payable', partyId: p.partyId })[0]
      const alloc = (p.alloc || []).map((a) => ({ id: a.id, amt: Math.min(a.amt, open?.bills.find((x) => x.j.id === a.id)?.open || 0) })).filter((a) => a.amt > 0)
      const common = { entityId, date, amount: p.amount, ref: `CHQ ${p.chequeNo}`, bankId: bank.id, mode: 'cheque', alloc, meta: { pdcId: p.id } }
      const j = enterVoucher(d, u, entityId, p.dir === 'in' ? buildReceipt(b, { ...common, payerId: p.partyId }) : buildPayment(b, { ...common, payeeId: p.partyId }), { action, confirmDuplicate: true })
      p.journalId = j.id
      return entered(j, action, `Post-dated cheque ${p.chequeNo} ${p.dir === 'in' ? 'deposited' : 'released'},`)
    }),
    returnCheque: edit('cheque.return', (d, u, entityId, f, { action = 'submit' } = {}) => {
      L.ensureLedgers(d.books, entityId, ['cheque_charges'])
      const j = enterVoucher(d, u, entityId, F.buildChequeReturn(d.books, { ...f, entityId }), { action, confirmDuplicate: true })
      return entered(j, action, 'Cheque return')
    }),

    // ───────────── GST ─────────────
    gstAdjust: edit('gst.adjust', (d, u, entityId, f, { action = 'submit' } = {}) => {
      L.ensureLedgers(d.books, entityId, ['gst_late'])
      if (f.bankId) bankOf(d, entityId, f.bankId)
      const j = enterVoucher(d, u, entityId, F.buildGstAdjustment(d.books, { ...f, entityId }), { action, confirmDuplicate: true })
      return entered(j, action, 'GST adjustment')
    }),
    // Rule 37 amounts are worked out again here, so nobody can reverse more than is due or reclaim too early.
    reverseItc: edit('gst.itc_reversal', (d, u, entityId, f, { action = 'submit' } = {}) => {
      L.ensureLedgers(d.books, entityId, ['itc_hold', 'itc_lost'])
      let form = { ...f, entityId, bills: [] }
      if (f.rule === 'rule37') {
        if (!f.date) fail('VALIDATION', 'Enter the date')
        const rows = F.rule37Rows(d.books, entityId, f.date).filter((r) => (f.billIds || []).includes(r.j.id) && r.reclaim === !!f.reclaim)
        if (!rows.length || rows.length !== new Set(f.billIds).size) fail('VALIDATION', 'Choose bills from the list for this date')
        const bills = rows.map((r) => ({ id: r.j.id, igst: Math.abs(r.change.igst), cgst: Math.abs(r.change.cgst), sgst: Math.abs(r.change.sgst) }))
        form = { ...form, bills, ...['igst', 'cgst', 'sgst'].reduce((o, h) => ({ ...o, [h]: bills.reduce((t, x) => t + x[h], 0) }), {}) }
      } else if (text(f.narration).length < 5) fail('VALIDATION', 'Explain how the amount was worked out')
      const j = enterVoucher(d, u, entityId, F.buildItcReversal(d.books, form), { action, confirmDuplicate: true })
      return entered(j, action, f.reclaim ? 'ITC reclaim' : 'ITC reversal')
    }),

    // ───────────── journals that reverse themselves ─────────────
    saveReversing: edit('voucher.reversing', (d, u, entityId, f, { action = 'submit' } = {}) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(f.reverseOn || '') || f.reverseOn <= f.date) fail('VALIDATION', 'The reversal date must be after the journal date')
      if (!text(f.narration)) fail('VALIDATION', 'Say what this journal is for')
      const j = enterVoucher(d, u, entityId, buildJournal(d.books, { entityId, date: f.date, ref: f.ref, narration: text(f.narration), lines: f.lines, meta: { autoReverse: f.reverseOn } }), { action, costCentre: f.costCentre })
      return entered(j, action, `Reversing journal (reverses on ${fmtDate(f.reverseOn)})`)
    }),
    // The reversal was approved with the journal, so anyone who can post may run the ones that are due.
    postReversals: (actorId, entityId) => tx(actorId, 'voucher.auto_reverse', (d, u) => {
      requirePerm(u, 'accounting.post', 'post reversals'); guard(d, u, entityId)
      const due = F.autoReversals(d.books, entityId, ctx.today()).filter((r) => r.due)
      if (!due.length) fail('VALIDATION', 'No reversals are due')
      const numbers = due.map(({ j, on }) => { openDate(d, entityId, on); return L.reverseJournal(d.books, j.id, { by: u.id, now: now(), date: on, reason: 'reversal date reached' }).number })
      return done(numbers.length, { entityId, summary: `${numbers.length} reversing journal(s) reversed: ${numbers.join(', ')}` })
    }),

    // ───────────── money and bills ─────────────
    // Links an advance, on-account payment or note to bills. Both are on the same ledger, so no entry is needed.
    linkCredit: edit('bills.link', (d, u, entityId, { kind, partyId, creditId, items, date }) => {
      const b = d.books
      if (!['receivable', 'payable'].includes(kind)) fail('VALIDATION', 'Choose customers or suppliers')
      const party = partyOf(d, entityId, partyId, kind === 'receivable' ? 'sundry_debtors' : 'sundry_creditors')
      openDate(d, entityId, date)
      const row = L.openItems(b, entityId, { asOf: date, kind, partyId })[0]
      const left = (x, list) => x.amt - list.filter((m) => m.how !== 'auto').reduce((t, m) => t + m.amt, 0)
      const credit = row?.credits.find((c) => c.j.id === creditId) || fail('NOT_FOUND', 'That receipt, payment or note was not found')
      const rows = (items || []).map((i) => ({ billId: i.billId, amt: Math.round(Number(i.amt) || 0) })).filter((i) => i.amt)
      if (!rows.length) fail('VALIDATION', 'Enter an amount against at least one bill')
      if (rows.some((i) => i.amt < 0)) fail('VALIDATION', 'Amounts cannot be negative')
      if (new Set(rows.map((i) => i.billId)).size !== rows.length) fail('VALIDATION', 'Each bill can be chosen once')
      const total = rows.reduce((t, i) => t + i.amt, 0), free = left(credit, credit.to)
      if (total > free) fail('VALIDATION', `Only ${rupees(free)} of ${credit.j.number} can be linked`)
      for (const i of rows) {
        const bill = row.bills.find((x) => x.j.id === i.billId) || fail('NOT_FOUND', 'Bill not found')
        if (i.amt > left(bill, bill.by)) fail('VALIDATION', `Only ${rupees(left(bill, bill.by))} of ${bill.j.meta?.gst?.invoiceNo || bill.j.number} can be linked`)
        ;(b.allocs ||= []).push({ id: uid('al'), entityId, partyId, creditId, billId: i.billId, amt: i.amt, date, by: u.id, at: now() })
      }
      return done(total, { target: { type: 'account', id: party.id, label: party.name }, entityId, summary: `${rupees(total)} of ${credit.j.number} linked to ${rows.length} bill(s) of ${party.name}` })
    }),
    unlinkCredit: edit('bills.unlink', (d, u, entityId, id) => {
      const a = mine(d.books.allocs, id, entityId, 'Link')
      openDate(d, entityId, a.date)
      d.books.allocs = d.books.allocs.filter((x) => x.id !== id)
      return done(true, { entityId, summary: `Link of ${rupees(a.amt)} removed` })
    }),
    // A small difference on one bill: discount, rounding or a bad debt. It does not change GST (that needs a note).
    writeOff: edit('bills.write_off', (d, u, entityId, { kind, partyId, billId, amount, reason, date, narration }, { action = 'submit' } = {}) => {
      const customers = kind === 'receivable'
      const party = partyOf(d, entityId, partyId, customers ? 'sundry_debtors' : 'sundry_creditors')
      const tag = { discount: 'discount', round_off: 'round_off', ...(customers ? { bad_debts: 'bad_debts' } : {}) }[reason] || fail('VALIDATION', 'Choose the reason')
      const amt = Math.round(Number(amount) || 0)
      if (!(amt > 0)) fail('VALIDATION', 'Enter the amount')
      if (reason === 'round_off' && amt >= 100) fail('VALIDATION', 'Rounding is for amounts below ₹1. Choose discount or bad debt')
      if (text(narration).length < 5) fail('VALIDATION', 'Say why this amount is written off')
      L.ensureLedgers(d.books, entityId, [tag])
      const ledger = L.findTagged(d.books, entityId, tag).id
      const lines = customers ? [{ accountId: ledger, dr: amt, cr: 0 }, { accountId: party.id, dr: 0, cr: amt }] : [{ accountId: party.id, dr: amt, cr: 0 }, { accountId: ledger, dr: 0, cr: amt }]
      const j = enterVoucher(d, u, entityId, buildJournal(d.books, { entityId, date, partyId: party.id, narration: text(narration), lines, meta: { alloc: [{ id: billId, amt }], writeOff: reason } }), { action, confirmDuplicate: true })
      return entered(j, action, `Write-off for ${party.name}`)
    }),

    // ───────────── online payments ─────────────
    createPaymentRun: edit('payments.create', (d, u, entityId, { bankId, date, lines }) => {
      const b = d.books
      const bank = bankOf(d, entityId, bankId)
      if (!date || date < ctx.today()) fail('VALIDATION', 'Choose today or a later payment date')
      const dues = new Map(F.paymentDues(b, entityId, ctx.today()).map((x) => [`${x.j.id}|${x.party.id}`, x]))
      const rows = (lines || []).map((l) => ({ billId: l.billId, partyId: l.partyId, amount: Math.round(Number(l.amount) || 0) })).filter((l) => l.amount)
      if (!rows.length) fail('VALIDATION', 'Choose at least one bill')
      if (new Set(rows.map((l) => `${l.billId}|${l.partyId}`)).size !== rows.length) fail('VALIDATION', 'Each bill can be paid once in a batch')
      for (const l of rows) {
        const due = dues.get(`${l.billId}|${l.partyId}`) || fail('VALIDATION', 'One of these bills is no longer open')
        if (!(l.amount > 0) || l.amount > due.payable) fail('VALIDATION', `Only ${rupees(due.payable)} of ${due.invoiceNo || due.number} can be paid`)
        if (!due.party.bank?.acc) fail('VALIDATION', `Add bank details for ${due.party.name} first`)
        l.invoiceNo = due.invoiceNo || due.number
      }
      const run = { id: uid('run'), entityId, number: serial(d, entityId, 'run', 'PAY', date), bankId: bank.id, date, lines: rows, total: rows.reduce((t, l) => t + l.amount, 0), status: 'submitted', createdBy: u.id, createdAt: now() }
      ;(b.paymentRuns ||= []).unshift(run)
      tellChecker(d, u, entityId, { title: 'Payments to approve', body: `${run.number}: ${rupees(run.total)} by ${u.name}`, link: `/accounting/${entityId}/online-payments?open=${run.id}` })
      return done({ id: run.id, number: run.number }, { target: { type: 'payments', id: run.id, label: run.number }, entityId, summary: `Payment batch ${run.number} submitted: ${rupees(run.total)} for ${rows.length} bill(s)` })
    }),
    // Money leaving the bank always needs two people, even for partners.
    decidePaymentRun: (actorId, entityId, id, approve, note = '') => tx(actorId, 'payments.decide', (d, u) => {
      guard(d, u, entityId)
      const run = mine(d.books.paymentRuns, id, entityId, 'Batch')
      const own = run.createdBy === u.id
      if (approve || !own) requirePerm(u, 'accounting.approve', 'approve payments') // a maker may withdraw their own batch
      if (!(approve ? ['submitted'] : ['submitted', 'approved']).includes(run.status)) fail('INVALID_TRANSITION', approve ? 'This batch is not waiting for approval' : 'This batch is already paid or rejected')
      if (approve && own) fail('MAKER_CHECKER', 'The person who prepared a payment batch cannot approve it')
      if (!approve && !text(note)) fail('VALIDATION', 'Give the reason')
      const from = run.status
      if (approve) for (const p of F.payees(d.books, run)) if (p.party.bank?.changedBy === u.id && diffDays(ctx.today(), new Date(p.party.bank.changedAt).toLocaleDateString('en-CA')) < BANK_HOLD) fail('MAKER_CHECKER', `You changed the bank details of ${p.party.name} less than ${BANK_HOLD} days ago, so someone else must approve this`)
      Object.assign(run, { status: approve ? 'approved' : 'rejected', decidedBy: u.id, decidedAt: now(), note: text(note), accounts: approve ? Object.fromEntries(F.payees(d.books, run).map((p) => [p.party.id, `${p.party.bank.acc}|${p.party.bank.ifsc}`])) : undefined })
      if (!own) ctx.notify(d, run.createdBy, { type: 'voucher', title: `${run.number} ${run.status}`, body: text(note) || `By ${u.name}`, link: `/accounting/${entityId}/online-payments?open=${run.id}` })
      return done(run.status, { target: { type: 'payments', id: run.id, label: run.number }, entityId, summary: `Payment batch ${run.number} ${run.status}${text(note) ? ` (${text(note)})` : ''}`, before: { status: from }, after: { status: run.status } })
    }),
    // Rows for the bank's upload file. It has full account numbers, so every download is recorded.
    paymentFile: (actorId, entityId, id) => tx(actorId, 'payments.file', (d, u) => {
      requirePerm(u, 'accounting.approve', 'download payment files'); guard(d, u, entityId)
      const run = mine(d.books.paymentRuns, id, entityId, 'Batch')
      if (run.status !== 'approved') fail('INVALID_TRANSITION', 'The batch must be approved and not yet paid')
      const rows = F.payees(d.books, run)
      for (const p of rows) if (run.accounts[p.party.id] !== `${p.party.bank?.acc}|${p.party.bank?.ifsc}`) fail('CONFLICT', `The bank details of ${p.party.name} changed after approval. Reject this batch and make a new one`)
      return done(rows.map((p) => [p.party.name, p.party.bank.acc, p.party.bank.ifsc, (p.amount / 100).toFixed(2), run.number]), { target: { type: 'payments', id: run.id, label: run.number }, entityId, summary: `Bank payment file downloaded for ${run.number} (${rows.length} supplier(s), full account numbers)` })
    }),
    // After the bank confirms: one payment voucher for each supplier, entered by the maker and approved by the checker.
    payRun: (actorId, entityId, id, { date, refs = {} }) => tx(actorId, 'payments.paid', (d, u) => {
      requirePerm(u, 'accounting.post', 'record bank payments'); guard(d, u, entityId)
      const b = d.books, run = mine(b.paymentRuns, id, entityId, 'Batch')
      if (run.status !== 'approved') fail('INVALID_TRANSITION', 'The batch must be approved first')
      openDate(d, entityId, date)
      run.status = 'paying' // its own bills are no longer held back while they are paid
      run.vouchers = F.payees(b, run).map((p) => {
        const ref = text(refs[p.party.id])
        if (ref.length < 6) fail('VALIDATION', `Enter the bank reference (UTR) for ${p.party.name}`)
        const input = buildPayment(b, { entityId, date, bankId: run.bankId, payeeId: p.party.id, amount: p.amount, ref, mode: 'online', narration: `Paid to ${p.party.name} (${run.number})`, alloc: p.bills.map((x) => ({ id: x.billId, amt: x.amount })) })
        checkAlloc(d, { ...input, date })
        return enterApproved(d, entityId, input, { maker: run.createdBy, checker: run.decidedBy }).id
      })
      Object.assign(run, { status: 'paid', paidOn: date, paidBy: u.id })
      return done(run.vouchers.length, { target: { type: 'payments', id: run.id, label: run.number }, entityId, summary: `Payment batch ${run.number} paid: ${run.vouchers.length} voucher(s), ${rupees(run.total)}` })
    }),

    // ───────────── progress milestones ─────────────
    saveMilestone: edit('milestone.save', (d, u, entityId, f) => {
      const b = d.books
      const old = f.id ? mine(b.milestones, f.id, entityId, 'Plan') : null
      if (old?.steps.some((s) => s.doneOn || s.journalId)) fail('IMMUTABLE', 'Work on this plan has started, so it cannot be changed')
      const party = partyOf(d, entityId, f.partyId, 'sundry_creditors')
      const ledger = b.accounts.find((a) => a.id === f.ledgerId && a.entityId === entityId && ['fixed_assets', 'purchases', 'direct_expenses', 'indirect_expenses'].includes(a.group) && !a.tags?.includes('stock_issue')) || fail('VALIDATION', 'Choose the asset or expense ledger')
      const value = Math.round(Number(f.value) || 0), taxRate = Number(f.taxRate) || 0
      if (!text(f.title)) fail('VALIDATION', 'Enter what the contract is for')
      if (!(value > 0)) fail('VALIDATION', 'Enter the contract value')
      if (taxRate < 0 || taxRate > 100) fail('VALIDATION', 'Check the GST rate')
      const steps = (f.steps || []).filter((s) => text(s.name) || Number(s.pct)).map((s, i) => ({ id: s.id || `S${i + 1}`, name: text(s.name), pct: Number(s.pct) || 0, dueOn: s.dueOn || '' }))
      if (!steps.length || steps.some((s) => !s.name || !(s.pct > 0))) fail('VALIDATION', 'Each milestone needs a name and a percentage')
      if (Math.abs(steps.reduce((t, s) => t + s.pct, 0) - 100) > 1e-6) fail('VALIDATION', 'The milestones must add up to 100%')
      // the last milestone takes the remaining paise, so the bills add up to the contract
      let left = value
      steps.forEach((s, i) => { s.amount = i === steps.length - 1 ? left : Math.round((value * s.pct) / 100); left -= s.amount })
      const row = old || { id: uid('ms'), entityId, number: serial(d, entityId, 'milestone', 'PM', ctx.today()), createdBy: u.id, createdAt: now() }
      Object.assign(row, { title: text(f.title), partyId: party.id, ledgerId: ledger.id, value, taxRate, steps })
      if (!old) (b.milestones ||= []).unshift(row)
      return done(row.id, { target: { type: 'milestone', id: row.id, label: row.number }, entityId, summary: `Milestone plan ${row.number} ${old ? 'updated' : 'added'}: ${row.title} with ${party.name}, ${rupees(value)}` })
    }),
    milestoneDone: edit('milestone.done', (d, u, entityId, id, stepId, { on, note }) => {
      const m = mine(d.books.milestones, id, entityId, 'Plan'), s = m.steps.find((x) => x.id === stepId) || fail('NOT_FOUND', 'Milestone not found')
      if (s.doneOn) fail('INVALID_TRANSITION', 'This milestone is already marked as done')
      if (!on || on > ctx.today()) fail('VALIDATION', 'Enter the date the work was finished')
      if (!text(note)) fail('VALIDATION', 'Write what was completed')
      Object.assign(s, { doneOn: on, doneBy: u.id, note: text(note) })
      tellChecker(d, u, entityId, { title: 'Milestone to certify', body: `${m.title}: ${s.name}`, link: `/accounting/${entityId}/milestones?open=${m.id}` })
      return done(true, { entityId, summary: `${m.number}: “${s.name}” marked as done (${text(note)})` })
    }),
    certifyMilestone: (actorId, entityId, id, stepId, ok, note = '') => tx(actorId, 'milestone.certify', (d, u) => {
      requirePerm(u, 'accounting.approve', 'certify milestones'); guard(d, u, entityId)
      const m = mine(d.books.milestones, id, entityId, 'Plan'), s = m.steps.find((x) => x.id === stepId) || fail('NOT_FOUND', 'Milestone not found')
      if (!s.doneOn || s.certifiedBy) fail('INVALID_TRANSITION', 'This milestone is not waiting to be certified')
      if (s.doneBy === u.id && !(ok && can(u, 'accounting.post_direct'))) fail('MAKER_CHECKER', 'Someone else must certify work you marked as done')
      if (!ok) {
        if (!text(note)) fail('VALIDATION', 'Say what is not finished')
        ctx.notify(d, s.doneBy, { type: 'voucher', title: 'Milestone not certified', body: `${m.title}: ${s.name}. ${text(note)}`, link: `/accounting/${entityId}/milestones?open=${m.id}` })
        for (const k of ['doneOn', 'doneBy', 'note']) delete s[k]
        return done(false, { entityId, summary: `${m.number}: “${s.name}” not certified (${text(note)})` })
      }
      Object.assign(s, { certifiedBy: u.id, certifiedAt: now(), selfApproved: s.doneBy === u.id })
      return done(true, { entityId, summary: `${m.number}: “${s.name}” certified, bill due for ${rupees(s.amount)}` })
    }),
    // A certified milestone becomes an ordinary purchase bill, so it appears with all the other bills.
    billMilestone: edit('milestone.bill', (d, u, entityId, id, stepId, { invoiceNo, date, refDate }, { action = 'submit' } = {}) => {
      const b = d.books, m = mine(b.milestones, id, entityId, 'Plan'), s = m.steps.find((x) => x.id === stepId) || fail('NOT_FOUND', 'Milestone not found')
      if (F.milestoneStage(b, s).key !== 'certified') fail('INVALID_TRANSITION', 'Certify this milestone before billing it. Each milestone is billed once')
      const form = { partyId: m.partyId, date, refDate: refDate || date, invoiceNo, gstType: m.taxRate ? 'regular' : 'exempt', itc: true, inclusive: false, roundOff: false, remarks: `${m.number} ${m.title}: ${s.name}`, lines: [{ itemId: '', accountId: m.ledgerId, desc: `${m.title}: ${s.name}`, qty: 1, rate: s.amount, taxRate: m.taxRate }] }
      const { errors } = E.billProblems(b, entityId, 'bill', form)
      if (errors.length) fail('VALIDATION', errors[0], errors)
      const { type, form: f } = E.billInput(b, entityId, 'bill', form)
      const j = enterVoucher(d, u, entityId, buildVoucher(b, type, { ...f, entityId }), { action, confirmDuplicate: true })
      s.journalId = j.id
      return entered(j, action, `${m.number}: bill for “${s.name}”`)
    }),
  }
}
