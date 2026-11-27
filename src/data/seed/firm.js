// Fictional demo firm, staff, client users and support user. ALL DATA IS FICTIONAL.
import { dateOf } from '../../lib/dates.js'

export function buildFirm() {
  return {
    id: 't_iyermenon', name: 'Iyer & Menon Associates', shortName: 'Iyer & Menon', initials: 'IM', tagline: 'Chartered Accountants',
    city: 'Bengaluru', stateCode: '29', entityId: 'e_firm', accent: '#0f766e', logo: null,
    domains: ['iyermenon.demo', 'localhost'], website: 'iyermenon.demo',
    branches: [{ id: 'br_blr', name: 'Bengaluru (HQ)', address: 'Level 4, Brigade Arcade, MG Road, Bengaluru 560001' }, { id: 'br_che', name: 'Chennai', address: '2nd Floor, Anna Salai, Chennai 600002' }],
    leadRouting: { roc: ['u_fatima', 'u_karthik'], gst: ['u_prakash', 'u_sandeep'], tax: ['u_prakash', 'u_arun'], audit: ['u_deepa'], advisory: ['u_rajiv'] },
    routingCursor: {},
    poweredBy: 'Arquette Digital',
  }
}

const S = (id, name, role, title, team, managerId, skills, costRate, billRate, joinedOn, extra = {}) => ({
  id, name, role, title, team, managerId, skills, costRate, billRate, joinedOn,
  email: `${name.replace(/^CA\s+/, '').split(' ')[0].toLowerCase()}@iyermenon.demo`,
  phone: `98450${String(10000 + (id.length * 7919) % 89999).slice(0, 5)}`,
  active: true, status: 'active', mfa: ['partner', 'ca'].includes(role), capacity: 8, branchId: 'br_blr', ...extra,
})
export function buildUsers(today) {
  const y = Number(today.slice(0, 4))
  return [
    S('u_rajiv', 'CA Rajiv Menon', 'partner', 'Managing Partner', 'Leadership', null, ['GST', 'TDS', 'Income Tax', 'ROC', 'LLP', 'Audit', 'Accounting', 'Incorporation'], 4000, 6000, dateOf(y - 17, 6, 1)),
    S('u_sunita', 'CA Sunita Iyer', 'ca', 'Partner — Audit & Assurance (CA reviewer)', 'Audit', 'u_rajiv', ['Audit', 'Income Tax', 'ROC', 'GST', 'LLP'], 3200, 5000, dateOf(y - 15, 4, 1)),
    S('u_arun', 'Arun Kumar', 'manager', 'Tax Manager — GST & Income Tax', 'Tax', 'u_rajiv', ['GST', 'TDS', 'Income Tax', 'Accounting', 'PF/ESI', 'Professional Tax'], 1500, 3000, dateOf(y - 8, 7, 1)),
    S('u_deepa', 'Deepa Krishnan', 'manager', 'Audit Manager — Audit & ROC', 'Audit', 'u_rajiv', ['Audit', 'ROC', 'LLP', 'Income Tax', 'Incorporation'], 1500, 3000, dateOf(y - 7, 1, 10)),
    S('u_prakash', 'Prakash Nair', 'senior', 'Senior Associate — Tax', 'Tax', 'u_arun', ['GST', 'TDS', 'Income Tax', 'Accounting', 'PF/ESI', 'Professional Tax'], 900, 1800, dateOf(y - 5, 8, 1)),
    S('u_vikram', 'Vikram Rao', 'senior', 'Audit Senior', 'Audit', 'u_deepa', ['Audit', 'Accounting', 'ROC', 'LLP'], 900, 1800, dateOf(y - 4, 6, 15)),
    S('u_sandeep', 'Sandeep Joshi', 'senior', 'Senior — Accounting & Bookkeeping', 'Tax', 'u_arun', ['Accounting', 'GST', 'TDS', 'PF/ESI'], 800, 1600, dateOf(y - 3, 3, 1)),
    S('u_meera', 'Meera Subramanian', 'article', 'Article Assistant', 'Tax', 'u_arun', ['GST', 'TDS', 'Accounting', 'Income Tax', 'Professional Tax'], 250, 800, dateOf(y - 1, 9, 1)),
    S('u_karthik', 'Karthik Raman', 'article', 'Article Assistant', 'Audit', 'u_deepa', ['Audit', 'ROC', 'LLP', 'Incorporation'], 250, 800, dateOf(y - 2, 1, 15)),
    S('u_fatima', 'Fatima Sheikh', 'article', 'Junior Associate — ROC & Incorporation', 'Audit', 'u_deepa', ['ROC', 'LLP', 'Incorporation'], 300, 900, dateOf(y - 1, 6, 1), { branchId: 'br_che' }),
    S('u_lakshmi', 'Lakshmi Venkat', 'billing', 'Accounts Manager — billing & firm books', 'Admin', 'u_rajiv', ['Accounting'], 500, 0, dateOf(y - 6, 2, 1)),
    S('u_anitha', 'Anitha George', 'hr', 'HR Manager', 'Admin', 'u_rajiv', [], 600, 0, dateOf(y - 9, 11, 1)),
    S('u_kavitha', 'Kavitha Rao', 'admin', 'Admin Manager — office, client service & records', 'Admin', 'u_rajiv', [], 450, 0, dateOf(y - 4, 4, 1)),
    // External client users (portal) and Arquette support
    { id: 'c_vinod', name: 'Vinod Sharma', role: 'client', title: 'Proprietor, Sharma Traders', entityId: 'e_sharma', contactId: 'ct_sharma_1', email: 'vinod@sharmatraders.demo', phone: '9845012345', active: true, status: 'active' },
    { id: 'c_ramesh', name: 'Ramesh Sundaram', role: 'client', title: 'Managing Director, Sundaram Textiles', entityId: 'e_sundaram', contactId: 'ct_sundaram_1', email: 'ramesh@sundaramtex.demo', phone: '9843022110', active: true, status: 'active' },
    { id: 'c_vivek', name: 'Vivek Bhat', role: 'client', title: 'CFO, Bluepeak Software', entityId: 'e_bluepeak', contactId: 'ct_bluepeak_1', email: 'vivek@bluepeak.demo', phone: '9880044321', active: true, status: 'active' },
    { id: 's_neha', name: 'Neha (Arquette Support)', role: 'support', title: 'Support engineer — Arquette Digital', email: 'support@arquette.demo', phone: '', active: true, status: 'active' },
  ]
}

export function buildHolidays(fy) {
  const y = fy.startYear
  return [
    { date: dateOf(y, 8, 15), name: 'Independence Day' }, { date: dateOf(y, 10, 2), name: 'Gandhi Jayanti' },
    { date: dateOf(y, 11, 1), name: 'Kannada Rajyotsava (Bengaluru office)' }, { date: dateOf(y, 12, 25), name: 'Christmas' },
    { date: dateOf(y + 1, 1, 26), name: 'Republic Day' }, { date: dateOf(y + 1, 5, 1), name: 'May Day' },
  ]
}
