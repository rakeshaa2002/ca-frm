// Employee master records, their documents and performance updates (HRMS employees module). ALL DATA IS FICTIONAL.
// Uses its own random stream so the earlier seed data stays unchanged.
import { addDays, dateOf, msOf } from '../../lib/dates.js'

export function seedEmployees(db, { today }) {
  const y = Number(today.slice(0, 4))
  const emp = (id, userId, code, designation, department, managerId, employedOn, employment = 'permanent', notes = '') => ({
    id, userId, code, designation, department, managerId, employedOn, employment, status: 'active', notes, createdAt: msOf(employedOn, 10), updatedAt: msOf(employedOn, 17),
  })
  db.employees = [
    emp('em_1', 'u_prakash', 'IM-014', 'Senior Associate — Tax', 'Tax', 'u_arun', dateOf(y - 5, 8, 1), 'permanent', 'GST & TDS lead — partner review on billing'),
    emp('em_2', 'u_deepa', 'IM-009', 'Audit Manager — Audit & ROC', 'Audit', 'u_sunita', dateOf(y - 7, 1, 10), 'permanent', 'Field audit readiness'),
    emp('em_3', 'u_meera', 'IM-022', 'Article Assistant', 'Tax', 'u_arun', dateOf(y - 1, 9, 1), 'probation', 'Articleship intake, OT tracked via attendance'),
    emp('em_4', 'u_fatima', 'IM-021', 'Junior Associate — ROC & Incorporation', 'Audit', 'u_deepa', dateOf(y - 1, 6, 1), 'permanent', 'Chennai office'),
  ]
  db.employeeDocs = [
    { id: 'ed_1', employeeId: 'em_1', type: 'appointment_letter', title: 'Appointment letter — Prakash Nair', number: 'APP/IM/2021/014', issuedOn: dateOf(y - 5, 8, 15), expiryOn: '', status: 'current', note: 'Countersigned by both partners', uploadedBy: 'u_rajiv', uploadedAt: msOf(dateOf(y - 5, 8, 15), 12) },
    { id: 'ed_2', employeeId: 'em_1', type: 'aadhaar', title: 'Aadhaar — Prakash Nair', number: 'XXXX XXXX 4412', issuedOn: dateOf(y - 5, 9, 1), expiryOn: addDays(today, 3650), status: 'current', note: '', uploadedBy: 'u_rajiv', uploadedAt: msOf(dateOf(y - 5, 9, 1), 12) },
    { id: 'ed_3', employeeId: 'em_1', type: 'bank_kyc', title: 'Bank KYC — Prakash Nair', number: 'HDFC0001234', issuedOn: dateOf(y - 5, 9, 5), expiryOn: addDays(today, 1460), status: 'current', note: 'Salary account for firm payouts', uploadedBy: 'u_rajiv', uploadedAt: msOf(dateOf(y - 5, 9, 5), 12) },
    { id: 'ed_4', employeeId: 'em_2', type: 'epf', title: 'EPFO record — Deepa Krishnan', number: 'KN/BNG/4412Z', issuedOn: dateOf(y - 7, 2, 1), expiryOn: addDays(today, 3650), status: 'current', note: 'Member since hire', uploadedBy: 'u_sunita', uploadedAt: msOf(dateOf(y - 7, 2, 1), 12) },
    { id: 'ed_5', employeeId: 'em_4', type: 'qualification', title: 'CA intermediate pass — Fatima Sheikh', number: 'ICAI/2024/2211', issuedOn: addDays(today, -40), expiryOn: addDays(today, 3650), status: 'current', note: 'Passed CICAI exam', uploadedBy: 'u_deepa', uploadedAt: msOf(addDays(today, -40), 12) },
    { id: 'ed_6', employeeId: 'em_3', type: 'offer_letter', title: 'Offer letter — Meera Subramanian', number: 'OFF/IM/2025/022', issuedOn: dateOf(y - 1, 8, 20), expiryOn: addDays(today, -30), status: 'expired', note: 'Probation offer expired — appointment letter issued', uploadedBy: 'u_arun', uploadedAt: msOf(dateOf(y - 1, 8, 20), 12) },
  ]
  db.performance = [
    { id: 'pf_1', employeeId: 'em_1', period: 'FY2025-26', productivity: 8.5, rating: 4, note: 'GST returns clean and on time; senior associate billable utilisation strong.', source: 'manager', updatedBy: 'u_arun', updatedAt: msOf(today, 14) },
    { id: 'pf_2', employeeId: 'em_3', period: 'FY2025-26', productivity: 7, rating: 3, note: 'Needs improvement on documentation discipline before ROC filings.', source: 'manager', updatedBy: 'u_arun', updatedAt: msOf(today, 11) },
    { id: 'pf_3', employeeId: 'em_2', period: 'FY2025-26', productivity: 8, rating: 4, note: 'Audit readiness — deep-dive observation list maintained with fieldwork.', source: 'hr', updatedBy: 'u_anitha', updatedAt: msOf(today, 9) },
  ]
}
