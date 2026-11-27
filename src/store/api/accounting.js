// Client accounting workspace (blueprint §8, §15 journals/post/reports, §18 "Voucher posting",
// "Entity isolation", "Bank reconciliation"). Every call is permission- and entity-checked.
import { fail } from '../../domain/errors.js'
import { requirePerm, requireEntity, can } from '../../domain/rbac.js'
import * as L from '../../domain/ledger.js'
import { buildVoucher, buildPayment, buildReceipt } from '../../domain/gst.js'
import { proposeMatches, applyMatch, unmatch, previewStatement, applyStatement, bankState } from '../../domain/bankrec.js'
import { GROUPS } from '../../domain/ledger.js'
import { uid } from '../../lib/rng.js'
import * as T from '../../domain/trade.js'
import * as FA from '../../domain/fixedassets.js'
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
        if (form.costCentre) { if (!(d.books.costCentres || []).some((c) => c.id === form.costCentre && c.entityId === entityId)) fail('VALIDATION', 'Unknown cost centre'); j.costCentre = form.costCentre }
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
    // Customer / vendor master with credit terms (party ledgers under Sundry debtors / creditors)
    createParty(actorId, entityId, { name, kind = 'customer', gstin = '', stateCode = '', pan = '', creditDays = 30, email = '', phone = '' }) {
      return tx(actorId, 'books.party', (d, u) => {
        requirePerm(u, 'accounting.create', 'create customers and vendors')
        guard(d, u, entityId)
        if (!name?.trim()) fail('VALIDATION', 'Name is required')
        if (gstin && !isGstin(gstin)) fail('VALIDATION', 'GSTIN format or checksum is invalid')
        if (L.accountsOf(d.books, entityId).some((a) => a.name.toLowerCase() === name.trim().toLowerCase())) fail('DUPLICATE', 'A ledger with this name already exists')
        if (gstin && L.accountsOf(d.books, entityId).some((a) => a.gstin === gstin)) fail('DUPLICATE', 'A party with this GSTIN already exists')
        const st = d.books.settings[entityId]
        const a = { id: `${entityId}:${uid('a').slice(2)}`, entityId, code: '', name: name.trim(), group: kind === 'customer' ? 'sundry_debtors' : 'sundry_creditors', tags: [], partyType: kind, gstin: gstin || '', stateCode: gstin ? gstin.slice(0, 2) : stateCode || st.stateCode, pan: pan || (gstin ? gstin.slice(2, 12) : ''), creditDays: Math.max(0, Number(creditDays) || 0), email, phone }
        d.books.accounts.push(a)
        return done(a.id, { target: { type: 'account', id: a.id, label: a.name }, entityId, summary: `${kind === 'customer' ? 'Customer' : 'Vendor'} created: ${a.name}${gstin ? ` (${gstin.slice(0, 2)}•••${gstin.slice(-3)})` : ''}, ${a.creditDays}-day terms` })
      })
    },
    setCreditDays(actorId, accountId, creditDays) {
      return tx(actorId, 'books.party_terms', (d, u) => {
        requirePerm(u, 'accounting.create', 'edit credit terms')
        const a = d.books.accounts.find((x) => x.id === accountId) || fail('NOT_FOUND', 'Party not found')
        guard(d, u, a.entityId)
        const before = a.creditDays ?? 30; a.creditDays = Math.max(0, Number(creditDays) || 0)
        return done(true, { target: { type: 'account', id: a.id, label: a.name }, entityId: a.entityId, summary: `Credit terms for ${a.name}: ${before} → ${a.creditDays} days`, before: { creditDays: before }, after: { creditDays: a.creditDays } })
      })
    },
    // Estimates, purchase orders and recurring-invoice templates live outside the ledger until converted.
    saveDoc(actorId, entityId, input) {
      return tx(actorId, input.id ? 'books.doc_edit' : 'books.doc_create', (d, u) => {
        requirePerm(u, 'accounting.create', 'prepare estimates and orders')
        guard(d, u, entityId)
        if (!T.DOC_KINDS[input.kind]) fail('VALIDATION', 'Unknown document type')
        const isJv = input.kind === 'recurring_jv'
        const party = isJv ? { id: null, name: input.notes || 'Recurring journal' } : d.books.accounts.find((a) => a.id === input.partyId && a.entityId === entityId) || fail('VALIDATION', 'Choose the customer / vendor')
        const lines = isJv ? [] : (input.lines || []).filter((l) => T.lineTaxable(l) > 0).map((l) => ({ itemId: l.itemId || '', desc: (l.desc || '').trim(), qty: Number(l.qty), rate: Math.round(Number(l.rate)), taxRate: Number(l.taxRate) || 0 }))
        const jvLines = isJv ? (input.jvLines || []).filter((l) => l.accountId && (l.dr || l.cr)).map((l) => ({ accountId: l.accountId, dr: Math.round(Number(l.dr) || 0), cr: Math.round(Number(l.cr) || 0) })) : []
        if (isJv) {
          if (jvLines.length < 2) fail('VALIDATION', 'A journal needs at least two lines')
          if (jvLines.some((l) => !d.books.accounts.some((a) => a.id === l.accountId && a.entityId === entityId))) fail('CROSS_ENTITY', 'All ledgers must belong to these books')
          const s = jvLines.reduce((t, l) => ({ dr: t.dr + l.dr, cr: t.cr + l.cr }), { dr: 0, cr: 0 })
          if (s.dr !== s.cr) fail('UNBALANCED', `Debits ₹${(s.dr / 100).toLocaleString('en-IN')} ≠ credits ₹${(s.cr / 100).toLocaleString('en-IN')}`)
        } else if (!lines.length) fail('VALIDATION', 'Add at least one line with quantity and rate')
        if (T.isRecurringKind(input.kind) && !T.FREQ[input.frequency]) fail('VALIDATION', 'Choose how often to run it')
        d.books.docs ||= []
        let doc = input.id ? d.books.docs.find((x) => x.id === input.id) : null
        if (doc && !['draft', 'sent', 'active', 'paused'].includes(doc.status)) fail('IMMUTABLE', `A ${doc.status} document cannot be edited`)
        const base = { partyId: party.id, date: input.date, validTill: input.validTill || '', notes: input.notes || '', lines, ...(isJv ? { jvLines, taxable: 0, tax: 0, total: jvLines.reduce((t, l) => t + l.dr, 0) } : T.docTotals(lines)) }
        if (T.isRecurringKind(input.kind)) Object.assign(base, { frequency: input.frequency, nextDate: input.nextDate || input.date, endDate: input.endDate || '' })
        if (doc) Object.assign(doc, base, { updatedAt: now(), updatedBy: u.id })
        else { doc = { id: uid('doc'), entityId, kind: input.kind, number: T.nextDocNumber(d.books, entityId, input.kind, input.date), status: T.isRecurringKind(input.kind) ? 'active' : 'draft', createdBy: u.id, createdAt: now(), runs: [], ...base }; d.books.docs.unshift(doc) }
        return done(doc.id, { target: { type: 'doc', id: doc.id, label: doc.number }, entityId, summary: `${T.DOC_KINDS[doc.kind].label} ${doc.number} ${input.id ? 'updated' : 'created'} for ${party.name} — ₹${(doc.total / 100).toLocaleString('en-IN')}` })
      })
    },
    setDocStatus(actorId, docId, status) {
      return tx(actorId, 'books.doc_status', (d, u) => {
        requirePerm(u, 'accounting.create', 'update documents')
        const doc = (d.books.docs || []).find((x) => x.id === docId) || fail('NOT_FOUND', 'Document not found')
        guard(d, u, doc.entityId)
        const allowed = T.isRecurringKind(doc.kind) ? { active: ['paused', 'closed'], paused: ['active', 'closed'] } : { draft: ['sent', 'declined'], sent: ['accepted', 'declined', 'expired'], accepted: ['declined'] }
        if (!allowed[doc.status]?.includes(status)) fail('INVALID_TRANSITION', `Cannot move a ${doc.status} document to ${status}`)
        const from = doc.status; doc.status = status; doc.updatedAt = now()
        return done(status, { target: { type: 'doc', id: doc.id, label: doc.number }, entityId: doc.entityId, summary: `${T.DOC_KINDS[doc.kind].label} ${doc.number}: ${from} → ${status}`, before: { status: from }, after: { status } })
      })
    },
    // Estimate → sales invoice draft / PO → purchase bill draft. The draft still goes through maker-checker.
    convertDoc(actorId, docId, { date, invoiceNo } = {}) {
      return tx(actorId, 'books.doc_convert', (d, u) => {
        requirePerm(u, 'accounting.create', 'convert documents')
        const doc = (d.books.docs || []).find((x) => x.id === docId) || fail('NOT_FOUND', 'Document not found')
        guard(d, u, doc.entityId)
        if (T.isRecurringKind(doc.kind)) fail('VALIDATION', 'Recurring templates generate entries on their schedule')
        if (!['sent', 'accepted', 'draft'].includes(doc.status)) fail('INVALID_TRANSITION', `A ${doc.status} document cannot be converted`)
        const type = T.DOC_KINDS[doc.kind].posts
        if (doc.kind === 'po' && !invoiceNo) fail('VALIDATION', 'Enter the vendor’s bill number')
        const form = T.docToVoucherForm(d.books, doc, { date: date || doc.date, invoiceNo })
        const j = L.createJournal(d.books, buildVoucher(d.books, type, { ...form, entityId: doc.entityId }), { by: u.id, now: now() })
        j.meta = { ...j.meta, fromDoc: doc.id }
        doc.status = 'converted'; doc.convertedJournalId = j.id; doc.convertedAt = now()
        return done({ journalId: j.id }, { target: { type: 'doc', id: doc.id, label: doc.number }, entityId: doc.entityId, summary: `${T.DOC_KINDS[doc.kind].label} ${doc.number} converted to a draft ${L.VTYPES[type].label.toLowerCase()} voucher` })
      })
    },
    // Scheduled job: create draft invoices for recurring templates that are due (idempotent per run date).
    runRecurring(actorId, entityId) {
      return tx(actorId, 'books.recurring_run', (d, u) => {
        requirePerm(u, 'accounting.create', 'run recurring invoices')
        guard(d, u, entityId)
        const today = ctx.today(); let created = 0
        for (const tpl of (d.books.docs || []).filter((x) => x.entityId === entityId && T.isRecurringKind(x.kind))) {
          for (const runDate of T.dueRuns(tpl, today)) {
            if (tpl.runs.some((r) => r.date === runDate)) continue
            const form = T.docToVoucherForm(d.books, tpl, { date: runDate, invoiceNo: `${tpl.number}-${runDate.slice(0, 7)}` })
            const j = L.createJournal(d.books, buildVoucher(d.books, T.DOC_KINDS[tpl.kind].posts, { ...form, entityId }), { by: u.id, now: now() })
            j.meta = { ...j.meta, fromDoc: tpl.id }
            tpl.runs.push({ date: runDate, journalId: j.id, at: now() }); created++
            tpl.nextDate = T.advance(runDate, tpl.frequency)
          }
          if (tpl.endDate && tpl.nextDate > tpl.endDate && tpl.status === 'active') tpl.status = 'closed'
        }
        return done(created, { entityId, summary: `Recurring entries: ${created} draft voucher(s) created for review` })
      })
    },
    createItem(actorId, entityId, { name, unit = 'Nos', hsn = '', rate = 18, price = 0, cost = 0 }) {
      return tx(actorId, 'books.item', (d, u) => {
        requirePerm(u, 'accounting.create', 'create items')
        guard(d, u, entityId)
        const st = d.books.settings[entityId]
        if (!st.inventory) fail('VALIDATION', 'Inventory is not enabled for these books')
        if (!name?.trim()) fail('VALIDATION', 'Item name is required')
        if (hsn && !/^\d{4,8}$/.test(hsn)) fail('VALIDATION', 'HSN/SAC must be 4–8 digits')
        if (d.books.items.some((i) => i.entityId === entityId && i.name.toLowerCase() === name.trim().toLowerCase())) fail('DUPLICATE', 'An item with this name already exists')
        const it = { id: `${entityId}:${uid('it').slice(2)}`, code: '', entityId, name: name.trim(), unit, hsn, rate: Number(rate), cost: Math.round(cost), price: Math.round(price), opening: { date: st.fys[0].start, qty: 0, value: 0 } }
        d.books.items.push(it)
        return done(it.id, { target: { type: 'item', id: it.id, label: it.name }, entityId, summary: `Item created: ${it.name} (HSN ${hsn || '—'}, GST ${rate}%)` })
      })
    },
    // Physical verification difference — quantity-only, valued at weighted average in closing stock.
    stockAdjust(actorId, entityId, { itemId, date, qty, reason }) {
      return tx(actorId, 'books.stock_adjust', (d, u) => {
        requirePerm(u, 'accounting.create', 'adjust stock')
        guard(d, u, entityId)
        const st = d.books.settings[entityId]
        const it = d.books.items.find((i) => i.id === itemId && i.entityId === entityId) || fail('NOT_FOUND', 'Item not found')
        const q = Number(qty)
        if (!q || !Number.isFinite(q)) fail('VALIDATION', 'Enter the quantity difference (+ excess, − shortage)')
        if (!reason?.trim()) fail('VALIDATION', 'Give the reason (e.g. physical count, damage, sample)')
        const fy = L.fyFor(d.books, entityId, date) || fail('VALIDATION', 'Date is outside the books’ financial years')
        if (fy.status === 'closed' || (st.lockedUpTo && date <= st.lockedUpTo)) fail('LOCKED_PERIOD', 'That period is locked')
        const onHand = L.stockOnHand(d.books, entityId, itemId, date)
        if (q < 0 && onHand + q < 0) fail('VALIDATION', `Only ${onHand} ${it.unit} on hand on that date`)
        d.books.stockAdj ||= []
        d.books.docCounters ||= {}
        const k = `${entityId}|adj`; d.books.docCounters[k] = (d.books.docCounters[k] || 0) + 1
        const a = { id: uid('adj'), number: `ADJ/${String(d.books.docCounters[k]).padStart(3, '0')}`, entityId, itemId, date, qty: q, reason: reason.trim(), by: u.id, at: now() }
        d.books.stockAdj.push(a)
        return done(a.id, { target: { type: 'item', id: it.id, label: it.name }, entityId, summary: `Stock adjustment ${a.number}: ${it.name} ${q > 0 ? '+' : ''}${q} ${it.unit} — ${a.reason}`, before: { qty: onHand }, after: { qty: onHand + q } })
      })
    },
    // ── Fixed assets: register items, rates, depreciation shortfall as a draft journal ──
    setAssetRates(actorId, accountId, { depRate, itRate }) {
      return tx(actorId, 'books.asset_rates', (d, u) => {
        requirePerm(u, 'accounting.approve', 'change depreciation rates')
        const a = d.books.accounts.find((x) => x.id === accountId && x.group === 'fixed_assets') || fail('NOT_FOUND', 'Fixed-asset ledger not found')
        guard(d, u, a.entityId)
        const r = Number(depRate), t = Number(itRate)
        if (!(r >= 0 && r <= 100) || !(t >= 0 && t <= 100)) fail('VALIDATION', 'Rates must be between 0 and 100%')
        const before = { depRate: a.depRate, itRate: a.itRate }; a.depRate = r; a.itRate = t
        return done(true, { target: { type: 'account', id: a.id, label: a.name }, entityId: a.entityId, summary: `Depreciation rates for ${a.name}: book ${r}% WDV, income-tax block ${t}%`, before, after: { depRate: r, itRate: t } })
      })
    },
    addAsset(actorId, entityId, { accountId, name, tag = '', location = '', putToUse, cost }) {
      return tx(actorId, 'books.asset_add', (d, u) => {
        requirePerm(u, 'accounting.create', 'maintain the asset register')
        guard(d, u, entityId)
        const a = d.books.accounts.find((x) => x.id === accountId && x.entityId === entityId && x.group === 'fixed_assets') || fail('VALIDATION', 'Choose the fixed-asset ledger')
        if (!name?.trim()) fail('VALIDATION', 'Describe the asset')
        if (!(Number(cost) > 0)) fail('VALIDATION', 'Enter the cost')
        d.books.assets ||= []
        if (tag && d.books.assets.some((x) => x.entityId === entityId && x.tag === tag)) fail('DUPLICATE', 'Asset tag already used')
        const it = { id: uid('fa'), entityId, accountId, name: name.trim(), tag: tag || `FA-${String(d.books.assets.filter((x) => x.entityId === entityId).length + 1).padStart(3, '0')}`, location, putToUse: putToUse || ctx.today(), cost: Math.round(Number(cost)), verifiedOn: null, addedBy: u.id, addedAt: now() }
        d.books.assets.push(it)
        return done(it.id, { target: { type: 'asset', id: it.id, label: it.name }, entityId, summary: `Asset added to register: ${it.tag} ${it.name} (${a.name})` })
      })
    },
    verifyAsset(actorId, assetId, { note = '' } = {}) {
      return tx(actorId, 'books.asset_verify', (d, u) => {
        requirePerm(u, 'accounting.create', 'record physical verification')
        const it = (d.books.assets || []).find((x) => x.id === assetId) || fail('NOT_FOUND', 'Asset not found')
        guard(d, u, it.entityId)
        it.verifiedOn = ctx.today(); it.verifiedBy = u.id; it.verifyNote = note
        return done(true, { target: { type: 'asset', id: it.id, label: it.name }, entityId: it.entityId, summary: `Physically verified ${it.tag} ${it.name}${note ? ` — ${note}` : ''}` })
      })
    },
    runDepreciation(actorId, entityId, asOf) {
      return tx(actorId, 'books.depreciation', (d, u) => {
        requirePerm(u, 'accounting.create', 'run depreciation')
        guard(d, u, entityId)
        const fy = L.fyFor(d.books, entityId, asOf) || fail('VALIDATION', 'Date is outside the books’ financial years')
        if (d.books.journals.some((j) => j.entityId === entityId && j.meta?.depreciationRun && j.status !== 'posted')) fail('CONFLICT', 'A depreciation draft is already waiting for review — post or delete it first')
        const { lines, total } = FA.depreciationLines(d.books, entityId, fy, asOf)
        if (!lines.length) fail('VALIDATION', 'Depreciation is already booked up to this date')
        const j = L.createJournal(d.books, { entityId, type: 'journal', date: asOf, ref: `DEP-${asOf}`, narration: `Depreciation ${fy.label} up to ${asOf} (WDV, pro-rata for additions)`, lines, attachments: [], meta: { depreciationRun: true } }, { by: u.id, now: now() })
        return done({ journalId: j.id, total }, { target: { type: 'journal', id: j.id }, entityId, summary: `Depreciation draft ₹${(total / 100).toLocaleString('en-IN')} for ${fy.label} up to ${asOf} — awaiting checker` })
      })
    },
    // ── Budgets & cost centres ──
    saveBudget(actorId, entityId, fyId, accountId, annual) {
      return tx(actorId, 'books.budget', (d, u) => {
        requirePerm(u, 'accounting.approve', 'set budgets')
        guard(d, u, entityId)
        const a = d.books.accounts.find((x) => x.id === accountId && x.entityId === entityId) || fail('NOT_FOUND', 'Ledger not found')
        if (!L.isPL(a)) fail('VALIDATION', 'Budgets are set on income and expense ledgers')
        const amt = annual === '' || annual == null ? null : Math.round(Number(annual))
        if (amt != null && !(amt >= 0)) fail('VALIDATION', 'Budget must be a positive amount')
        d.books.budgets ||= {}; const b = ((d.books.budgets[entityId] ||= {})[fyId] ||= {})
        const before = b[accountId] ?? null
        if (amt == null) delete b[accountId]; else b[accountId] = amt
        return done(true, { target: { type: 'account', id: a.id, label: a.name }, entityId, summary: `Budget ${fyId} for ${a.name}: ${amt == null ? 'removed' : `₹${(amt / 100).toLocaleString('en-IN')}`}`, before: { annual: before }, after: { annual: amt } })
      })
    },
    createCostCentre(actorId, entityId, name) {
      return tx(actorId, 'books.cost_centre', (d, u) => {
        requirePerm(u, 'accounting.approve', 'create cost centres')
        guard(d, u, entityId)
        if (!name?.trim()) fail('VALIDATION', 'Name the cost centre')
        d.books.costCentres ||= []
        if (d.books.costCentres.some((c) => c.entityId === entityId && c.name.toLowerCase() === name.trim().toLowerCase())) fail('DUPLICATE', 'Cost centre exists')
        const c = { id: uid('cc'), entityId, name: name.trim() }
        d.books.costCentres.push(c)
        return done(c.id, { entityId, summary: `Cost centre created: ${c.name}` })
      })
    },
    setCostCentre(actorId, journalId, costCentreId) {
      return tx(actorId, 'books.cost_centre_tag', (d, u) => {
        requirePerm(u, 'accounting.create', 'tag cost centres')
        const j = getJ(d, journalId); guard(d, u, j.entityId)
        if (j.status === 'posted') fail('IMMUTABLE', 'Posted vouchers cannot be re-tagged — reverse and re-enter if the allocation is wrong')
        if (costCentreId && !(d.books.costCentres || []).some((c) => c.id === costCentreId && c.entityId === j.entityId)) fail('VALIDATION', 'Unknown cost centre')
        j.costCentre = costCentreId || null
        return done(true, { target: { type: 'journal', id: j.id }, entityId: j.entityId, summary: `Cost centre ${costCentreId ? 'set' : 'cleared'} on ${label(j)}` })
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
