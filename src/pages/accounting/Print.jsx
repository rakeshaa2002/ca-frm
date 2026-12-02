// Printed documents (invoices, notes, orders, challans). The page shown on screen is the page that prints. Printed
// documents must show full GSTINs, so printing and emailing are written to the audit log.
import { Printer, Mail } from 'lucide-react'
import { Button, Modal } from '../../components/ui.jsx'
import { useApi, useRun } from '../../store/hooks.js'
import { entityOf } from '../../state/selectors.js'
import { DOC_KINDS, calcLine } from '../../domain/trade.js'
import { BILL_KINDS, billKindOf, voucherLines } from '../../domain/erp.js'
import { STOCK_KINDS, jobWorkDue } from '../../domain/stockdocs.js'
import { splitTax } from '../../domain/gst.js'
import { placeName, qtyText } from '../../domain/stock.js'
import { stateName } from '../../lib/validate.js'
import { amtP } from '../../lib/format.js'
import { fmtDate } from '../../lib/dates.js'
import { useBooks } from './useBooks.js'

const ONES = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen']
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']
function words(n) {
  if (n < 20) return ONES[n]
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? `-${ONES[n % 10]}` : '')
  for (const [size, name] of [[1e7, 'crore'], [1e5, 'lakh'], [1000, 'thousand'], [100, 'hundred']]) if (n >= size) return [words(Math.floor(n / size)), name, words(n % size)].filter(Boolean).join(' ')
  return ''
}
export function inWords(paise) {
  const rupees = Math.floor(Math.abs(paise) / 100), p = Math.abs(paise) % 100
  const text = `${words(rupees) || 'zero'} rupees${p ? ` and ${words(p)} paise` : ''} only`
  return text[0].toUpperCase() + text.slice(1)
}

const VOUCHER_TITLE = { invoice: 'Tax invoice', sales_cn: 'Credit note', sales_dn: 'Debit note', sales_return: 'Credit note (goods returned)', bill: 'Purchase bill entry', purchase_cn: 'Purchase credit note', purchase_dn: 'Debit note', purchase_return: 'Debit note (goods returned)' }
const CHALLAN = { dispatch: 'Delivery challan', sales_rc: 'Sales return challan', purchase_rc: 'Delivery challan (purchase return)', rdc: 'Returnable delivery challan', transfer: 'Delivery challan (stock transfer)', jw_out: 'Delivery challan (job work)', jwi_out: 'Delivery challan (job work goods returned)' }

