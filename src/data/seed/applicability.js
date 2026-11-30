// A filing one client does not need for a period. ALL DATA IS FICTIONAL.
import { addDays, msOf } from '../../lib/dates.js'

export function seedApplicability(db, { today }) {
  const ob = db.obligations.find((o) => o.entityId === 'e_nova' && o.ruleCode === 'tds_24q' && o.status === 'open' && !o.taskId && o.dueDate > today)
  if (!ob) return
  ob.status = 'na'
  ob.na = { reason: 'No TDS on salaries this quarter — nil return not needed', by: 'u_rajiv', at: msOf(addDays(today, -5), 11), archivedTask: false, requests: [] }
}
