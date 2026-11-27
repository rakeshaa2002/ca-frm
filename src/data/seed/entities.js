// Client entities (each is its own legal entity / book) and engagements. ALL DATA IS FICTIONAL.
import { makeGstin } from '../../lib/validate.js'
import { addDays, dateOf } from '../../lib/dates.js'
import { SERVICES } from '../templates.js'

export const TEAMS = {
  taxA: { preparer: 'u_meera', senior: 'u_prakash', manager: 'u_arun', approver: 'u_sunita' },
  taxB: { preparer: 'u_sandeep', senior: 'u_prakash', manager: 'u_arun', approver: 'u_sunita' },
  taxP: { preparer: 'u_meera', senior: 'u_prakash', manager: 'u_arun', approver: 'u_rajiv' },
  roc: { preparer: 'u_fatima', senior: 'u_vikram', manager: 'u_deepa', approver: 'u_sunita' },
  audit: { preparer: 'u_karthik', senior: 'u_vikram', manager: 'u_deepa', approver: 'u_sunita' },
  books: { preparer: 'u_sandeep', senior: 'u_prakash', manager: 'u_arun', approver: 'u_rajiv' },
}
// service → team key used for its work
const SERVICE_TEAM = { gst_monthly: 'tax', tds: 'tax', itr: 'tax', payroll: 'tax', bookkeeping: 'books', roc_annual: 'roc', llp_annual: 'roc', stat_audit: 'audit', vcfo: 'tax', llp_registration: 'roc' }

