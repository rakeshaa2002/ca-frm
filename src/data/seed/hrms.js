// Where people worked (office / home / client place) and the requests behind it. ALL DATA IS FICTIONAL.
// Uses its own random stream so the earlier seed data stays unchanged.
import { rng } from '../../lib/rng.js'
import { addDays, isSunday, msOf, diffDays } from '../../lib/dates.js'

export function seedHrms(db, { today }) {
  const r = rng('hrms-v1')
  const clientsOf = (uid) => [...new Set(db.engagements.filter((g) => g.status === 'active' && Object.values(g.team || {}).includes(uid)).map((g) => g.entityId))]
  for (const a of db.attendance) {
    if (!a.in) continue
    a.mode = 'office'; a.approval = null
    if (a.date >= today) continue
    const clients = clientsOf(a.userId)
    const x = r.next()
    if (clients.length && ['u_karthik', 'u_vikram', 'u_fatima', 'u_meera'].includes(a.userId) && x < 0.18) Object.assign(a, { mode: 'client', clientId: r.pick(clients), approval: 'approved' })
    else if (x > 0.93) Object.assign(a, { mode: 'wfh', approval: 'approved' })
  }
  const next = (n) => { let d = today; let left = n; while (left > 0) { d = addDays(d, 1); if (!isSunday(d)) left-- } return d }
  let n = 0
  const req = (userId, mode, from, to, reason, status, extra = {}) => {
    const approver = db.users.find((u) => u.id === userId)?.managerId || 'u_rajiv'
    const w = { id: `wr_${++n}`, userId, mode, from, to, days: diffDays(to, from) + 1, clientId: '', place: '', reason, status, requestedAt: msOf(addDays(today, -1), 10 + n), ...(status === 'approved' ? { decidedBy: approver, decidedAt: msOf(addDays(today, -1), 15) } : {}), ...extra }
    db.workRequests.push(w); return w
  }
  db.workRequests = []
  // one demo persona has not checked in yet, so the Check in button can be tried at any time of day
  db.attendance = db.attendance.filter((a) => !(a.userId === 'u_meera' && a.date === today))
  // today: one approved WFH, one approved client visit, one client visit still waiting
  const todays = [['u_prakash', 'wfh', 'Preparing notice reply — focused work', 'approved', {}], ['u_vikram', 'client', 'Stock verification', 'approved', { clientId: 'e_sundaram' }], ['u_sandeep', 'client', 'Collect bills and bank statements', 'pending', { clientId: 'e_sharma' }]]
  for (const [userId, mode, reason, status, extra] of todays) {
    const w = req(userId, mode, today, today, reason, status, extra)
    const a = db.attendance.find((x) => x.userId === userId && x.date === today && x.in)
    if (a) Object.assign(a, { mode, clientId: extra.clientId || '', approval: status, requestId: w.id, note: reason })
  }
  // upcoming, waiting for approval
  req('u_fatima', 'wfh', next(2), next(2), 'Internet engineer visit at home in the morning', 'pending')
  req('u_karthik', 'client', next(3), next(5), 'Interim audit fieldwork', 'pending', { clientId: 'e_greenfield' })

  db.staffAssets = [
    { id: 'sa_1', tag: 'AST-001', name: 'Lenovo ThinkPad E14 Gen 5', category: 'laptop', serialNo: 'PF4X91L2', assignedTo: 'u_meera', assignedOn: addDays(today, -120), condition: 'good', status: 'assigned', notes: '16 GB RAM · charger included', updatedAt: msOf(addDays(today, -120), 10) },
    { id: 'sa_2', tag: 'AST-002', name: 'Dell Latitude 5440', category: 'laptop', serialNo: '8K2M73B', assignedTo: 'u_prakash', assignedOn: addDays(today, -240), condition: 'good', status: 'assigned', notes: '16 GB RAM · Windows 11 Pro', updatedAt: msOf(addDays(today, -240), 10) },
    { id: 'sa_3', tag: 'AST-003', name: 'Apple MacBook Air M2', category: 'laptop', serialNo: 'C02Z91QMD', assignedTo: 'u_arun', assignedOn: addDays(today, -180), condition: 'good', status: 'assigned', notes: 'With USB-C hub', updatedAt: msOf(addDays(today, -180), 10) },
    { id: 'sa_4', tag: 'AST-004', name: 'ePass 2003 DSC USB Token', category: 'dsc_token', serialNo: 'EP-2003-8841', assignedTo: 'u_deepa', assignedOn: addDays(today, -90), condition: 'good', status: 'assigned', notes: 'Audit signing token', updatedAt: msOf(addDays(today, -90), 10) },
    { id: 'sa_5', tag: 'AST-005', name: 'MG Road Biometric Access Card', category: 'access_card', serialNo: 'AC-109', assignedTo: 'u_karthik', assignedOn: addDays(today, -60), condition: 'good', status: 'assigned', notes: 'Bengaluru HQ entry pass', updatedAt: msOf(addDays(today, -60), 10) },
    { id: 'sa_6', tag: 'AST-006', name: 'Dell 24" P2422H Monitor', category: 'monitor', serialNo: 'CN0Y48K2', assignedTo: null, assignedOn: '', condition: 'good', status: 'available', notes: 'Store cupboard — Bengaluru HQ', updatedAt: msOf(addDays(today, -20), 10) },
    { id: 'sa_7', tag: 'AST-007', name: 'HP ProBook 440 G9', category: 'laptop', serialNo: '5CD2419J', assignedTo: null, assignedOn: '', condition: 'fair', status: 'repair', notes: 'Keyboard replacement with vendor', updatedAt: msOf(addDays(today, -5), 10) },
    { id: 'sa_8', tag: 'AST-008', name: 'Samsung Galaxy Tab A9', category: 'mobile', serialNo: 'R9TW4019', assignedTo: 'u_vikram', assignedOn: addDays(today, -30), condition: 'good', status: 'assigned', notes: 'Field stock verification kit', updatedAt: msOf(addDays(today, -30), 10) },
  ]
}