// One shape for every kind of document. `x` is a document, a stock document or a voucher.
export function paperOf(books, eid, x) {
  const item = (id) => books.items.find((i) => i.id === id), acc = (id) => books.accounts.find((a) => a.id === id)
  const own = books.settings[eid].stateCode
  const rows = (lines, inclusive) => lines.map((l) => { const it = item(l.itemId), c = calcLine(l, { inclusive }); return { name: it?.name || acc(l.accountId)?.name || l.desc || '', desc: it || acc(l.accountId) ? l.desc || '' : '', hsn: it?.hsn || '', qty: l.qty, unit: it?.unit || l.unit || '', rate: l.rate || 0, disc: l.discPct || 0, taxRate: l.taxRate || 0, taxable: c.taxable, tax: c.tax } })
  if (x.type) { // a voucher: documents and stock documents have a `kind` instead
    const g = x.meta.gst, kind = billKindOf(x), note = books.journals.find((j) => j.id === x.meta.against)
    return {
      title: kind === 'invoice' && x.meta.gstType === 'exempt' ? 'Bill of supply' : VOUCHER_TITLE[kind] || 'Voucher', sub: g.zeroRated ? 'Export or SEZ supply under LUT, without payment of IGST' : '', number: g.invoiceNo || x.number || 'Draft', date: x.date, party: acc(x.partyId), shipTo: x.meta.shipTo, pos: g.pos, draft: x.status !== 'posted',
      rows: rows(voucherLines(books, x), !!x.meta.inclusive), money: true, inclusive: !!x.meta.inclusive, tax: { cgst: g.cgst, sgst: g.sgst, igst: g.igst }, taxable: g.taxable, total: g.total, round: g.total - g.taxable - g.cgst - g.sgst - g.igst,
      fields: [['Voucher', x.number], ['Reference', x.meta.refNo], ['Bill date', x.meta.billDate && fmtDate(x.meta.billDate)], ['Due date', x.meta.dueDate && fmtDate(x.meta.dueDate)], ['Against', note && `${note.meta.gst.invoiceNo || note.number}, ${fmtDate(note.date)}`], ['Reason', x.meta.reason], ['Reverse charge', g.rcm ? 'Yes' : 'No']], notes: x.meta.remarks, email: acc(x.partyId)?.email,
    }
  }
  const stock = STOCK_KINDS[x.kind], k = DOC_KINDS[x.kind]
  const party = acc(x.partyId)
  if (stock) {
    return {
      title: CHALLAN[x.kind] || stock.label, sub: x.kind === 'jw_out' ? 'Goods sent for job work. Not for sale.' : ['transfer', 'rdc', 'jwi_out'].includes(x.kind) ? 'Not for sale' : '', number: x.number, date: x.date, party, draft: x.status !== 'posted',
      rows: (x.lines || []).map((l) => { const it = item(l.itemId); return { name: it?.name || l.desc || '', desc: '', hsn: it?.hsn || '', qty: Math.abs(l.qty), unit: it?.unit || l.unit || '' } }), money: false,
      fields: [['From', stock.theirs ? '' : placeName(books, eid, x.placeId)], ['To', x.toPlaceId && placeName(books, eid, x.toPlaceId)], ['Vehicle', x.vehicle], ['Their reference', x.refNo], ['Work to be done', x.process], ['Reason', x.reason], ['To come back by', x.dueOn ? fmtDate(x.dueOn) : x.kind === 'jw_out' ? fmtDate(jobWorkDue(x)) : '']], notes: x.remarks, email: party?.email,
    }
  }
  const intra = !party?.stateCode || party.stateCode === own
  const list = rows(x.lines, !!x.inclusive)
  const tax = list.reduce((t, r) => { const s = splitTax(r.taxable, r.taxRate, intra); return { cgst: t.cgst + s.cgst, sgst: t.sgst + s.sgst, igst: t.igst + s.igst } }, { cgst: 0, sgst: 0, igst: 0 })
  return {
    title: CHALLAN[x.kind] || k.label, sub: x.kind === 'dispatch' ? 'Not a tax invoice' : '', number: x.number, date: x.date, party, shipTo: x.shipTo, pos: party?.stateCode, draft: x.status === 'draft', rows: list, money: true, inclusive: !!x.inclusive, tax, taxable: x.taxable, total: x.total, round: 0,
    fields: [['Reference', x.refNo], ['Requested by', x.requestedBy], ['Needed by', x.neededBy && fmtDate(x.neededBy)], ['Valid until', x.validTill && fmtDate(x.validTill)], ['Vehicle', x.vehicle], ['Reason', x.reason]], notes: x.notes, email: party?.email,
  }
}

