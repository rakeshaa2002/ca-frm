// Client movement this financial year: recently onboarded clients and former clients who left. ALL DATA IS FICTIONAL.
import { SERVICES } from '../templates.js'
import { teamFor } from './entities.js'
import { addDays, msOf, fyOf } from '../../lib/dates.js'

export function seedMovement(db, { today }) {
  const fy = fyOf(today)
  // a date inside this FY, `days` ago (never before 1 April)
  const back = (days) => { const d = addDays(today, -days); return d < fy.start ? fy.start : d }
  const nova = db.entities.find((e) => e.id === 'e_nova')
  if (nova) { nova.onboardedOn = fy.start; nova.createdAt = msOf(fy.start, 11) }

  const add = (id, tradeName, legalName, type, industry, city, pan, services, extra) => {
    const left = extra.leftOn
    const e = {
      id, tradeName, legalName, type, industry, city, stateCode: '29', pan, gstins: [], cin: '', llpin: type === 'LLP' ? `AAZ-${pan.slice(5, 9)}` : '', tan: '',
      address: `${city} — registered office`, branchId: 'br_blr', status: left ? 'former' : 'active', partnerId: 'u_rajiv', since: 0, turnoverCr: extra.turnoverCr || 0.6, flags: {},
      contacts: [{ id: `ct_${id.slice(2)}_1`, name: extra.contact, designation: 'Proprietor', phone: extra.phone, email: `accounts@${id.slice(2)}.demo`, primary: true, whatsappConsent: { given: !left, at: msOf(extra.joined, 11), optedOutAt: left ? msOf(left, 11) : null } }],
      vault: [], dscs: [], banks: [], booksEnabled: false, services: left ? [] : Object.keys(services), sourceLeadId: null, fyStart: 4,
      createdAt: msOf(extra.joined, 11), onboardedOn: extra.joined, ...(left ? { leftOn: left, leftReason: extra.reason } : {}),
    }
    db.entities.push(e)
    for (const [svc, fee] of Object.entries(services)) {
      const base = SERVICES[svc] || { name: svc, frequency: 'annual', billing: 'On completion', sla: '', scope: [] }
      db.engagements.push({ id: `g_${id.slice(2)}_${svc}`, entityId: id, service: svc, name: base.name, frequency: base.frequency, fee, billingTerms: base.billing, sla: base.sla, scope: base.scope, start: extra.joined, end: left || null, status: left ? 'ended' : 'active', ...(left ? { endReason: extra.reason } : {}), team: teamFor(e, svc), partnerId: 'u_rajiv', outOfScopeRate: 1500, docChecklist: [], createdAt: e.createdAt })
    }
  }
  // joined this year
  add('e_pinnacle', 'Pinnacle Dental', 'Pinnacle Dental Care LLP', 'LLP', 'Healthcare', 'Bengaluru', 'AAQFP7781K', { itr: 18000, bookkeeping: 8000 }, { joined: back(52), contact: 'Dr. Sneha Rao', phone: '9845077812' })
  add('e_nandi', 'Nandi Organics', 'Nandi Organics', 'Proprietorship', 'Organic food retail', 'Mysuru', 'BKQPN4420M', { itr: 12000, bookkeeping: 6000 }, { joined: back(19), contact: 'Girish Nandi', phone: '9886044201' })
  // left this year (joined in earlier years)
  const earlier = (days) => addDays(fy.start, -days)
  add('e_shakti', 'Shakti Printers', 'Shakti Printers', 'Proprietorship', 'Printing', 'Bengaluru', 'AMTPS9921L', { gst_monthly: 3500, itr: 9000 }, { joined: earlier(640), leftOn: back(120), reason: 'Moved accounting in-house', contact: 'Manjunath S', phone: '9902011345' })
  add('e_bluecafe', 'Blue Ridge Cafe', 'Blue Ridge Cafe', 'Partnership', 'Restaurants', 'Bengaluru', 'AAKFB3312Q', { gst_monthly: 3000, bookkeeping: 5000 }, { joined: earlier(410), leftOn: back(48), reason: 'Business closed', contact: 'Rhea Dsouza', phone: '9731122090' })
}
