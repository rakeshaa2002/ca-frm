// Firm billing + extra work (blueprint §11 revenue leakage, §18 "Extra work": unapproved work
// cannot be silently invoiced; approved work appears on a billing draft).
import { fail } from '../../domain/errors.js'
import { requirePerm, requireEntity, can } from '../../domain/rbac.js'
import { invoiceTotals, invoiceBalance, paidState, reviewExtraWork, clientDecision, assertInvoiceable, extraAmount, SAC } from '../../domain/billing.js'
import { postInvoice, postReceipt } from '../../domain/firmbooks.js'
import { reverseJournal } from '../../domain/ledger.js'
import { addDays, fyOf, fmtDate } from '../../lib/dates.js'
import { uid } from '../../lib/rng.js'

export function billingApi(ctx) {
  const { tx, done, now, today, notify, comm } = ctx
  const getInv = (d, id) => d.invoices.find((v) => v.id === id) || fail('NOT_FOUND', 'Invoice not found')
  const ent = (d, id) => d.entities.find((e) => e.id === id) || fail('NOT_FOUND', 'Client not found')
  const nextNumber = (d) => {
    const fy = fyOf(today())
    const n = d.invoices.filter((v) => v.number?.startsWith(`IMA/${fy.short}/`)).map((v) => Number(v.number.split('/').pop())).reduce((a, b) => Math.max(a, b), 0) + 1
    return `IMA/${fy.short}/${String(n).padStart(4, '0')}`
  }
  const retotal = (d, inv) => Object.assign(inv, invoiceTotals(inv.lines, d.firm.stateCode, ent(d, inv.entityId).stateCode))

  return {
    createInvoice(actorId, { entityId, lines, date, dueDate, period = '', notes = '' }) {
      return tx(actorId, 'invoice.create', (d, u) => {
        requirePerm(u, 'billing.manage', 'create invoices')
        ent(d, entityId)
        const clean = (lines || []).filter((l) => l.desc && Number(l.amount) > 0).map((l) => ({ desc: l.desc, sac: SAC, qty: Number(l.qty || 1), rate: Number(l.rate || l.amount), amount: Number(l.amount), source: l.source || 'manual', refId: l.refId || null }))
        if (!clean.length) fail('VALIDATION', 'Add at least one line with an amount')
        const inv = { id: uid('inv'), number: '', entityId, date: date || today(), dueDate: dueDate || addDays(date || today(), 15), lines: clean, period: String(period).trim().slice(0, 40), status: 'draft', payments: [], createdBy: u.id, approvedBy: null, extraWorkIds: [], notes }
        retotal(d, inv); d.invoices.push(inv)
        return done(inv.id, { target: { type: 'invoice', id: inv.id }, entityId, summary: `Draft invoice created — ₹${inv.total.toLocaleString('en-IN')}` })
      })
    },
    updateDraft(actorId, id, { lines, dueDate, notes }) {
      return tx(actorId, 'invoice.edit', (d, u) => {
        requirePerm(u, 'billing.manage', 'edit invoices')
        const inv = getInv(d, id)
        if (inv.status !== 'draft') fail('IMMUTABLE', 'Sent invoices cannot be edited — issue a credit note / void instead')
        if (lines) inv.lines = lines.filter((l) => l.desc && Number(l.amount) > 0).map((l) => ({ ...l, sac: SAC, amount: Number(l.amount) }))
        if (dueDate) inv.dueDate = dueDate
        if (notes != null) inv.notes = notes
        retotal(d, inv)
        return done(true, { target: { type: 'invoice', id }, entityId: inv.entityId, summary: 'Draft invoice edited' })
      })
    },
    // Approve & send: allocates the number, posts to the FIRM's books, notifies the client with a pay link.
    approveInvoice(actorId, id) {
      return tx(actorId, 'invoice.approve', (d, u) => {
        requirePerm(u, 'billing.manage', 'approve invoices')
        const inv = getInv(d, id)
        if (inv.status !== 'draft') fail('INVALID_TRANSITION', 'Invoice already sent')
        if (inv.lines.some((l) => l.source === 'extra_work')) for (const xid of inv.extraWorkIds) { const x = d.extraWork.find((y) => y.id === xid); if (x && x.status !== 'invoiced') fail('NOT_BILLABLE', 'Extra-work line is not client-approved') }
        inv.number = nextNumber(d); inv.status = 'sent'; inv.approvedBy = u.id; inv.sentAt = now(); inv.date = inv.date < today() ? today() : inv.date
        const e = ent(d, inv.entityId)
        const j = postInvoice(d, inv, { by: u.id, now: now() })
        const c = e.contacts?.[0]
        comm(d, { entityId: e.id, channel: c?.whatsappConsent?.given ? 'whatsapp' : 'email', from: u.id, subject: `Invoice ${inv.number}`, body: `Invoice ${inv.number} for ₹${inv.total.toLocaleString('en-IN')} is ready. Pay by UPI from your secure link — due ${fmtDate(inv.dueDate)}.`, template: 'invoice', auto: true })
        return done(inv.number, { target: { type: 'invoice', id, label: inv.number }, entityId: e.id, summary: `Invoice ${inv.number} approved & sent; posted to firm books as ${j.number}` })
      })
    },
    recordPayment(actorId, id, { date, amount, tds = 0, mode = 'NEFT', ref = '' }) {
      return tx(actorId, 'invoice.payment', (d, u) => {
        if (u.role !== 'client') requirePerm(u, 'billing.manage', 'record payments')
        const inv = getInv(d, id)
        if (u.role === 'client' && u.entityId !== inv.entityId) fail('FORBIDDEN', 'Not your invoice')
        if (inv.status !== 'sent') fail('INVALID_TRANSITION', 'Only sent invoices can be paid')
        amount = Number(amount); tds = Number(tds || 0)
        if (!(amount > 0)) fail('VALIDATION', 'Enter the amount received')
        const bal = invoiceBalance(inv)
        if (amount + tds > bal + 0.5) fail('VALIDATION', `Exceeds the balance due (₹${bal.toLocaleString('en-IN')})`)
        const p = { id: uid('pay'), date: date || today(), amount, tds, mode, ref: ref || `${mode}-${Date.now().toString(36).toUpperCase()}` }
        inv.payments.push(p)
        const j = postReceipt(d, inv, p, { by: u.role === 'client' ? 'system' : u.id, now: now() })
        notify(d, 'u_lakshmi', { type: 'billing', title: `Payment received — ${inv.number}`, body: `₹${amount.toLocaleString('en-IN')} via ${mode}${tds ? ` + TDS ₹${tds.toLocaleString('en-IN')}` : ''}`, link: '/billing?tab=receivables' })
        return done(p.id, { target: { type: 'invoice', id, label: inv.number }, entityId: inv.entityId, summary: `Payment ₹${amount.toLocaleString('en-IN')} (${mode}) recorded against ${inv.number}; receipt ${j.number} posted to firm books` })
      })
    },
    voidInvoice(actorId, id, reason) {
      return tx(actorId, 'invoice.void', (d, u) => {
        requirePerm(u, 'billing.manage', 'void invoices')
        const inv = getInv(d, id)
        if (!reason?.trim()) fail('VALIDATION', 'Give a reason')
        if (inv.payments.length) fail('VALIDATION', 'Paid invoices cannot be voided — issue a credit note')
        if (inv.journalId) reverseJournal(d.books, inv.journalId, { by: u.id, now: now(), date: today(), reason: `Invoice ${inv.number} voided — ${reason}` })
        if (inv.status === 'draft') d.invoices = d.invoices.filter((v) => v.id !== id)
        else inv.status = 'void'
        for (const xid of inv.extraWorkIds || []) { const x = d.extraWork.find((y) => y.id === xid); if (x) { x.status = 'billable'; x.invoiceId = null } }
        return done(true, { target: { type: 'invoice', id, label: inv.number || 'draft' }, entityId: inv.entityId, summary: `Invoice ${inv.number || 'draft'} voided — ${reason}${inv.journalId ? ' (posting reversed)' : ''}` })
      })
    },
    sendReminder(actorId, id) { return this.sendReminders(actorId, [id]) },
    // One message per client, listing every selected invoice that client still owes.
    sendReminders(actorId, ids) {
      return tx(actorId, 'invoice.reminder', (d, u) => {
        requirePerm(u, 'billing.manage', 'send reminders')
        const list = [...new Set(ids || [])].map((id) => getInv(d, id))
        if (!list.length) fail('VALIDATION', 'Select at least one invoice')
        for (const inv of list) if (!['unpaid', 'part'].includes(paidState(inv))) fail('VALIDATION', `${inv.number || 'This draft'} has nothing to collect — select only unpaid or part-paid invoices`)
        const byClient = new Map()
        for (const inv of list) byClient.set(inv.entityId, [...(byClient.get(inv.entityId) || []), inv])
        for (const [entityId, invs] of byClient) {
          const c = ent(d, entityId).contacts?.[0]
          const items = invs.map((v) => `${v.number} (₹${invoiceBalance(v).toLocaleString('en-IN')}, ${v.dueDate < today() ? 'was due' : 'due'} ${fmtDate(v.dueDate)})`).join('; ')
          comm(d, { entityId, channel: c?.whatsappConsent?.given ? 'whatsapp' : 'email', from: u.id, subject: `Payment reminder — ${invs.map((v) => v.number).join(', ')}`, body: `Gentle reminder: ${items}. Pay by UPI from your secure link.`, template: 'payment_reminder', auto: true })
        }
        return done({ invoices: list.length, clients: byClient.size }, { target: { type: 'invoice', id: list[0].id, label: list.map((v) => v.number).join(', ') }, entityId: byClient.size === 1 ? list[0].entityId : null, summary: `Payment reminder sent for ${list.map((v) => v.number).join(', ')}` })
      })
    },
    // Extra work
    logExtra(actorId, { entityId, description, hours, rate, date }) {
      return tx(actorId, 'extra.log', (d, u) => {
        requirePerm(u, 'extrawork.log', 'log extra work')
        ent(d, entityId)
        requireEntity(d, u, entityId)
        if (!description?.trim()) fail('VALIDATION', 'Describe the work done')
        if (!(Number(hours) > 0)) fail('VALIDATION', 'Hours must be more than zero')
        const g = d.engagements.find((x) => x.entityId === entityId)
        const x = { id: uid('x'), entityId, engagementId: g?.id || null, description: description.trim(), hours: Number(hours), rate: Number(rate || g?.outOfScopeRate || 1500), loggedBy: u.id, date: date || today(), loggedAt: now(), status: 'logged', outOfScope: true, history: [{ at: now(), by: u.id, action: 'logged', note: '' }] }
        d.extraWork.unshift(x)
        const mgr = d.users.find((m) => m.id === u.managerId) || d.users.find((m) => m.id === 'u_arun')
        notify(d, mgr?.id, { type: 'extra', title: `Extra work to review — ${ent(d, entityId).tradeName}`, body: `${x.hours} h · ₹${extraAmount(x).toLocaleString('en-IN')} · by ${u.name}`, link: '/billing?tab=extra' })
        return done(x.id, { target: { type: 'extraWork', id: x.id }, entityId, summary: `Extra work logged: ${x.description} (${x.hours} h)` })
      })
    },
    reviewExtra(actorId, id, { approve, outOfScope = true, note = '' }) {
      return tx(actorId, 'extra.review', (d, u) => {
        requirePerm(u, 'extrawork.approve', 'review extra work')
        const x = d.extraWork.find((y) => y.id === id) || fail('NOT_FOUND', 'Item not found')
        reviewExtraWork(x, u, { approve, outOfScope, note }, now())
        if (x.status === 'client_approval') {
          const e = ent(d, x.entityId)
          comm(d, { entityId: e.id, channel: 'portal', from: u.id, body: `Additional work outside the agreed scope: “${x.description}” — ${x.hours} h, ₹${extraAmount(x).toLocaleString('en-IN')} + GST. Please approve or decline in your portal.`, template: 'extra_approval', auto: true })
        }
        notify(d, x.loggedBy, { type: 'extra', title: `Extra work ${approve ? 'approved' : 'rejected'}`, body: x.description, link: '/billing?tab=extra' })
        return done(x.status, { target: { type: 'extraWork', id }, entityId: x.entityId, summary: `Extra work ${approve ? (outOfScope ? 'approved — awaiting client approval' : 'approved as in-scope (not billable)') : 'rejected'}: ${x.description}` })
      })
    },
    recordClientApprovalExtra(actorId, id, { approved, evidence }) {
      return tx(actorId, 'extra.client_decision', (d, u) => {
        if (u.role === 'client') { const x0 = d.extraWork.find((y) => y.id === id); if (x0?.entityId !== u.entityId) fail('FORBIDDEN', 'Not your item') }
        else { requirePerm(u, 'extrawork.approve', 'record client approval'); if (!evidence?.trim()) fail('VALIDATION', 'Attach / describe the client’s approval (email, message)') }
        const x = d.extraWork.find((y) => y.id === id) || fail('NOT_FOUND', 'Item not found')
        clientDecision(x, approved, u.id, { evidence: evidence || (u.role === 'client' ? 'Approved on client portal' : ''), now: now() })
        if (approved) notify(d, 'u_lakshmi', { type: 'billing', title: `Billable extra work — ${ent(d, x.entityId).tradeName}`, body: `${x.description} · ₹${extraAmount(x).toLocaleString('en-IN')}`, link: '/billing?tab=extra' })
        return done(x.status, { target: { type: 'extraWork', id }, entityId: x.entityId, summary: `Client ${approved ? 'approved' : 'declined'} extra work fee: ${x.description}` })
      })
    },
    // Adds billable extra work to the client's draft invoice (creates one if needed).
    extraToInvoice(actorId, ids) {
      return tx(actorId, 'extra.invoice', (d, u) => {
        requirePerm(u, 'billing.manage', 'bill extra work')
        const items = ids.map((id) => d.extraWork.find((y) => y.id === id) || fail('NOT_FOUND', 'Item not found'))
        items.forEach(assertInvoiceable)
        const entityId = items[0].entityId
        if (items.some((x) => x.entityId !== entityId)) fail('VALIDATION', 'Select items for one client at a time')
        let inv = d.invoices.find((v) => v.entityId === entityId && v.status === 'draft')
        if (!inv) { inv = { id: uid('inv'), number: '', entityId, date: today(), dueDate: addDays(today(), 15), lines: [], status: 'draft', payments: [], createdBy: u.id, approvedBy: null, extraWorkIds: [], notes: 'Includes client-approved extra work' }; d.invoices.push(inv) }
        for (const x of items) {
          inv.lines.push({ desc: `${x.description} (extra work, client-approved)`, sac: SAC, qty: x.hours, rate: x.rate, amount: extraAmount(x), source: 'extra_work', refId: x.id })
          inv.extraWorkIds.push(x.id)
          x.status = 'invoiced'; x.invoiceId = inv.id
          x.history.push({ at: now(), by: u.id, action: 'added to draft invoice', note: '' })
        }
        retotal(d, inv)
        return done(inv.id, { target: { type: 'invoice', id: inv.id }, entityId, summary: `${items.length} extra-work item(s) added to draft invoice (₹${items.reduce((s, x) => s + extraAmount(x), 0).toLocaleString('en-IN')})` })
      })
    },
    canManage: (u) => can(u, 'billing.manage'),
  }
}
