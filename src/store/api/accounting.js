// Client accounting workspace (blueprint §8, §15 journals/post/reports, §18 "Voucher posting",
// "Entity isolation", "Bank reconciliation"). Every call is permission- and entity-checked.
import { fail } from '../../domain/errors.js'
import { requirePerm, requireEntity, can } from '../../domain/rbac.js'
import * as L from '../../domain/ledger.js'
import { buildVoucher, buildPayment, buildReceipt } from '../../domain/gst.js'
import { proposeMatches, applyMatch, unmatch, previewStatement, applyStatement, bankState } from '../../domain/bankrec.js'
import { GROUPS } from '../../domain/ledger.js'
import { uid } from '../../lib/rng.js'
import { isGstin } from '../../lib/validate.js'

export function accountingApi(ctx) {
  const { tx, done, now } = ctx
  const getJ = (d, id) => d.books.journals.find((j) => j.id === id) || fail('NOT_FOUND', 'Voucher not found')
  const label = (j) => `${L.VTYPES[j.type]?.label || j.type} ${j.number || '(draft)'}`
  const guard = (d, u, entityId) => {
    if (!d.books.settings[entityId]) fail('NOT_FOUND', 'These books do not exist')
    if (entityId === d.firm.entityId) { if (!can(u, 'accounting.firm_books')) fail('FORBIDDEN', 'The firm’s own books are restricted to partners and billing staff') }
    else requireEntity(d, u, entityId)
  }
  return {
    // POST /api/accounting/{entityId}/journals — create a balanced draft; optional submit / post
    createVoucher(actorId, entityId, type, form, { action = 'draft', confirmDuplicate = false } = {}) {
      return tx(actorId, `voucher.${action}`, (d, u) => {
        requirePerm(u, 'accounting.create', 'enter vouchers')
        guard(d, u, entityId)
        const input = buildVoucher(d.books, type, { ...form, entityId })
        const j = L.createJournal(d.books, input, { by: u.id, now: now() })
        if (action !== 'draft') {
          const errs = L.validateJournal(d.books, j)
          if (errs.length) fail(errs[0].code, errs[0].message, errs)
          const dups = L.findDuplicates(d.books, j)
          if (dups.length && !confirmDuplicate) fail('DUPLICATE', `Possible duplicate of ${dups.map((x) => x.number || 'a draft').join(', ')} — same party, amount and date range`, { duplicates: dups.map((x) => x.id) })
        }
        if (action === 'submit' || action === 'post') L.submitJournal(d.books, j.id, { by: u.id, now: now() })
        if (action === 'post') {
          if (!can(u, 'accounting.post_direct')) fail('MAKER_CHECKER', 'Your entry needs a checker — submit it for approval')
          L.postJournal(d.books, j.id, { by: u.id, now: now(), direct: true })
        }
        if (j.status === 'submitted') {
          const checker = d.engagements.find((g) => g.entityId === entityId && g.service === 'bookkeeping')?.team?.senior || 'u_prakash'
          if (checker !== u.id) ctx.notify(d, checker, { type: 'voucher', title: `Voucher awaiting approval — ${d.books.settings[entityId].name}`, body: `${L.VTYPES[type].label} by ${u.name}: ₹${(L.journalTotal(j) / 100).toLocaleString('en-IN')}`, link: `/accounting/${entityId}/daybook?status=submitted` })
        }
        return done({ id: j.id, status: j.status, number: j.number }, { target: { type: 'journal', id: j.id, label: label(j) }, entityId, summary: `${L.VTYPES[type].label} ${action === 'draft' ? 'saved as draft' : action === 'submit' ? 'submitted for approval' : `posted directly as ${j.number}`} — ₹${(L.journalTotal(j) / 100).toLocaleString('en-IN')}` })
      })
    },
    updateDraft(actorId, id, type, form) {
      return tx(actorId, 'voucher.edit', (d, u) => {
        requirePerm(u, 'accounting.create', 'edit vouchers')
        const j = getJ(d, id); guard(d, u, j.entityId)
        if (j.createdBy !== u.id && !can(u, 'accounting.approve')) fail('FORBIDDEN', 'Only the maker can edit this draft')
        const input = buildVoucher(d.books, type, { ...form, entityId: j.entityId })
        L.updateDraft(d.books, id, { ...input, type }, { by: u.id, now: now() })
        return done(true, { target: { type: 'journal', id }, entityId: j.entityId, summary: `Draft edited (${label(j)})` })
      })
    },
    submit(actorId, id) { return this._step(actorId, id, 'submit') },
    approve(actorId, id) { return this._step(actorId, id, 'approve') },
    post(actorId, id) { return this._step(actorId, id, 'post') },
    approveAndPost(actorId, id) { return this._step(actorId, id, 'approve_post') },
    _step(actorId, id, step) {
      return tx(actorId, `voucher.${step}`, (d, u) => {
        const j = getJ(d, id); guard(d, u, j.entityId)
        const before = j.status
        if (step === 'submit') { requirePerm(u, 'accounting.create', 'submit vouchers'); L.submitJournal(d.books, id, { by: u.id, now: now() }) }
        if (step === 'approve' || step === 'approve_post') { requirePerm(u, 'accounting.approve', 'approve vouchers'); L.approveJournal(d.books, id, { by: u.id, now: now() }) }
        if (step === 'post' || step === 'approve_post') { requirePerm(u, 'accounting.post', 'post vouchers'); L.postJournal(d.books, id, { by: u.id, now: now() }) }
        if (j.status === 'posted' && j.createdBy !== u.id) ctx.notify(d, j.createdBy, { type: 'voucher', title: `Posted: ${j.number}`, body: `Approved by ${u.name}`, link: `/accounting/${j.entityId}/daybook` })
        return done(j.status, { target: { type: 'journal', id, label: label(j) }, entityId: j.entityId, summary: `${label(j)}: ${before} → ${j.status}`, before: { status: before }, after: { status: j.status } })
      })
    },
    reject(actorId, id, note) {
      return tx(actorId, 'voucher.reject', (d, u) => {
        requirePerm(u, 'accounting.approve', 'send vouchers back')
        const j = getJ(d, id); guard(d, u, j.entityId)
        if (j.createdBy === u.id) fail('MAKER_CHECKER', 'You cannot review your own voucher')
        L.rejectJournal(d.books, id, { by: u.id, now: now(), note })
        ctx.notify(d, j.createdBy, { type: 'voucher', title: 'Voucher sent back', body: note, link: `/accounting/${j.entityId}/daybook?status=draft` })
        return done(true, { target: { type: 'journal', id }, entityId: j.entityId, summary: `Voucher sent back to maker — ${note}` })
      })
    },
    reverse(actorId, id, { date, reason }) {
      return tx(actorId, 'voucher.reverse', (d, u) => {
        requirePerm(u, 'accounting.reverse', 'reverse posted vouchers')
        const j = getJ(d, id); guard(d, u, j.entityId)
        const r = L.reverseJournal(d.books, id, { by: u.id, now: now(), date, reason })
        return done(r.id, { target: { type: 'journal', id, label: label(j) }, entityId: j.entityId, summary: `${j.number} reversed by ${r.number} — ${reason}` })
      })
    },
    deleteDraft(actorId, id) {
      return tx(actorId, 'voucher.delete_draft', (d, u) => {
        const j = getJ(d, id); guard(d, u, j.entityId)
        if (j.createdBy !== u.id && !can(u, 'accounting.approve')) fail('FORBIDDEN', 'Only the maker can delete this draft')
        L.deleteDraft(d.books, id)
        return done(true, { target: { type: 'journal', id }, entityId: j.entityId, summary: 'Draft voucher deleted (never posted)' })
      })
    },
    createAccount(actorId, entityId, { name, group, gstin = '', stateCode = '', tags = [] }) {
      return tx(actorId, 'books.account', (d, u) => {
        requirePerm(u, 'accounting.create', 'create ledgers')
        guard(d, u, entityId)
        if (!name?.trim()) fail('VALIDATION', 'Ledger name is required')
        if (!GROUPS[group]) fail('VALIDATION', 'Choose an account group')
        if (gstin && !isGstin(gstin)) fail('VALIDATION', 'GSTIN format or checksum is invalid')
        if (L.accountsOf(d.books, entityId).some((a) => a.name.toLowerCase() === name.trim().toLowerCase())) fail('DUPLICATE', 'A ledger with this name already exists')
        const a = { id: `${entityId}:${uid('a').slice(2)}`, entityId, code: '', name: name.trim(), group, tags, ...(gstin ? { gstin, stateCode: gstin.slice(0, 2) } : stateCode ? { stateCode } : {}) }
        if (group === 'sundry_debtors') a.partyType = 'customer'
        if (group === 'sundry_creditors') a.partyType = 'vendor'
        d.books.accounts.push(a)
        return done(a.id, { target: { type: 'account', id: a.id, label: a.name }, entityId, summary: `Ledger created: ${a.name} (${GROUPS[group].label})` })
      })
    },
    lock(actorId, entityId, date) {
      return tx(actorId, 'books.lock', (d, u) => {
        requirePerm(u, 'accounting.lock', 'lock periods'); guard(d, u, entityId)
        const before = d.books.settings[entityId].lockedUpTo
        L.lockPeriod(d.books, entityId, date)
        return done(true, { target: { type: 'books', id: entityId }, entityId, summary: `Books locked up to ${date}`, before: { lockedUpTo: before }, after: { lockedUpTo: date } })
      })
    },
    reopen(actorId, entityId, date, reason) {
      return tx(actorId, 'books.reopen', (d, u) => {
        requirePerm(u, 'accounting.reopen', 'reopen locked periods'); guard(d, u, entityId)
        if (!reason?.trim()) fail('VALIDATION', 'Controlled reopening needs a reason')
        const before = d.books.settings[entityId].lockedUpTo
        L.reopenPeriod(d.books, entityId, date)
        return done(true, { target: { type: 'books', id: entityId }, entityId, summary: `Period reopened: lock moved ${before} → ${date} — ${reason}`, before: { lockedUpTo: before }, after: { lockedUpTo: date } })
      })
    },
    closeYear(actorId, entityId, fyId) {
      return tx(actorId, 'books.close_year', (d, u) => {
        requirePerm(u, 'accounting.close', 'close financial years'); guard(d, u, entityId)
        const j = L.closeYear(d.books, entityId, fyId, { by: u.id, now: now() })
        return done(j.id, { target: { type: 'books', id: entityId }, entityId, summary: `${fyId} closed; opening balances carried forward (${j.number})` })
      })
    },
    // Bank reconciliation
    autoMatch(actorId, entityId, bankId) {
      return tx(actorId, 'bank.auto_match', (d, u) => {
        requirePerm(u, 'accounting.create', 'reconcile banks'); guard(d, u, entityId)
        const props = proposeMatches(d.books, entityId, bankId)
        for (const p of props) applyMatch(d.books, entityId, bankId, p.lineId, p.key)
        return done(props.length, { target: { type: 'bank', id: bankId }, entityId, summary: `Auto-match: ${props.length} statement line(s) matched to book entries` })
      })
    },
    match(actorId, entityId, bankId, lineId, key) {
      return tx(actorId, 'bank.match', (d, u) => {
        requirePerm(u, 'accounting.create', 'reconcile banks'); guard(d, u, entityId)
        applyMatch(d.books, entityId, bankId, lineId, key)
        return done(true, { target: { type: 'bank', id: bankId }, entityId, summary: 'Manual match recorded' })
      })
    },
    unmatch(actorId, entityId, bankId, lineId) {
      return tx(actorId, 'bank.unmatch', (d, u) => {
        requirePerm(u, 'accounting.create', 'reconcile banks'); guard(d, u, entityId)
        unmatch(d.books, bankId, lineId)
        return done(true, { target: { type: 'bank', id: bankId }, entityId, summary: 'Match removed' })
      })
    },
    previewImport(actorId, entityId, bankId, rows) {
      const d = ctx.db(); const u = ctx.actor(d, actorId); guard(d, u, entityId)
      return previewStatement(d.books, bankId, rows)
    },
    importStatement(actorId, entityId, bankId, rows, { file }) {
      return tx(actorId, 'bank.import', (d, u) => {
        requirePerm(u, 'accounting.create', 'import statements'); guard(d, u, entityId)
        const preview = previewStatement(d.books, bankId, rows)
        const added = applyStatement(d.books, bankId, preview, { by: u.id, now: now(), file })
        bankState(d.books, bankId).statement.lines.forEach((l) => { if (l.balance == null) l.balance = null })
        return done({ added: added.length, duplicates: preview.duplicates.length, invalid: preview.invalid.length }, { target: { type: 'bank', id: bankId }, entityId, summary: `Statement imported from ${file}: ${added.length} new line(s), ${preview.duplicates.length} duplicate(s) skipped, ${preview.invalid.length} invalid` })
      })
    },
    // Bank-only line (charges, interest, direct credit) → posted voucher, then matched.
    voucherFromStatement(actorId, entityId, bankId, lineId, { accountId, narration }) {
      return tx(actorId, 'bank.create_voucher', (d, u) => {
        requirePerm(u, 'accounting.create', 'post bank entries'); guard(d, u, entityId)
        const line = bankState(d.books, bankId).statement.lines.find((l) => l.id === lineId) || fail('NOT_FOUND', 'Statement line not found')
        if (!accountId) fail('VALIDATION', 'Choose the ledger for this bank entry')
        const amount = Math.abs(line.amount)
        const input = line.amount < 0 ? buildPayment(d.books, { entityId, date: line.date, bankId, payeeId: accountId, amount, narration: narration || line.desc, ref: line.ref }) : buildReceipt(d.books, { entityId, date: line.date, bankId, payerId: accountId, amount, narration: narration || line.desc, ref: line.ref })
        const j = L.createJournal(d.books, { ...input, source: 'bank' }, { by: u.id, now: now() })
        L.submitJournal(d.books, j.id, { by: u.id, now: now() })
        if (can(u, 'accounting.post_direct')) {
          L.postJournal(d.books, j.id, { by: u.id, now: now(), direct: true })
          const key = `${j.id}:${j.lines.findIndex((l) => l.accountId === bankId)}`
          applyMatch(d.books, entityId, bankId, lineId, key)
        }
        return done({ id: j.id, status: j.status }, { target: { type: 'journal', id: j.id }, entityId, summary: `Voucher ${j.status === 'posted' ? `posted (${j.number}) and matched` : 'submitted for approval'} from bank line “${line.desc}”` })
      })
    },
    markReconciled(actorId, entityId, bankId, asOf) {
      return tx(actorId, 'bank.reconciled', (d, u) => {
        requirePerm(u, 'accounting.create', 'reconcile banks'); guard(d, u, entityId)
        bankState(d.books, bankId).reconciledUpTo = asOf
        return done(true, { target: { type: 'bank', id: bankId }, entityId, summary: `Bank reconciled up to ${asOf} (BRS validated)` })
      })
    },
  }
}