export default function PrintDoc({ record, onClose }) {
  const { eid, books, db } = useBooks(); const api = useApi(); const run = useRun()
  const me = entityOf(db, eid) || db.firmEntity, gstin = me.gstins?.[0]?.gstin
  const p = paperOf(books, eid, record)
  const log = (how) => run(() => api.erp.logShare(eid, { number: p.number, how }))
  const mail = () => {
    if (!log('email')) return
    const body = [`Dear ${p.party?.name || 'Sir or Madam'},`, '', `${p.title} ${p.number} dated ${fmtDate(p.date)}${p.money ? ` for Rs. ${amtP(p.total)}` : ''}.`, '', ...p.rows.map((r) => `- ${r.name}: ${qtyText(r.qty)} ${r.unit}`), '', 'Regards,', me.legalName].join('\n')
    window.location.href = `mailto:${encodeURIComponent(p.email || '')}?subject=${encodeURIComponent(`${p.title} ${p.number} from ${me.tradeName}`)}&body=${encodeURIComponent(body)}`
  }
  const party = (title, a, address) => <div><div className="dim">{title}</div><b>{a?.name || '—'}</b>{address && <div>{address}</div>}{a?.gstin ? <div>GSTIN {a.gstin}</div> : a && <div>Unregistered</div>}{a?.stateCode && <div>State: {a.stateCode === '96' ? 'Outside India' : `${stateName(a.stateCode)} (${a.stateCode})`}</div>}</div>
  return (
    <Modal title={`${p.title} ${p.number}`} size="xwide" onClose={onClose} footer={<><span className="grow tiny faint">Email opens in your own mail app. Attach the PDF: choose “Save as PDF” when you print.</span><Button icon={Mail} onClick={mail}>Email</Button><Button variant="primary" icon={Printer} onClick={() => { if (log('print')) window.print() }}>Print or save as PDF</Button></>}>
      <div className="paper">
        <div className="paper-top"><div><h4>{me.legalName}</h4><div>{me.address}</div>{gstin && <div>GSTIN {gstin}</div>}</div><div className="r"><h4>{p.title}{p.draft ? ' (draft)' : ''}</h4><div>No. <b>{p.number}</b></div><div>Date <b>{fmtDate(p.date)}</b></div>{p.sub && <div className="dim">{p.sub}</div>}</div></div>
        <div className="paper-cols">
          {p.party && party(DOC_KINDS[record.kind]?.side === 'purchase' || record.type?.includes('purchase') || record.type === 'debit_note' ? 'Supplier' : 'To', p.party, p.party.address)}
          {p.shipTo && <div><div className="dim">Deliver to</div>{p.shipTo}</div>}
          <div>{p.pos && p.money && <div>Place of supply: {p.pos === '96' ? 'Outside India' : `${stateName(p.pos)} (${p.pos})`}</div>}{p.fields.filter(([, v]) => v).map(([l, v]) => <div key={l}><span className="dim">{l}: </span>{v}</div>)}</div>
        </div>
        <div className="paper-scroll"><table>
          <thead><tr><th>#</th><th>Item</th><th>HSN/SAC</th><th className="r">Qty</th>{p.money && <><th className="r">Rate{p.inclusive ? ' (incl. GST)' : ''}</th><th className="r">Disc.</th><th className="r">Taxable</th><th className="r">GST</th><th className="r">Amount</th></>}</tr></thead>
          <tbody>{p.rows.map((r, i) => <tr key={i}><td>{i + 1}</td><td>{r.name}{r.desc && <div className="dim">{r.desc}</div>}</td><td>{r.hsn}</td><td className="r">{qtyText(r.qty)} {r.unit}</td>{p.money && <><td className="r">{amtP(r.rate)}</td><td className="r">{r.disc ? `${r.disc}%` : ''}</td><td className="r">{amtP(r.taxable)}</td><td className="r">{r.taxRate}%</td><td className="r">{amtP(r.taxable + r.tax)}</td></>}</tr>)}</tbody>
        </table></div>
        <div className="paper-foot">
          <div>{p.money && <div><span className="dim">In words: </span>{inWords(p.total)}</div>}{p.notes && <div style={{ marginTop: 8 }}><span className="dim">Notes: </span>{p.notes}</div>}</div>
          {p.money && <div className="paper-sum"><div><span>Taxable value</span><span>{amtP(p.taxable)}</span></div>{[['CGST', p.tax.cgst], ['SGST', p.tax.sgst], ['IGST', p.tax.igst]].filter(([, v]) => v).map(([l, v]) => <div key={l}><span>{l}</span><span>{amtP(v)}</span></div>)}{p.round ? <div><span>Round off</span><span>{p.round < 0 ? '−' : ''}{amtP(p.round)}</span></div> : null}<div><b>Total ₹</b><b>{amtP(p.total)}</b></div></div>}
        </div>
        <div className="paper-foot" style={{ marginTop: 34 }}><span className="dim">Received by</span><span className="r">For <b>{me.legalName}</b><br /><br /><span className="dim">Authorised signatory</span></span></div>
      </div>
    </Modal>
  )
}
