// Returns filed outside the app, before its records start. ALL DATA IS FICTIONAL. Draws no random numbers.
import { msOf, addDays, fyOf, prevFy } from '../../lib/dates.js'

export function seedTaxRecords(db, { today }) {
  const last = prevFy(fyOf(today)); const older = prevFy(last); const y = last.startYear
  db.taxRecords = []
  const add = (id, entityId, form, name, category, period, dueDate, filedOn, ackNo, gstin = null) => db.taxRecords.push({ id, entityId, form, name, category, period, gstin, dueDate, filedOn, ackNo, docId: null, createdBy: 'u_prakash', createdAt: msOf(addDays(today, -90), 12) })
  const gstin = (eid) => db.entities.find((e) => e.id === eid)?.gstins[0]?.gstin || null
  const year = { key: older.id, label: older.label }
  add('tr_1', 'e_sharma', 'gstr9', 'GSTR-9', 'GST', year, `${y}-12-31`, `${y}-12-19`, `AA2912${String(y).slice(2)}4417208K`, gstin('e_sharma'))
  add('tr_2', 'e_sharma', 'tds_26q', 'TDS return 26Q', 'TDS', { key: `${last.id}-Q3`, label: `Q3 ${last.short}` }, `${y + 1}-01-31`, `${y + 1}-02-04`, '177030200418865')
  add('tr_3', 'e_bluepeak', 'itr', 'ITR', 'Income Tax', year, `${y}-10-31`, `${y}-10-27`, '624817390254171')
}
