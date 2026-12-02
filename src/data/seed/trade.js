// Sales/purchase documents outside the ledger: estimates, purchase orders, recurring templates, credit terms
// and one stock adjustment. ALL DATA IS FICTIONAL.
import { addDays, addMonths, monthStart, isSunday, msOf, fyOf } from '../../lib/dates.js'
import { docTotals } from '../../domain/trade.js'

const wd = (d) => (isSunday(d) ? addDays(d, 1) : d)

export function seedTrade(db, { today }) {
  const books = db.books
  books.docs = []; books.stockDocs = []; books.docCounters = {}
  const short = (date) => { const y = Number(date.slice(5, 7)) >= 4 ? Number(date.slice(0, 4)) : Number(date.slice(0, 4)) - 1; return `${String(y).slice(2)}-${String(y + 1).slice(2)}` }
  const num = (eid, kind, series, date) => { const k = `${eid}|${kind}|${fyOf(date).id}`; books.docCounters[k] = (books.docCounters[k] || 0) + 1; return `${series}/${short(date)}/${String(books.docCounters[k]).padStart(3, '0')}` }
  const doc = (eid, kind, series, date, partyCode, lines, extra = {}) => {
    const l = lines.map(([itemId, desc, qty, rate, taxRate], i) => ({ id: `L${i + 1}`, itemId: itemId ? `${eid}:it_${itemId}` : '', desc, qty, rate: rate * 100, taxRate }))
    const d = { id: `doc_${eid.slice(2)}_${books.docs.length + 1}`, entityId: eid, kind, number: num(eid, kind, series, date), partyId: `${eid}:${partyCode}`, date, validTill: kind === 'estimate' ? addDays(date, 15) : '', notes: '', lines: l, ...docTotals(l), createdBy: extra.by || 'u_sandeep', createdAt: msOf(date, 11), runs: [], status: 'draft', ...extra }
    books.docs.push(d); return d
  }
  // credit terms (default 30)
  const terms = { 'e_sharma:c1': 15, 'e_sharma:c2': 30, 'e_sharma:c5': 45, 'e_sharma:v1': 21, 'e_sharma:v2': 30, 'e_bluepeak:k1': 30, 'e_bluepeak:k3': 45, 'e_bluepeak:x1': 60 }
  for (const a of books.accounts) if (a.partyType) a.creditDays = terms[a.id] ?? 30

  // Sharma Traders — trading business with inventory
  doc('e_sharma', 'estimate', 'EST', wd(addDays(today, -9)), 'c3', [['rice', '', 40, 1620, 5], ['oil', '', 20, 2170, 5], ['atta', '', 60, 465, 5]], { status: 'accepted', notes: 'Bulk order for store re-opening' })
  doc('e_sharma', 'estimate', 'EST', wd(addDays(today, -4)), 'c6', [['soap', '', 15, 2600, 18], ['deterg', '', 12, 1940, 18]], { status: 'sent' })
  doc('e_sharma', 'estimate', 'EST', wd(addDays(today, -30)), 'c4', [['sugar', '', 25, 2240, 5]], { status: 'sent', validTill: addDays(today, -15) })
  doc('e_sharma', 'po', 'PO', wd(addDays(today, -6)), 'v1', [['rice', '', 120, 1440, 5], ['sugar', '', 40, 2040, 5]], { status: 'sent', notes: 'Delivery to Chickpet godown' })
  doc('e_sharma', 'po', 'PO', wd(addDays(today, -2)), 'v2', [['dish', '', 60, 1040, 18]], { status: 'draft' })
  // Bluepeak Software — services company, monthly retainer billed through a recurring template
  const next = monthStart(addMonths(monthStart(today), 1))
  doc('e_bluepeak', 'recurring', 'REC', monthStart(addMonths(monthStart(today), -2)), 'k4', [['', 'Platform subscription — monthly', 1, 185000, 18]], { status: 'active', frequency: 'monthly', nextDate: next, endDate: '', by: 'u_sandeep', runs: [] })
  doc('e_bluepeak', 'recurring', 'REC', monthStart(addMonths(monthStart(today), -4)), 'k1', [['', 'Annual maintenance & support — quarterly', 1, 420000, 18]], { status: 'paused', frequency: 'quarterly', nextDate: monthStart(addMonths(monthStart(today), 2)), endDate: '' })
  doc('e_bluepeak', 'estimate', 'EST', wd(addDays(today, -3)), 'k2', [['', 'Data migration & analytics dashboard (fixed fee)', 1, 640000, 18], ['', 'Training — 2 days onsite', 2, 45000, 18]], { status: 'sent', by: 'u_prakash' })

  // one recorded physical-count shortage at Sharma
  const on = wd(addDays(today, -12))
  if (fyOf(on).id === fyOf(today).id && on > (books.settings.e_sharma.lockedUpTo || '')) {
    books.stockDocs.push({ id: 'sd_sharma_adj1', entityId: 'e_sharma', kind: 'adjust', number: `ADJ/${short(on)}/001`, date: on, placeId: 'e_sharma:main', status: 'posted', reason: 'Damaged', remarks: '4 bags damaged by water seepage, found at the physical count', lines: [{ id: 'L1', itemId: 'e_sharma:it_atta', qty: -4 }], createdBy: 'u_sandeep', createdAt: msOf(on, 16), submittedBy: 'u_sandeep', submittedAt: msOf(on, 16, 5), approvedBy: 'u_prakash', approvedAt: msOf(on, 17), postedBy: 'u_prakash', postedAt: msOf(on, 17) })
    books.docCounters[`e_sharma|adjust|${fyOf(on).id}`] = 1
  }
}
