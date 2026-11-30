// Agreements other than the yearly engagement letters. ALL DATA IS FICTIONAL. Draws no random numbers.
import { addDays, addMonths, msOf } from '../../lib/dates.js'

export function seedAgreements(db, { today }) {
  db.agreements = []
  const add = (id, entityId, name, type, [start, end], o = {}) => {
    const made = addDays(start, -6) < today ? addDays(start, -6) : addDays(today, -2)
    db.agreements.push({ id, entityId, name, type, start, end, signedOn: addDays(start, -2), docId: null, renewsId: null, noRenewal: false, createdBy: 'u_rajiv', createdAt: msOf(made, 11), ...o })
  }
  const ending = (end, months) => [addMonths(addDays(end, 1), -months), end]
  const starting = (start, months) => [start, addDays(addMonths(start, months), -1)]
  add('ag_1', 'e_sharma', 'GST advisory retainer', 'Retainer', ending(addDays(today, 25), 12))
  add('ag_2', 'e_bluepeak', 'ESOP advisory NDA', 'Non-disclosure (NDA)', ending(addDays(today, 530), 24))
  add('ag_3', 'e_nova', 'Virtual CFO retainer', 'Retainer', ending(addDays(today, 100), 6))
  add('ag_4', 'e_zenith', 'Grant advisory retainer', 'Retainer', ending(addDays(today, -20), 12))
  add('ag_5', 'e_sundaram', 'Payroll data agreement', 'Data processing', ending(addDays(today, -60), 12))
  add('ag_6', 'e_sundaram', 'Payroll data agreement', 'Data processing', starting(addDays(today, -59), 12), { renewsId: 'ag_5' })
  add('ag_7', 'e_coastal', 'Income-tax portal authorisation', 'Authorisation', starting(addDays(today, 4), 12), { signedOn: null })
  add('ag_8', 'e_greenfield', 'Audit confidentiality agreement', 'Non-disclosure (NDA)', [addDays(today, -400), null])
}
