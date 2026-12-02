// Demo data for the ERP screens. It all belongs to Sharma Traders, a distributor that also has its own packing unit,
// so every menu can be shown in one set of books. Vouchers go through the real posting engine, and no bank entries are
// added, so the bank reconciliation demo is unchanged. ALL DATA IS FICTIONAL.
import * as L from '../../domain/ledger.js'
import * as T from '../../domain/trade.js'
import * as E from '../../domain/erp.js'
import * as F from '../../domain/finance.js'
import * as R from '../../domain/retail.js'
import { STOCK_KINDS, bomNeeds } from '../../domain/stockdocs.js'
import { runStock, mainPlace } from '../../domain/stock.js'
import { buildVoucher, buildPurchase, buildJournal } from '../../domain/gst.js'
import { P, acc, party, makePoster } from './books-common.js'
import { addDays, addMonths, monthStart, monthEnd, isSunday, fyOf, msOf } from '../../lib/dates.js'

const EID = 'e_sharma'
const A = (code) => `${EID}:${code}`
const IT = (code) => `${EID}:it_${code}`
const MAIN = mainPlace(EID)

export function seedErp(db, { today }) {
  const books = db.books
  for (const id of Object.keys(books.settings)) L.ensureLedgers(books, id, Object.keys(L.SYSTEM_LEDGERS).filter((t) => books.settings[id].inventory || !['grni', 'stock_issue', 'upi_card', 'gst_tcs'].includes(t)))
  const st = books.settings[EID], fy = fyOf(today)
  const firstDay = st.lockedUpTo && st.lockedUpTo >= fy.start ? addDays(st.lockedUpTo, 1) : fy.start
  // n days ago, moved off Sundays and never outside the open period, so it also works early in a financial year
  const D = (n) => { let d = addDays(today, -n); if (isSunday(d)) d = addDays(d, 1); return d < firstDay ? firstDay : d > today ? today : d }
  let tick = 0
  const at = (date, hour = 11) => msOf(date, hour) + 1000 * ++tick // keeps same-day entries in the order they are written
  const post = makePoster(books, 'u_sandeep', 'u_prakash')
  const serial = (key, series, date, width = 3) => { const f = fyOf(date), k = `${EID}|${key}|${f.id}`; books.docCounters[k] = (books.docCounters[k] || 0) + 1; return `${series}/${f.short}/${String(books.docCounters[k]).padStart(width, '0')}` }

  // ───────────── masters ─────────────
  books.locations = [
    { id: MAIN, entityId: EID, name: 'Chickpet godown', type: 'store', address: '14, 2nd Main, Chickpet, Bengaluru', gstin: '', active: true },
    { id: 'loc_peenya', entityId: EID, name: 'Peenya godown', type: 'branch', address: 'Plot 41, Peenya Industrial Area, Bengaluru', gstin: '', active: true },
    { id: 'loc_pack', entityId: EID, name: 'Packing team floor', type: 'floor', address: '', gstin: '', active: true },
  ]
  books.teams = [{ id: 'tm_pack', entityId: EID, name: 'Packing team', lead: 'Manjunath Gowda', members: ['Shilpa R', 'Anand K', 'Roopa M'], placeId: 'loc_pack', active: true }]
  // brand, category, reorder level and minimum price for the items that already exist
  const more = { rice: ['Annadhara', 'Staples', 90, 1510], oil: ['Annadhara', 'Staples', 60, 2050], atta: ['Sharma Gold', 'Staples', 140, 440], sugar: ['Annadhara', 'Staples', 50, 2130], tea: ['Hillfresh', 'Beverages', 25, 3760], deterg: ['Deccan Care', 'Home care', 40, 1790], soap: ['Deccan Care', 'Home care', 35, 2410], dish: ['Deccan Care', 'Home care', 50, 1100] }
  let bar = 8901000100010
  for (const [code, [brand, category, reorder, min]] of Object.entries(more)) { const it = books.items.find((i) => i.id === IT(code)); Object.assign(it, { code: code.toUpperCase(), brand, category, reorder, minRate: P(min), type: 'Trading goods', barcode: String(bar++), active: true }) }
  const item = (code, name, unit, hsn, rate, cost, price, x = {}) => books.items.push({ id: IT(code), entityId: EID, code: code.toUpperCase(), name, unit, hsn, rate, cost: P(cost), price: P(price), opening: { date: st.fys[0].start, qty: 0, value: 0 }, type: 'Trading goods', category: '', brand: '', barcode: String(bar++), active: true, ...x })
  item('pouch', 'Printed pouch 1 kg', 'Nos', '3923', 18, 2.4, 0, { type: 'Packing material', category: 'Packing', reorder: 500 })
  item('ctn', 'Corrugated carton', 'Nos', '4819', 5, 28, 0, { type: 'Packing material', category: 'Packing', reorder: 100 })
  item('wheat', 'Wheat (loose)', 'quintal', '1001', 0, 3400, 0, { type: 'Raw material', category: 'Staples', reorder: 10 })
  item('bran', 'Wheat bran', 'kg', '2302', 0, 22, 26, { type: 'By-product', category: 'Staples' })
  item('gold', 'Sharma Gold sugar', 'pack', '1701', 5, 1160, 1290, { type: 'Finished goods', category: 'Staples', brand: 'Sharma Gold' })
  for (const [code, variant, cost, price] of [['gold1', '1 kg × 25', 1170, 1290], ['gold5', '5 kg × 5', 1130, 1240]]) item(code, `Sharma Gold sugar – ${variant}`, 'pack', '1701', 5, cost, price, { parentId: IT('gold'), variant, type: 'Finished goods', category: 'Staples', brand: 'Sharma Gold', minRate: P(cost + 30), reorder: 5 })
  item('combo', 'Home care combo', 'set', '3402', 18, 4060, 4590, { type: 'Finished goods', category: 'Home care', brand: 'Deccan Care' })

  books.accounts.push(
    party(EID, 'jw1', 'Kaveri Flour Mills', 'sundry_creditors', '29', 'AAKFK7712B', { creditDays: 30 }),
    party(EID, 'mc1', 'Metro Warehousing Systems', 'sundry_creditors', '29', 'AAMCM5521E', { creditDays: 30 }),
    party(EID, 'vr1', 'Vinayaka Storage Racks', 'sundry_creditors', '29', 'AAKFV6620H', { creditDays: 30 }),
    party(EID, 'cj1', 'Nilgiri Tea Traders', 'sundry_debtors', '33', 'AAHFN3390J', { creditDays: 30 }),
    party(EID, 'mk1', 'ShopNest Marketplace', 'sundry_debtors', '29', 'AAYCS8834K', { creditDays: 15 }),
    acc(EID, 'ag1', 'Ravi Kumar (agent)', 'sundry_creditors', [], { partyType: 'vendor', stateCode: '29', gstin: '', creditDays: 30 }),
    acc(EID, 'ag2', 'Commission payable: Suresh Naik', 'current_liabilities'),
    acc(EID, 'ag3', 'Mahesh Commodities (agent)', 'sundry_creditors', [], { partyType: 'vendor', stateCode: '29', gstin: '', creditDays: 30 }),
    acc(EID, 'cwip', 'Cold room (work in progress)', 'fixed_assets'), acc(EID, 'samples', 'Samples and sales promotion', 'indirect_expenses'),
  )
  const find = (code) => books.accounts.find((a) => a.id === A(code))
  for (const [code, x] of Object.entries({
    c1: { creditLimit: P(600000), agentId: 'ag_ravi', email: 'accounts@sriganesh.demo', phone: '9845100201', address: '22, Avenue Road, Bengaluru 560002', priceListId: 'pl_retail' },
    c2: { creditLimit: P(900000), agentId: 'ag_ravi', email: 'purchase@anandsupermart.demo', phone: '9845100202', address: '5, Margosa Road, Malleshwaram, Bengaluru 560003', priceListId: 'pl_super' },
    c3: { creditLimit: P(500000), agentId: 'ag_suresh', email: 'orders@freshmart.demo', phone: '9845100203', address: '118, 11th Main, Jayanagar, Bengaluru 560041', priceListId: 'pl_super' },
    c5: { creditLimit: P(400000), agentId: 'ag_suresh', email: 'stores@hosurretail.demo', phone: '9845100205', address: 'Bagalur Road, Hosur, Tamil Nadu 635109' },
    c6: { creditLimit: P(150000), email: 'vijaygeneral@mail.demo', phone: '9845100206', address: '3, Bull Temple Road, Bengaluru 560019' },
    v1: { email: 'sales@sunrisefoods.demo', phone: '9845100301', address: 'APMC Yard, Yeshwanthpur, Bengaluru', msme: { size: 'medium', activity: 'manufacturer', udyam: 'UDYAM-KR-03-0011223', agreement: true }, bank: { name: 'Canara Bank', acc: '0417201009876', ifsc: 'CNRB0000417' } },
    v2: { email: 'billing@deccanconsumer.demo', phone: '9845100302', address: 'Bommasandra Industrial Area, Bengaluru', msme: { size: 'small', activity: 'manufacturer', udyam: 'UDYAM-KR-03-0044556', agreement: true }, bank: { name: 'HDFC Bank', acc: '50200098761234', ifsc: 'HDFC0000523' } },
    v3: { email: 'accounts@goldengrains.demo', phone: '9845100303', address: 'Mill Road, Krishnagiri, Tamil Nadu', msme: { size: 'small', activity: 'trader', udyam: 'UDYAM-TN-12-0077889', agreement: false }, bank: { name: 'Indian Bank', acc: '671200456123', ifsc: 'IDIB000K123' } },
    v4: { email: 'kaveripack@mail.demo', phone: '9845100304', address: 'Peenya 2nd Stage, Bengaluru', msme: { size: 'micro', activity: 'manufacturer', udyam: 'UDYAM-KR-03-0099887', agreement: false }, bank: { name: 'Karnataka Bank', acc: '1252000100098', ifsc: 'KARB0000125' } },
    jw1: { address: 'Tumakuru Road, Nelamangala', phone: '9845100310' }, cj1: { address: 'Coonoor Road, Ooty', phone: '9845100311' },
  })) { const a = find(code); if (x.bank) Object.assign(x.bank, { changedAt: Date.now() - 200 * 86400000, changedBy: 'u_sandeep', isNew: true }); Object.assign(a, x) }

  const prices = (list) => Object.fromEntries(Object.entries(list).map(([k, v]) => [IT(k), P(v)]))
  books.priceLists = [
    { id: 'pl_retail', entityId: EID, side: 'sales', name: 'Retail stores', from: fy.start, to: '', isDefault: true, active: true, rates: prices({ rice: 1640, oil: 2190, atta: 470, sugar: 2260, tea: 3980, deterg: 1960, soap: 2620, dish: 1210, gold1: 1290, gold5: 1240, combo: 4590 }) },
    { id: 'pl_super', entityId: EID, side: 'sales', name: 'Supermarkets', from: fy.start, to: '', isDefault: false, active: true, rates: prices({ rice: 1605, oil: 2150, atta: 460, sugar: 2215, tea: 3900, deterg: 1920, soap: 2570, dish: 1185, gold1: 1260, gold5: 1215 }) },
    { id: 'pl_buy', entityId: EID, side: 'purchase', name: 'Contract rates', from: fy.start, to: '', isDefault: true, active: true, rates: prices({ rice: 1450, sugar: 2050, pouch: 2.4, ctn: 28, wheat: 3400 }) },
  ]
  const rule = (side, type, code, brand, pct) => ({ id: `pr_${side}_${type}_${code || brand}`, entityId: EID, side, type, ...(code ? { partyId: A(code) } : {}), ...(brand ? { brand } : {}), pct })
  books.priceRules = [rule('sales', 'party', 'c2', '', 1.5), rule('sales', 'brand', '', 'Hillfresh', 0.5), rule('sales', 'party_brand', 'c5', 'Annadhara', 1), rule('purchase', 'party', 'v2', '', 2), rule('purchase', 'brand', '', 'Annadhara', 0.75)]
  books.agents = [
    { id: 'ag_ravi', entityId: EID, name: 'Ravi Kumar', type: 'agent', phone: '9845100401', sides: ['sales'], ledgerId: A('ag1'), active: true },
    { id: 'ag_suresh', entityId: EID, name: 'Suresh Naik', type: 'salesman', phone: '9845100402', sides: ['sales'], ledgerId: A('ag2'), active: true },
    { id: 'ag_mahesh', entityId: EID, name: 'Mahesh Commodities', type: 'agent', phone: '9845100403', sides: ['purchase'], ledgerId: A('ag3'), active: true },
  ]
  const commission = (side, agentId, brand, pct) => ({ id: `cr_${agentId}_${brand || 'all'}`, entityId: EID, side, agentId, brand, pct })
  books.commissionRates = [commission('sales', 'ag_ravi', '', 1), commission('sales', 'ag_ravi', 'Sharma Gold', 1.5), commission('sales', 'ag_suresh', '', 0.5), commission('purchase', 'ag_mahesh', '', 0.25)]
  const bom = (id, code, qty, charges, lines, notes) => ({ id, entityId: EID, itemId: IT(code), qty, charges: P(charges), lines: lines.map(([c, q, wastage]) => ({ itemId: IT(c), qty: q, ...(wastage ? { wastage } : {}) })), byProducts: [], notes, active: true, version: 1, updatedAt: msOf(fy.start, 11), updatedBy: 'u_sandeep' })
  books.boms = [
    bom('bom_gold1', 'gold1', 2, 70, [['sugar', 1], ['pouch', 50, 2], ['ctn', 2]], 'One 50 kg bag makes two packs of 25 × 1 kg'),
    bom('bom_combo', 'combo', 1, 30, [['deterg', 1], ['soap', 1], ['ctn', 1]], 'Festival offer'),
  ]
  books.channels = [{ id: 'ch_shopnest', entityId: EID, name: 'ShopNest Marketplace', feePct: 8, partyId: A('mk1') }]

  // ───────────── helpers ─────────────
  const doc = (kind, date, f, o = {}) => {
    const k = T.DOC_KINDS[kind], lines = E.docLines(books, EID, kind, f)
    const d = { id: `doc_erp_${kind}_${++tick}`, entityId: EID, kind, number: T.nextDocNumber(books, EID, kind, date), status: k.save, partyId: k.noParty ? null : f.partyId, date, validTill: '', notes: f.notes || '', lines, ...T.docTotals(lines), runs: [], createdBy: 'u_meera', createdAt: at(date, 10), ...(k.goods ? { confirmedAt: at(date, 12) } : {}), ...o }
    for (const key of ['agentId', 'neededBy', 'requestedBy', 'vehicle', 'reason', 'refNo']) if (f[key]) d[key] = f[key]
    books.docs.unshift(d)
    return d
  }
  const line = (code, qty, rate) => { const it = books.items.find((i) => i.id === IT(code)); return { itemId: it.id, qty, rate: P(rate), taxRate: it.rate } }
  const pull = (id, qty = {}) => { const s = E.findSource(books, id); return E.openLines(s, E.taken(books, EID)).filter((l) => qty[l.itemId] !== 0 && l.open > 0).map((l) => E.pulledLine(s, l, Math.min(l.open, qty[l.itemId] ?? l.open))) }
  const input = (kind, date, f) => { const { type, form } = E.billInput(books, EID, kind, { date, refDate: date, gstType: 'regular', itc: true, roundOff: true, invoiceNo: E.nextBillNo(books, EID, kind, date), ...f }); return buildVoucher(books, type, { ...form, entityId: EID }) }
  const bill = (kind, date, f, hour = 15) => post(input(kind, date, f), date, hour)
  const waiting = (v, date) => { const j = L.createJournal(books, v, { by: 'u_meera', now: at(date, 16) }); L.submitJournal(books, j.id, { by: 'u_meera', now: at(date, 16) }); j.history = []; return j }
  const stock = (kind, date, body, status = 'posted') => {
    const k = STOCK_KINDS[kind], made = at(date, 13)
    const s = { id: `sd_erp_${kind}_${++tick}`, entityId: EID, kind, number: serial(kind, k.series, date), date, placeId: MAIN, remarks: '', status, createdBy: 'u_meera', createdAt: made, ...(status === 'draft' ? {} : { submittedBy: 'u_meera', submittedAt: made }), ...(status === 'posted' ? { postedBy: k.check ? 'u_prakash' : 'u_meera', postedAt: at(date, 14), ...(k.check ? { approvedBy: 'u_prakash', approvedAt: made } : {}) } : {}), ...body }
    for (const key of ['lines', 'uses', 'returned']) if (s[key]) s[key] = s[key].map((l, i) => ({ ...(key === 'lines' ? { id: `L${i + 1}` } : {}), ...l }))
    books.stockDocs.unshift(s)
    if (status === 'posted' && k.check) { const v = { out: 0, in: 0 }; runStock(books, EID, date, (ev, m, x, value, dir) => { if (ev.docId === s.id && v[dir] != null) v[dir] += value }); s.value = v }
    return s
  }

  // ───────────── buying: requisition → order → goods receipt → bill ─────────────
  const decided = { status: 'approved', submittedBy: 'u_meera', decidedBy: 'u_prakash' }
  const pr1 = doc('preq', D(26), { requestedBy: 'Packing team', neededBy: D(18), lines: [line('pouch', 2000, 2.4), line('ctn', 300, 28)], notes: 'Pouches and cartons for the festival season' }, { ...decided, decidedAt: at(D(25)) })
  const po1 = doc('po', D(24), { partyId: A('v4'), neededBy: D(18), lines: pull(pr1.id) })
  const grn1 = doc('grn', D(19), { partyId: A('v4'), refNo: 'DC-553', vehicle: 'KA-04-AB-7781', lines: pull(po1.id) })
  const bill1 = bill('bill', D(18), { partyId: A('v4'), invoiceNo: 'KP/1187', agentId: 'ag_mahesh', lines: pull(grn1.id) })
  const po2 = doc('po', D(17), { partyId: A('v1'), neededBy: D(10), lines: [line('wheat', 40, 3400)], notes: 'Wheat for milling into Sharma Gold atta' })
  doc('grn', D(15), { partyId: A('v1'), refNo: 'SFP-DC-208', vehicle: 'KA-51-C-4410', lines: pull(po2.id, { [IT('wheat')]: 30 }), notes: '10 quintals still to come' })
  doc('preq', D(3), { requestedBy: 'Store', neededBy: addDays(today, 7), lines: [line('tea', 30, 3600)], notes: 'Below the reorder level' }, { ...decided, decidedAt: at(D(2)) })
  doc('preq', D(1), { requestedBy: 'Packing team', neededBy: addDays(today, 10), lines: [line('pouch', 1500, 2.4), line('ctn', 150, 28)], notes: 'For the next packing run' }, { status: 'submitted', submittedBy: 'u_meera' })
  doc('purchase_rc', D(8), { partyId: A('v4'), reason: 'Goods returned', lines: pull(bill1.id, { [IT('pouch')]: 60, [IT('ctn')]: 0 }), notes: '60 pouches with smudged printing' })
  waiting(input('purchase_dn', D(1), { partyId: A('v4'), against: bill1.id, reason: 'Rate difference', remarks: 'Cartons billed ₹1 above the agreed rate', lines: [{ itemId: IT('ctn'), qty: 1, rate: P(300), taxRate: 5, basis: 300 }] }), D(1))

  // ───────────── job work, production and other stock documents ─────────────
  const jw = stock('jw_out', D(14), { partyId: A('jw1'), process: 'Milling into atta', goodsType: 'inputs', expectId: IT('atta'), vehicle: 'KA-06-D-2290', lines: [{ itemId: IT('wheat'), qty: 20 }] })
  stock('jw_in', D(9), { partyId: A('jw1'), refNo: 'KFM-771', charges: P(1500), uses: [{ challanId: jw.id, lineId: 'L1', itemId: IT('wheat'), qty: 10 }], returned: [], lines: [{ itemId: IT('atta'), qty: 90, share: 90 * P(420) }, { itemId: IT('bran'), qty: 80, share: 80 * P(22) }] })
  const recv = stock('jwi_in', D(13), { partyId: A('cj1'), refNo: 'NTT/DC/88', goodsType: 'inputs', process: 'Packing loose tea', lines: [{ desc: 'Loose tea', unit: 'kg', qty: 200 }] })
  stock('jwi_out', D(5), { partyId: A('cj1'), lines: [{ desc: 'Loose tea (packed)', unit: 'kg', qty: 120, src: { kind: 'jwi_in', id: recv.id, line: 'L1' } }] })

  const need = (id, qty) => bomNeeds(books.boms.find((b) => b.id === id), qty)
  const req = stock('floor_request', D(12), { teamId: 'tm_pack', neededBy: D(11), remarks: 'For 12 packs of Sharma Gold sugar', lines: need('bom_gold1', 12).uses })
  stock('floor_issue', D(11), { teamId: 'tm_pack', toPlaceId: 'loc_pack', lines: req.lines.map((l) => ({ itemId: l.itemId, qty: l.qty, src: { kind: 'floor_request', id: req.id, line: l.id } })) })
  stock('assemble', D(10), { teamId: 'tm_pack', bomId: 'bom_gold1', itemId: IT('gold1'), qty: 10, placeId: 'loc_pack', toPlaceId: MAIN, ...need('bom_gold1', 10) })
  stock('floor_return', D(9), { teamId: 'tm_pack', placeId: 'loc_pack', toPlaceId: MAIN, remarks: 'Sugar left over', lines: [{ itemId: IT('sugar'), qty: 1 }] })
  stock('assemble', D(9), { teamId: 'tm_pack', bomId: 'bom_combo', itemId: IT('combo'), qty: 4, toPlaceId: MAIN, ...need('bom_combo', 4) })
  stock('disassemble', D(4), { bomId: 'bom_combo', itemId: IT('combo'), qty: 1, toPlaceId: MAIN, remarks: 'Offer ended', lines: [{ itemId: IT('deterg'), qty: 1, share: P(1700) }, { itemId: IT('soap'), qty: 1, share: P(2300) }] })
  stock('floor_request', D(1), { teamId: 'tm_pack', neededBy: today, remarks: 'For 6 packs of Sharma Gold sugar', lines: need('bom_gold1', 6).uses })
  stock('transfer', D(2), { toPlaceId: 'loc_peenya', vehicle: 'KA-05-AB-2231', remarks: 'Stock for the Peenya route', lines: [{ itemId: IT('rice'), qty: 20 }, { itemId: IT('dish'), qty: 15 }] })
  stock('rdc', D(25), { partyId: A('c3'), reason: 'Sale on approval', dueOn: addDays(today, -3) > D(25) ? addDays(today, -3) : D(25), lines: [{ itemId: IT('soap'), qty: 3 }], remarks: 'For the new Jayanagar counter' })
  stock('issue', D(1), { reason: 'Free samples or gifts', chargeTo: A('samples'), remarks: 'Samples for the dealer meet', lines: [{ itemId: IT('tea'), qty: 1 }] }, 'submitted')

  // ───────────── selling: order → dispatch → invoice → return ─────────────
  const so1 = doc('so', D(9), { partyId: A('c2'), agentId: 'ag_ravi', refNo: 'ASM-PO-311', neededBy: D(7), lines: [line('gold1', 5, 1260), line('rice', 10, 1605), line('soap', 4, 2570)] })
  const dc1 = doc('dispatch', D(8), { partyId: A('c2'), agentId: 'ag_ravi', vehicle: 'KA-05-AB-2231', lines: pull(so1.id) })
  // van sales have their own number series, so the main series stays in date order
  const inv1 = bill('invoice', D(8), { partyId: A('c2'), invoiceNo: `STV/${fyOf(D(8)).short}/0001`, agentId: 'ag_ravi', refNo: 'ASM-PO-311', lines: pull(dc1.id) }, 16)
  const so2 = doc('so', D(6), { partyId: A('c5'), agentId: 'ag_suresh', neededBy: D(3), lines: [line('oil', 15, 2190), line('tea', 6, 3980)] })
  doc('dispatch', D(4), { partyId: A('c5'), agentId: 'ag_suresh', vehicle: 'KA-05-AB-2231', lines: pull(so2.id, { [IT('oil')]: 10, [IT('tea')]: 0 }) })
  doc('so', D(1), { partyId: A('c1'), agentId: 'ag_ravi', neededBy: addDays(today, 3), lines: [line('deterg', 10, 1960), line('dish', 20, 1210)] })
  doc('sales_rc', D(5), { partyId: A('c2'), reason: 'Short or damaged supply', lines: pull(inv1.id, { [IT('soap')]: 1, [IT('gold1')]: 0, [IT('rice')]: 0 }), notes: 'One carton damaged by water' })
  bill('sales_cn', D(4), { partyId: A('c2'), against: inv1.id, reason: 'Rate difference', remarks: 'Rice rate corrected to the agreed price', lines: [{ accountId: A('sal5'), desc: 'Rate difference on rice', qty: 1, rate: P(500), taxRate: 5 }] })

  // numbers follow the dates, as they would in real use
  for (const list of [books.docs, books.stockDocs]) {
    const groups = {}
    for (const d of list) if (d.entityId === EID) (groups[`${d.kind}|${fyOf(d.date).id}`] ||= []).push(d)
    for (const g of Object.values(groups)) {
      const numbers = g.map((d) => d.number).sort()
      g.sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt).forEach((d, i) => { d.number = numbers[i] })
    }
  }

  // the draft invoice made by the bookkeeping demo becomes one that can be edited on the invoice form
  const draft = books.journals.find((j) => j.entityId === EID && j.type === 'sales' && j.status === 'draft')
  if (draft) { const v = input('invoice', draft.date, { partyId: draft.partyId, lines: E.voucherLines(books, draft) }); Object.assign(draft, { lines: v.lines.map((l) => ({ accountId: l.accountId, ...(l.dr ? { dr: l.dr } : {}), ...(l.cr ? { cr: l.cr } : {}) })), meta: v.meta, ref: v.ref }) }

  // ───────────── counter and marketplace ─────────────
  const counter = (date, hour, rows, mode) => {
    const t = R.counterTotals(books, rows.map(([code, qty]) => ({ itemId: IT(code), qty, rate: R.counterPrice(books.items.find((i) => i.id === IT(code))) })))
    const b = { id: `pb_${++tick}`, entityId: EID, number: serial('pos', 'CS', date, 4), date, at: at(date, hour), by: 'u_meera', lines: t.lines, total: t.payable, payments: { [mode]: t.payable } }
    ;(books.posBills ||= []).push(b)
    return b
  }
  const before = D(1)
  if (before < today) {
    counter(before, 10, [['rice', 1], ['atta', 2]], 'upi'); counter(before, 12, [['deterg', 1]], 'cash'); counter(before, 17, [['gold1', 1], ['dish', 1]], 'card')
    const { input: v, bills } = R.buildCounterDay(books, EID, before)
    const j = post(v, before, 18)
    for (const b of bills) b.journalId = j.id
  }
  counter(today, 10, [['atta', 1], ['oil', 1]], 'cash'); counter(today, 11, [['rice', 2]], 'upi')
  const order = (number, date, stateCode, code, qty) => { const it = books.items.find((i) => i.id === IT(code)); const o = { id: `eo_${number}`, entityId: EID, channelId: 'ch_shopnest', number, date, stateCode, lines: [{ itemId: it.id, qty, rate: R.counterPrice(it), taxRate: it.rate }], addedBy: 'u_meera', addedAt: at(date, 9) }; (books.ecomOrders ||= []).push(o); return o }
  const sold = [order('SN-70411', D(7), '33', 'tea', 1), order('SN-70426', D(6), '29', 'gold1', 1)]
  for (const o of sold) { o.invoiceNo = serial('ecom', 'EC', o.date, 4); o.journalId = post(R.buildOrderInvoice(books, EID, o), o.date, 17).id }
  order('SN-70502', D(2), '27', 'soap', 1); order('SN-70518', D(1), '29', 'atta', 3)

  // ───────────── finance ─────────────
  // an old unpaid bill, so the 180-day check (rule 37) has something to show; needs a day in an open year
  const old = addDays(today, -200)
  if (old >= fy.start) {
    const lock = st.lockedUpTo; st.lockedUpTo = null
    post(buildPurchase(books, { entityId: EID, partyId: A('vr1'), date: isSunday(old) ? addDays(old, 1) : old, invoiceNo: 'VSR/042', narration: 'Godown pallets (payment held: quality dispute)', lines: [{ accountId: A('repairs'), taxable: P(24000), rate: 18 }] }), old, 12)
    st.lockedUpTo = lock
  }
  const end = monthEnd(addMonths(monthStart(today), -1))
  if (end >= firstDay) post(buildJournal(books, { entityId: EID, date: end, narration: 'Provision for electricity used but not yet billed', lines: [{ accountId: A('elec'), dr: P(4260), cr: 0 }, { accountId: A('prov'), dr: 0, cr: P(4260) }], meta: { autoReverse: addDays(end, 1) } }), end, 18)
  const pdc = (dir, code, chequeNo, amount, on, chequeDate, x) => ({ id: `pdc_${chequeNo}`, entityId: EID, dir, partyId: A(code), chequeNo, amount: P(amount), on, chequeDate, bank: '', bankId: '', notes: '', alloc: [], createdBy: 'u_meera', createdAt: msOf(on, 11), ...x })
  books.pdcs = [
    pdc('in', 'c1', '004512', 45000, addDays(today, -20), today, { bank: 'Canara Bank, Avenue Road' }),
    pdc('in', 'c6', '778120', 30000, addDays(today, -6), addDays(today, 20), { bank: 'Union Bank, Basavanagudi' }),
    pdc('in', 'c5', '100934', 25000, addDays(today, -130), addDays(today, -100), { bank: 'Indian Bank, Hosur', notes: 'Asked for a new cheque' }),
    pdc('out', 'v1', '400981', 60000, addDays(today, -4), addDays(today, 10), { bankId: A('bank') }),
  ]
  const call = (code, days, mode, note, x = {}) => ({ id: `fu_${code}_${days}`, entityId: EID, partyId: A(code), at: msOf(addDays(today, -days), 15), on: addDays(today, -days), by: 'u_meera', mode, note, promiseDate: '', promiseAmt: 0, nextOn: '', ...x })
  books.followUps = [
    call('c6', 2, 'Call', 'Will pay part this week and the rest by cheque', { promiseDate: addDays(today, 4), promiseAmt: P(20000), nextOn: addDays(today, 4) }),
    call('c2', 5, 'Email', 'Statement sent. Their accounts team is checking it', { nextOn: today }),
    call('c6', 16, 'Visit', 'Asked for one more week'),
  ]
  const dues = F.paymentDues(books, EID, today).filter((d) => d.party.bank && d.payable > 0).slice(0, 2)
  if (dues.length) books.paymentRuns = [{ id: 'run_1', entityId: EID, number: serial('run', 'PAY', today), bankId: A('bank'), date: today, lines: dues.map((d) => ({ billId: d.j.id, partyId: d.party.id, amount: d.payable, invoiceNo: d.invoiceNo || d.number })), total: dues.reduce((t, d) => t + d.payable, 0), status: 'submitted', createdBy: 'u_meera', createdAt: at(today, 10) }]
  books.milestones = [{
    id: 'ms_1', entityId: EID, number: serial('milestone', 'PM', today), title: 'Cold room at Chickpet godown', partyId: A('mc1'), ledgerId: A('cwip'), value: P(600000), taxRate: 18, createdBy: 'u_sandeep', createdAt: msOf(addDays(today, -40), 11),
    steps: [
      { id: 'S1', name: 'Panels and insulation', pct: 40, dueOn: addDays(today, -10), amount: P(240000), doneOn: addDays(today, -8), doneBy: 'u_meera', note: 'Installed and checked on site', certifiedBy: 'u_prakash', certifiedAt: msOf(addDays(today, -7), 12) },
      { id: 'S2', name: 'Cooling unit', pct: 40, dueOn: addDays(today, 5), amount: P(240000), doneOn: addDays(today, -1), doneBy: 'u_meera', note: 'Unit fitted, test run completed' },
      { id: 'S3', name: 'Final testing and handover', pct: 20, dueOn: addDays(today, 25), amount: P(120000) },
    ],
  }]
}