const E = (id, legalName, tradeName, type, industry, city, stateCode, pan, o) => ({ id, legalName, tradeName, type, industry, city, stateCode, pan, ...o })
const RAW = [
  E('e_sharma', 'Sharma Traders', 'Sharma Traders', 'Proprietorship', 'FMCG distribution', 'Bengaluru', '29', 'AQWPS4821K', { gst: 'monthly', tan: 'BLRS08214D', turnoverCr: 4.2, flags: { employees: true, advanceTax: true, taxAudit: true }, partnerId: 'u_rajiv', since: 6, booksEnabled: true, services: { gst_monthly: 4000, bookkeeping: 10000, itr: 15000, tds: 6000 }, teams: { tax: 'taxA', books: 'books' }, contact: ['Vinod Sharma', 'Proprietor', '9845012345', 'vinod@sharmatraders.demo', true], address: '14, 2nd Main, Chickpet, Bengaluru 560053', bank: ['HDFC Bank', '50200012345678', 'HDFC0001234'], people: [['Vinod Sharma', 'Proprietor', 'Class 3', 140]] }),
  E('e_bluepeak', 'Bluepeak Software Private Limited', 'Bluepeak Software', 'Pvt Ltd', 'IT services & SaaS', 'Bengaluru', '29', 'AAJCB6123M', { gst: 'monthly', tan: 'BLRB04417G', cin: 'U72200KA2016PTC094512', turnoverCr: 7.8, flags: { employees: true, advanceTax: true, pfEsi: true }, partnerId: 'u_rajiv', since: 8, booksEnabled: true, services: { gst_monthly: 6500, bookkeeping: 18000, tds: 9000, roc_annual: 35000, stat_audit: 180000, itr: 25000, payroll: 6000 }, teams: { tax: 'taxA', books: 'books', roc: 'roc', audit: 'audit' }, contact: ['Vivek Bhat', 'CFO', '9880044321', 'vivek@bluepeak.demo', true], address: '3rd Floor, Embassy Tech Square, Outer Ring Road, Bengaluru 560103', bank: ['ICICI Bank', '000405123456', 'ICIC0000004'], people: [['Vivek Bhat', 'Director', 'Class 3', 420, '08812345'], ['Ananya Rao', 'Director', 'Class 3', 26, '08812346']] }),
  E('e_sundaram', 'Sundaram Textiles Private Limited', 'Sundaram Textiles', 'Pvt Ltd', 'Textile manufacturing', 'Coimbatore', '33', 'AAFCS2210L', { gst: 'monthly', tan: 'CMBS04471F', cin: 'U17111TN2009PTC071234', turnoverCr: 38, flags: { employees: true, advanceTax: true, pfEsi: true }, partnerId: 'u_sunita', since: 12, booksEnabled: true, services: { gst_monthly: 8000, tds: 9000, roc_annual: 45000, stat_audit: 240000, itr: 30000, payroll: 8000 }, teams: { tax: 'taxB', roc: 'roc', audit: 'audit', books: 'books' }, contact: ['Ramesh Sundaram', 'Managing Director', '9843022110', 'ramesh@sundaramtex.demo', true], address: 'SF 112, Avinashi Road, Coimbatore 641014', bank: ['Indian Bank', '6712345678', 'IDIB000C012'], people: [['Ramesh Sundaram', 'Managing Director', 'Class 3', -9, '02456789'], ['Kavitha Sundaram', 'Director', 'Class 3', 310, '02456790']] }),
  E('e_kavya', 'Kavya Pharma LLP', 'Kavya Pharma', 'LLP', 'Pharmaceutical distribution', 'Hyderabad', '36', 'AAQFK3349H', { gst: 'monthly', tan: 'HYDK02214B', llpin: 'AAH-4821', turnoverCr: 3.1, flags: { employees: true, advanceTax: true, taxAudit: true }, partnerId: 'u_sunita', since: 5, services: { gst_monthly: 5000, tds: 6000, llp_annual: 18000, itr: 20000 }, teams: { tax: 'taxA', roc: 'roc' }, contact: ['Suresh Reddy', 'Designated Partner', '9849033445', 'suresh@kavyapharma.demo', true], address: 'Plot 22, Kukatpally Industrial Estate, Hyderabad 500072', bank: ['Axis Bank', '917020045612345', 'UTIB0000123'], people: [['Suresh Reddy', 'Designated Partner', 'Class 3', -3, '07123456'], ['Anjali Reddy', 'Designated Partner', 'Class 3', 200, '07123457']] }),
  E('e_greenfield', 'Greenfield Agro Foods Limited', 'Greenfield Agro Foods', 'Public Ltd', 'Food processing', 'Chennai', '33', 'AABCG1187E', { gst: 'monthly', tan: 'CHEG01120A', cin: 'L15400TN2004PLC052341', turnoverCr: 120, flags: { employees: true, advanceTax: true, pfEsi: true }, partnerId: 'u_sunita', since: 9, services: { stat_audit: 540000, gst_monthly: 12000, tds: 12000, roc_annual: 60000, itr: 45000 }, teams: { tax: 'taxB', roc: 'roc', audit: 'audit' }, contact: ['Balaji Natarajan', 'CFO', '9840055667', 'balaji@greenfieldagro.demo', true], address: '88, Industrial Estate, Guindy, Chennai 600032', bank: ['State Bank of India', '30987654321', 'SBIN0001234'], people: [['Balaji Natarajan', 'Whole-time Director', 'Class 3', 88, '03344556'], ['Revathi Balaji', 'Director', 'Class 3', 190, '03344557']] }),
  E('e_nova', 'Nova Fintech Private Limited', 'Nova Fintech', 'Pvt Ltd', 'Fintech (payments)', 'Bengaluru', '29', 'AAICN5531P', { gst: 'monthly', tan: 'BLRN07731K', cin: 'U66190KA2025PTC201117', turnoverCr: 1.6, flags: { employees: true, advanceTax: true }, partnerId: 'u_rajiv', since: 0, services: { gst_monthly: 5000, roc_annual: 30000, vcfo: 45000, tds: 6000 }, teams: { tax: 'taxB', roc: 'roc' }, approverOverride: 'u_rajiv', contact: ['Siddharth Jain', 'Co-founder & CEO', '9886077889', 'sid@novafintech.demo', true], address: '201, 80 Feet Road, Koramangala, Bengaluru 560034', bank: ['Kotak Mahindra Bank', '4412345678', 'KKBK0000431'], people: [['Siddharth Jain', 'Director', 'Class 3', 600, '10011223'], ['Meghna Iyer', 'Director', 'Class 3', 600, '10011224']], sourceLead: 'l_nova' }),
  E('e_mehta', 'Mehta & Sons Traders', 'Mehta & Sons', 'Partnership', 'Hardware trading', 'Mumbai', '27', 'AAPFM8862D', { gst: 'monthly', tan: 'MUMM18823C', turnoverCr: 9.5, flags: { employees: true, advanceTax: true, taxAudit: true }, partnerId: 'u_rajiv', since: 4, services: { gst_monthly: 5000, itr: 35000, tds: 6000 }, teams: { tax: 'taxA' }, contact: ['Hitesh Mehta', 'Managing Partner', '9820088990', 'hitesh@mehtasons.demo', false], address: '12, Lohar Chawl, Kalbadevi, Mumbai 400002', bank: ['Bank of Baroda', '04220200001234', 'BARB0KALBAD'], people: [['Hitesh Mehta', 'Partner', 'Class 3', 75], ['Jignesh Mehta', 'Partner', 'Class 3', 75]] }),
  E('e_anita', 'Dr. Anita Desai', 'Dr. Anita Desai', 'Individual', 'Medical practice', 'Bengaluru', '29', 'AGHPD3376B', { gst: null, turnoverCr: 0.9, flags: { advanceTax: true }, partnerId: 'u_rajiv', since: 7, services: { itr: 18000 }, teams: { tax: 'taxP' }, contact: ['Anita Desai', 'Self', '9886011223', 'anita.desai@mail.demo', true], address: '7, 10th Cross, Jayanagar 4th Block, Bengaluru 560011', bank: ['HDFC Bank', '50100098765432', 'HDFC0000561'], people: [] }),
  E('e_zenith', 'Zenith Education Trust', 'Zenith Education Trust', 'Trust', 'Education', 'Coimbatore', '33', 'AAATZ4410N', { gst: null, tan: 'CMBZ01994H', turnoverCr: 2.4, flags: { employees: true }, partnerId: 'u_sunita', since: 10, services: { stat_audit: 120000, tds: 6000, itr: 15000 }, teams: { tax: 'taxB', audit: 'audit' }, contact: ['Dr. K. Venkatesan', 'Managing Trustee', '9842066778', 'trustee@zenithedu.demo', true], address: 'Saibaba Colony, Coimbatore 641011', bank: ['Canara Bank', '1234101009876', 'CNRB0001234'], people: [] }),
  E('e_coastal', 'Coastal Cashew Exports', 'Coastal Cashew', 'Partnership', 'Cashew processing & export', 'Mangaluru', '29', 'AAHFC9023G', { gst: 'qrmp', tan: 'MLRC02281E', turnoverCr: 4.4, flags: { employees: true, taxAudit: true }, partnerId: 'u_rajiv', since: 3, services: { gst_monthly: 3000, tds: 5000, itr: 25000 }, teams: { tax: 'taxA' }, contact: ['Lawrence D’Souza', 'Partner', '9844099001', 'lawrence@coastalcashew.demo', true], address: 'Baikampady Industrial Area, Mangaluru 575011', bank: ['Karnataka Bank', '1252000100045601', 'KARB0000125'], people: [['Lawrence D’Souza', 'Partner', 'Class 3', 160]] }),
  E('e_rao', 'Rao Hospitality Private Limited', 'Rao Hospitality', 'Pvt Ltd', 'Hotels & restaurants', 'Hyderabad', '36', 'AADCR6640J', { gst: 'monthly', tan: 'HYDR04492L', cin: 'U55101TG2012PTC081234', turnoverCr: 11, flags: { employees: true, advanceTax: true, pfEsi: true }, partnerId: 'u_sunita', since: 6, services: { gst_monthly: 6000, tds: 7000, roc_annual: 30000, itr: 25000 }, teams: { tax: 'taxB', roc: 'roc' }, contact: ['Srinivas Rao', 'Director', '9849077665', 'srinivas@raohospitality.demo', true], address: 'Road No. 12, Banjara Hills, Hyderabad 500034', bank: ['HDFC Bank', '50200045678123', 'HDFC0000079'], people: [['Srinivas Rao', 'Director', 'Class 3', 230, '05566778'], ['Padma Rao', 'Director', 'Class 3', 230, '05566779']] }),
  E('e_aarav', 'Aarav Infra Developers LLP', 'Aarav Infra', 'LLP', 'Real estate development', 'Bengaluru', '29', 'ABCFA2287R', { gst: 'monthly', tan: 'BLRA09934M', llpin: 'AAN-1172', turnoverCr: 14, flags: { employees: true, taxAudit: true, advanceTax: true }, partnerId: 'u_rajiv', since: 2, services: { gst_monthly: 7000, tds: 8000, llp_annual: 20000, itr: 30000 }, teams: { tax: 'taxA', roc: 'roc' }, contact: ['Aarav Shetty', 'Designated Partner', '9845066554', 'aarav@aaravinfra.demo', true], address: '45, Sarjapur Road, Bengaluru 560035', bank: ['Axis Bank', '918020034567890', 'UTIB0000009'], people: [['Aarav Shetty', 'Designated Partner', 'Class 3', 400], ['Divya Shetty', 'Designated Partner', 'Class 3', 400]] }),
  E('e_orbit', 'Orbit Logistics LLP', 'Orbit Logistics', 'LLP', 'Logistics', 'Chennai', '33', 'AAEFO5512T', { gst: 'monthly', tan: 'CHEO03341N', llpin: 'AAK-9054', turnoverCr: 6.2, flags: { employees: true, taxAudit: true }, partnerId: 'u_sunita', since: 4, services: { gst_monthly: 5500, tds: 6000, llp_annual: 18000 }, teams: { tax: 'taxB', roc: 'roc' }, contact: ['Tarun Gupta', 'Designated Partner', '9840011220', 'tarun@orbitlogistics.demo', true], address: 'Ennore High Road, Chennai 600057', bank: ['ICICI Bank', '602705012345', 'ICIC0006027'], people: [['Tarun Gupta', 'Designated Partner', 'Class 3', 52], ['Ishaan Gupta', 'Designated Partner', 'Class 3', 300]] }),
  E('e_lakshmi', 'Lakshmi Jewellers', 'Lakshmi Jewellers', 'Proprietorship', 'Jewellery retail', 'Mysuru', '29', 'BNZPL4475C', { gst: 'monthly', turnoverCr: 8.8, flags: { taxAudit: true, advanceTax: true }, partnerId: 'u_rajiv', since: 5, services: { gst_monthly: 4500, itr: 20000 }, teams: { tax: 'taxA' }, contact: ['K. Lakshmi Narayan', 'Proprietor', '9845033221', 'lakshmi@lakshmijewellers.demo', true], address: 'Sayyaji Rao Road, Mysuru 570001', bank: ['Canara Bank', '0412101012345', 'CNRB0000412'], people: [['K. Lakshmi Narayan', 'Proprietor', 'Class 3', 12]] }),
]

