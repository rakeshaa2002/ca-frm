// HRMS: salary structures, payroll run (maker-checker, posts to the FIRM's books), QR attendance,
// appraisals and training completion.
import { fail } from '../../domain/errors.js'
import { requirePerm, can } from '../../domain/rbac.js'
import * as H from '../../domain/hr.js'
import * as L from '../../domain/ledger.js'
import { uid } from '../../lib/rng.js'
import { monthEnd } from '../../lib/dates.js'

const PAY_LEDGERS = [['pfpay', 'PF payable (employee + employer)', 'duties_taxes', 'pf_payable'], ['esipay', 'ESI payable', 'duties_taxes', 'esi_payable'], ['ptpay', 'Professional tax payable', 'duties_taxes', 'pt_payable'], ['ercontrib', 'Employer PF & ESI contribution', 'indirect_expenses', 'employer_contrib']]

export function hrApi(ctx) {
  const { tx, done, now, today, notify } = ctx
  const user = (d, id) => d.users.find((u) => u.id === id) || fail('NOT_FOUND', 'Employee not found')
  const ledger = (d, eid, code, name, group, tag) => {
    let a = d.books.accounts.find((x) => x.entityId === eid && x.tags?.includes(tag))
    if (!a) { a = { id: `${eid}:${code}`, entityId: eid, code, name, group, tags: [tag] }; d.books.accounts.push(a) }
    return a
  }
  return {
    setSalary(actorId, userId, { ctcAnnual, pf = true, otEligible = false, basicPct = 0.4 }) {
      return tx(actorId, 'payroll.salary', (d, u) => {
        requirePerm(u, 'payroll.manage', 'set salary structures')
        const t = user(d, userId)
        if (t.id === u.id) fail('MAKER_CHECKER', 'You cannot set your own salary')
        const ctc = Math.round(Number(ctcAnnual))
        if (!(ctc >= 100000)) fail('VALIDATION', 'Annual CTC looks too low — enter the yearly amount in rupees')
        d.salaries ||= {}
        const before = d.salaries[userId] ? { ctcAnnual: d.salaries[userId].ctcAnnual } : null
        d.salaries[userId] = { ...(d.salaries[userId] || {}), ctcAnnual: ctc, pf: !!pf, otEligible: !!otEligible, basicPct: Number(basicPct) || 0.4, hraPct: 0.5, revisedOn: today(), revisedBy: u.id }
        return done(true, { target: { type: 'user', id: t.id, label: t.name }, summary: `Salary structure for ${t.name}: CTC ₹${ctc.toLocaleString('en-IN')}`, before, after: { ctcAnnual: ctc } })
      })
    },
    preparePayroll(actorId, month, { incentives = {} } = {}) {
      return tx(actorId, 'payroll.prepare', (d, u) => {
        requirePerm(u, 'payroll.manage', 'prepare payroll')
        if (!/^\d{4}-\d{2}$/.test(month)) fail('VALIDATION', 'Choose a month')
        if (month > today().slice(0, 7)) fail('VALIDATION', 'Cannot run payroll for a future month')
        d.payrollRuns ||= []
        if (d.payrollRuns.some((r) => r.month === month && r.status !== 'rejected')) fail('DUPLICATE', 'Payroll for this month already exists')
        const run = H.runPayroll(d, month, incentives)
        if (!run.lines.length) fail('VALIDATION', 'No employees with a salary structure')
        const r = { id: uid('pr'), month, label: run.label, lines: run.lines, totals: { gross: run.totals.gross * 100, net: run.totals.net * 100, pf: run.totals.pf * 100, esi: run.totals.esi * 100, pt: run.totals.pt * 100, tds: run.totals.tds * 100, employer: run.totals.employer * 100, ot: run.totals.ot * 100 }, status: 'submitted', preparedBy: u.id, preparedAt: now() }
        d.payrollRuns.unshift(r)
        notify(d, 'u_rajiv', { type: 'approval', title: `Payroll ${run.label} ready for approval`, body: `Net ₹${run.totals.net.toLocaleString('en-IN')} for ${run.lines.length} staff`, link: '/people/payroll' })
        return done(r.id, { target: { type: 'payroll', id: r.id, label: run.label }, summary: `Payroll prepared for ${run.label}: ${run.lines.length} staff, net ₹${run.totals.net.toLocaleString('en-IN')} — awaiting approval` })
      })
    },
    approvePayroll(actorId, runId) {
      return tx(actorId, 'payroll.approve', (d, u) => {
        if (!(u.role === 'partner' || can(u, 'payroll.manage'))) fail('FORBIDDEN', 'Only a partner or HR can approve payroll')
        const r = (d.payrollRuns || []).find((x) => x.id === runId) || fail('NOT_FOUND', 'Payroll run not found')
        if (r.status !== 'submitted') fail('INVALID_TRANSITION', 'Payroll is not awaiting approval')
        if (r.preparedBy === u.id) fail('MAKER_CHECKER', 'The person who prepared payroll cannot approve it')
        const eid = d.firm.entityId; const date = monthEnd(`${r.month}-01`)
        const sal = L.findTagged(d.books, eid, 'employee') || fail('VALIDATION', 'Salaries ledger missing in firm books')
        const salpay = d.books.accounts.find((a) => a.entityId === eid && a.code === 'salpay') || ledger(d, eid, 'salpay', 'Salaries payable', 'current_liabilities', 'salary_payable')
        const [pfp, esip, ptp, er] = PAY_LEDGERS.map(([c, n, g, t]) => ledger(d, eid, c, n, g, t))
        const tdsp = L.findTagged(d.books, eid, 'tds_payable')
        const T = r.totals
        const lines = [{ accountId: sal.id, dr: T.gross, cr: 0, memo: 'Gross salaries' }, { accountId: er.id, dr: T.employer, cr: 0, memo: 'Employer PF & ESI' }, { accountId: salpay.id, dr: 0, cr: T.net }, { accountId: pfp.id, dr: 0, cr: T.pf }, { accountId: esip.id, dr: 0, cr: T.esi }, { accountId: ptp.id, dr: 0, cr: T.pt }, { accountId: tdsp.id, dr: 0, cr: T.tds, memo: '192 · salary TDS' }].filter((l) => l.dr || l.cr)
        const fy = L.fyFor(d.books, eid, date) || fail('VALIDATION', 'Firm books have no open year for this month')
        if (fy.status === 'closed') fail('LOCKED_PERIOD', 'That financial year is closed')
        const j = L.createJournal(d.books, { entityId: eid, type: 'journal', date, ref: `PAY-${r.month}`, narration: `Salaries for ${r.label} (payroll run, ${r.lines.length} staff)`, lines, attachments: [], meta: { payrollRun: r.id } }, { by: r.preparedBy, now: now() })
        L.submitJournal(d.books, j.id, { by: r.preparedBy, now: now() }); L.approveJournal(d.books, j.id, { by: u.id, now: now() }); L.postJournal(d.books, j.id, { by: u.id, now: now() })
        r.status = 'approved'; r.approvedBy = u.id; r.approvedAt = now(); r.journalId = j.id
        for (const l of r.lines) notify(d, l.userId, { type: 'payslip', title: `Payslip for ${r.label} is ready`, body: `Net pay ₹${l.net.toLocaleString('en-IN')}`, link: '/people/payslips' })
        return done(j.number, { target: { type: 'payroll', id: r.id, label: r.label }, entityId: eid, summary: `Payroll ${r.label} approved and posted to the firm's books as ${j.number}; payslips released` })
      })
    },
    rejectPayroll(actorId, runId, note) {
      return tx(actorId, 'payroll.reject', (d, u) => {
        if (!(u.role === 'partner' || can(u, 'payroll.manage'))) fail('FORBIDDEN', 'Only a partner or HR can reject payroll')
        const r = (d.payrollRuns || []).find((x) => x.id === runId) || fail('NOT_FOUND', 'Payroll run not found')
        if (r.status !== 'submitted') fail('INVALID_TRANSITION', 'Payroll is not awaiting approval')
        if (!note?.trim()) fail('VALIDATION', 'Say what needs correcting')
        r.status = 'rejected'; r.rejectedBy = u.id; r.note = note.trim()
        notify(d, r.preparedBy, { type: 'changes', title: `Payroll ${r.label} returned`, body: note, link: '/people/payroll' })
        return done(true, { target: { type: 'payroll', id: r.id }, summary: `Payroll ${r.label} returned: ${note.trim()}` })
      })
    },
    checkInQr(actorId, token, coords = null) {
      return tx(actorId, 'attendance.qr', (d, u) => {
        requirePerm(u, 'attendance.self', 'mark attendance')
        const cfg = d.settings.attendance || {}
        if (!H.qrValid(token, today(), now(), cfg.qrSecret)) fail('VALIDATION', 'QR code expired or invalid — scan the code on the office screen again')
        if (cfg.geofence?.enabled) {
          if (!coords) fail('VALIDATION', 'Location permission is required for geofenced check-in')
          const dist = H.distanceM(coords, cfg.geofence)
          if (dist > cfg.geofence.radiusM) fail('FORBIDDEN', `You are ${dist} m from the office (limit ${cfg.geofence.radiusM} m)`)
        }
        const t = today(); let a = d.attendance.find((x) => x.userId === u.id && x.date === t)
        if (a?.in) fail('CONFLICT', 'Already checked in today')
        if (!a) { a = { id: uid('at'), userId: u.id, date: t, in: null, out: null, status: 'present' }; d.attendance.push(a) }
        const mins = new Date(now()).getHours() * 60 + new Date(now()).getMinutes()
        a.in = now(); a.status = mins > 9 * 60 + 45 ? 'late' : 'present'; a.source = 'qr'; a.mode = 'office'; a.approval = null
        return done(a.status, { summary: `Checked in by office QR (${a.status})` })
      })
    },
    // ── Appraisals ──
    submitSelf(actorId, recId, { goals, comment }) {
      return tx(actorId, 'appraisal.self', (d, u) => {
        const r = (d.appraisals || []).find((x) => x.id === recId) || fail('NOT_FOUND', 'Appraisal not found')
        if (r.userId !== u.id) fail('FORBIDDEN', 'You can only submit your own self-review')
        if (r.stage !== 'self') fail('INVALID_TRANSITION', 'Self-review is not open')
        for (const g of r.goals) { const x = goals?.find((y) => y.id === g.id); const v = Number(x?.selfRating); if (!(v >= 1 && v <= 5)) fail('VALIDATION', 'Rate every goal from 1 to 5'); g.selfRating = v; g.selfNote = x.selfNote || '' }
        r.selfComment = (comment || '').trim(); r.selfAt = now(); r.stage = 'manager'
        if (r.managerId) notify(d, r.managerId, { type: 'review', title: `Self-review submitted — ${u.name}`, body: r.cycle, link: '/people/performance' })
        return done(true, { target: { type: 'appraisal', id: r.id }, summary: `Self-review submitted (${r.cycle})` })
      })
    },
    managerReview(actorId, recId, { goals, comment }) {
      return tx(actorId, 'appraisal.manager', (d, u) => {
        requirePerm(u, 'appraisal.manage', 'review appraisals')
        const r = (d.appraisals || []).find((x) => x.id === recId) || fail('NOT_FOUND', 'Appraisal not found')
        if (r.userId === u.id) fail('MAKER_CHECKER', 'You cannot review your own appraisal')
        if (r.managerId !== u.id && u.role !== 'partner') fail('FORBIDDEN', 'Only the reporting manager (or a partner) reviews this appraisal')
        if (r.stage !== 'manager') fail('INVALID_TRANSITION', 'Waiting for the self-review')
        for (const g of r.goals) { const x = goals?.find((y) => y.id === g.id); const v = Number(x?.managerRating); if (!(v >= 1 && v <= 5)) fail('VALIDATION', 'Rate every goal from 1 to 5'); g.managerRating = v; g.managerNote = x.managerNote || '' }
        if (!comment?.trim()) fail('VALIDATION', 'Add an overall comment')
        r.managerComment = comment.trim(); r.managerAt = now(); r.reviewedBy = u.id; r.stage = 'hr'
        r.rating = H.weightedRating(r.goals, 'managerRating')
        return done(r.rating, { target: { type: 'appraisal', id: r.id }, summary: `Manager review completed for ${user(d, r.userId).name}: ${r.rating} / 5` })
      })
    },
    closeAppraisal(actorId, recId, { finalRating, note = '' }) {
      return tx(actorId, 'appraisal.close', (d, u) => {
        if (!(u.role === 'hr' || u.role === 'partner')) fail('FORBIDDEN', 'HR or a partner closes the cycle')
        const r = (d.appraisals || []).find((x) => x.id === recId) || fail('NOT_FOUND', 'Appraisal not found')
        if (r.stage !== 'hr') fail('INVALID_TRANSITION', 'Manager review is pending')
        const v = Number(finalRating ?? r.rating)
        if (!(v >= 1 && v <= 5)) fail('VALIDATION', 'Final rating must be 1–5')
        if (Math.abs(v - (r.rating || v)) >= 1 && !note.trim()) fail('VALIDATION', 'Explain a calibration change of a full point or more')
        r.finalRating = v; r.calibrationNote = note.trim(); r.closedBy = u.id; r.closedAt = now(); r.stage = 'closed'
        notify(d, r.userId, { type: 'appraisal', title: `Appraisal closed — ${r.cycle}`, body: `Final rating ${v} (${H.RATING[Math.round(v)]})`, link: '/people/performance' })
        return done(v, { target: { type: 'appraisal', id: r.id }, summary: `Appraisal closed for ${user(d, r.userId).name}: ${v} / 5${note ? ` — ${note}` : ''}` })
      })
    },
    // ── Training ──
    completeCourse(actorId, courseId, answers = []) {
      return tx(actorId, 'training.complete', (d, u) => {
        requirePerm(u, 'knowledge.view', 'take training')
        const c = (d.courses || []).find((x) => x.id === courseId) || fail('NOT_FOUND', 'Course not found')
        const score = c.quiz.reduce((s, q, i) => s + (Number(answers[i]) === q.answer ? 1 : 0), 0)
        d.trainingProgress ||= {}; const p = ((d.trainingProgress[u.id] ||= {})[courseId] ||= { attempts: 0 })
        p.attempts++; p.score = score; p.lastAt = now()
        const passed = score >= Math.ceil(c.quiz.length * 2 / 3)
        if (passed && !p.passedAt) p.passedAt = now()
        return done({ score, of: c.quiz.length, passed }, { summary: `Training “${c.title}”: ${score}/${c.quiz.length}${passed ? ' — passed' : ' — retry'}` })
      })
    },
  }
}