export function buildEntities(today) {
  const y = Number(today.slice(0, 4))
  const ents = RAW.map((r) => {
    const gstins = r.gst ? [{ gstin: makeGstin(r.stateCode, r.pan, '1'), stateCode: r.stateCode, frequency: r.gst, primary: true, regDate: dateOf(y - Math.max(1, r.since), 7, 1) }] : []
    const [cname, desig, phone, email, wa] = r.contact
    const contacts = [{ id: `ct_${r.id.slice(2)}_1`, name: cname, designation: desig, phone, email, primary: true, whatsappConsent: { given: wa, at: wa ? Date.now() - 300 * 86400000 : null, optedOutAt: wa ? null : Date.now() - 40 * 86400000 }, emailConsent: true }]
    const vault = [{ id: `v_${r.id}_it`, portal: 'Income-tax e-filing', username: r.pan, secret: `It@${r.pan.slice(5, 9)}#k`, rotateDue: false }]
    if (gstins.length) vault.push({ id: `v_${r.id}_gst`, portal: 'GST portal', username: `${r.tradeName.toLowerCase().replace(/[^a-z]/g, '').slice(0, 10)}_gst`, secret: `Gst#${r.pan.slice(5, 9)}x`, rotateDue: false })
    if (r.tan) vault.push({ id: `v_${r.id}_traces`, portal: 'TRACES', username: r.tan, secret: `Trc!${r.tan.slice(4, 8)}`, rotateDue: false })
    if (r.cin || r.llpin) vault.push({ id: `v_${r.id}_mca`, portal: 'MCA V3', username: `${r.tradeName.split(' ')[0].toLowerCase()}@mca`, secret: `Mca$${r.pan.slice(5, 9)}`, rotateDue: false })
    if (r.flags?.pfEsi) vault.push({ id: `v_${r.id}_epfo`, portal: 'EPFO employer', username: `KN/BNG/${r.pan.slice(5, 9)}`, secret: `Pf@${r.pan.slice(5, 9)}z`, rotateDue: false })
    const dscs = (r.people || []).map(([holder, role, cls, days, din], i) => ({ id: `dsc_${r.id}_${i}`, holder, role, din: din || null, cls, expiresOn: addDays(today, days), custodian: r.teams.roc ? TEAMS.roc.preparer : TEAMS[r.teams.tax].preparer, token: `EM-${7000 + ((r.pan.charCodeAt(5) * 31 + i * 17) % 2999)}` }))
    return {
      id: r.id, legalName: r.legalName, tradeName: r.tradeName, type: r.type, industry: r.industry, pan: r.pan, gstins,
      cin: r.cin || '', llpin: r.llpin || '', tan: r.tan || '', address: r.address, city: r.city, stateCode: r.stateCode,
      branchId: r.stateCode === '33' ? 'br_che' : 'br_blr', status: 'active', partnerId: r.partnerId, since: y - r.since,
      turnoverCr: r.turnoverCr, flags: r.flags || {}, contacts, vault, dscs, banks: [{ bank: r.bank[0], acc: r.bank[1], ifsc: r.bank[2] }],
      directors: (r.people || []).filter((p) => p[4]).map(([name, role, , , din]) => ({ name, designation: role, din })),
      booksEnabled: !!r.booksEnabled, services: Object.keys(r.services), sourceLeadId: r.sourceLead || null, fyStart: 4, createdAt: Date.now() - r.since * 365 * 86400000,
    }
  })
  const firm = {
    id: 'e_firm', legalName: 'Iyer & Menon Associates', tradeName: 'Iyer & Menon Associates (firm)', type: 'Partnership', industry: 'Chartered Accountants', pan: 'AAGFI3360K',
    gstins: [{ gstin: makeGstin('29', 'AAGFI3360K', '1'), stateCode: '29', frequency: 'monthly', primary: true }], cin: '', llpin: '', tan: 'BLRI05522P', address: 'Level 4, Brigade Arcade, MG Road, Bengaluru 560001',
    city: 'Bengaluru', stateCode: '29', branchId: 'br_blr', status: 'active', partnerId: 'u_rajiv', since: y - 17, turnoverCr: 1.4, flags: { employees: true }, contacts: [], vault: [], dscs: [], banks: [{ bank: 'Canara Bank', acc: '0792201004455', ifsc: 'CNRB0000792' }], directors: [], booksEnabled: true, services: [], isFirm: true,
  }
  return { entities: ents, firmEntity: firm }
}

export function teamFor(entity, service) {
  const r = RAW.find((x) => x.id === entity.id)
  const key = SERVICE_TEAM[service] || 'tax'
  const t = { ...(TEAMS[r?.teams?.[key]] || TEAMS[r?.teams?.tax] || TEAMS.taxA) }
  if (r?.approverOverride) t.approver = r.approverOverride
  return t
}
export function buildEngagements(entities, today) {
  const out = []
  for (const e of entities) {
    const r = RAW.find((x) => x.id === e.id)
    for (const [svc, fee] of Object.entries(r.services)) {
      const base = SERVICES[svc] || { name: svc === 'llp_annual' ? 'LLP annual compliance' : svc === 'payroll' ? 'Payroll compliance (PF/ESI/PT)' : svc, frequency: svc === 'payroll' ? 'monthly' : 'annual', billing: 'On filing', sla: 'Within statutory time', scope: [] }
      out.push({
        id: `g_${e.id.slice(2)}_${svc}`, entityId: e.id, service: svc, name: base.name, frequency: base.frequency, fee, billingTerms: base.billing, sla: base.sla,
        scope: base.scope, start: dateOf(e.since, 4, 1), end: null, status: 'active', team: teamFor(e, svc), partnerId: e.partnerId,
        outOfScopeRate: 1500, docChecklist: [], createdAt: e.createdAt,
      })
    }
  }
  return out
}
// Which compliance categories a client has engaged the firm for.
export function coversCategory(entity, category) {
  const s = entity.services
  if (category === 'GST') return s.includes('gst_monthly')
  if (category === 'TDS') return s.includes('tds')
  if (category === 'Income Tax') return s.includes('itr') || (entity.type === 'Trust' && s.includes('stat_audit'))
  if (category === 'ROC') return s.includes('roc_annual')
  if (category === 'LLP') return s.includes('llp_annual')
  if (category === 'PF/ESI' || category === 'Professional Tax') return s.includes('payroll')
  return false
}
