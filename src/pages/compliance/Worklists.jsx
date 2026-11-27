// Module worklists (blueprint §9): ITR assessment-year worklist, TDS/TCS tracker, ROC/MCA board with SRN evidence,
// and the filings / acknowledgements register. All rows come from the same obligation engine as the calendar.
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Download, Search, KeyRound } from 'lucide-react'
import { useDb, useSession, useToday } from '../../store/hooks.js'
import { Tile, Chip, Button, Empty, Updated, Seg } from '../../components/ui.jsx'
import { OB_LABEL, CATEGORIES } from '../../domain/compliance.js'
import { obligationRows, userName } from '../../state/selectors.js'
import { tdsRegister } from '../../domain/trade.js'
import { maskGstin } from '../../lib/format.js'
import { inrShort } from '../../lib/format.js'
import { fmtShort, fmtDateTime, fyOf, prevFy, diffDays, isoOfMs } from '../../lib/dates.js'
import { toCsv, download } from '../../lib/csv.js'

const useRows = () => { const { db } = useDb(); const { user } = useSession(); const today = useToday(); return { db, today, rows: useMemo(() => obligationRows(db, today, user), [db, today, user]) } }
const State = ({ r }) => !r ? <span className="faint tiny">n/a</span> : <Chip tone={r.overdue ? 'bad' : OB_LABEL[r.state]?.[1]} dot pulse={r.overdue}>{r.overdue ? `Overdue ${-r.days}d` : OB_LABEL[r.state]?.[0]}</Chip>
const ITR_FORM = { Individual: 'ITR-2', Proprietorship: 'ITR-3', Partnership: 'ITR-5', LLP: 'ITR-5', 'Pvt Ltd': 'ITR-6', 'Public Ltd': 'ITR-6', Trust: 'ITR-7', HUF: 'ITR-2' }
const ITR_DOCS = ['form16', 'ais_26as', 'bank_interest', 'capital_gains', 'financials']

export function ItrWorklist() {
  const { db, today, rows } = useRows(); const nav = useNavigate()
  const fy = prevFy(fyOf(today)); const ay = `AY ${fy.startYear + 1}-${String(fy.startYear + 2).slice(2)}`
  const itr = rows.filter((r) => ['itr_nonaudit', 'itr_audit'].includes(r.ruleCode) && r.period.key === fy.id)
  const byEnt = itr.map((r) => {
    const audit = rows.find((x) => ['tax_audit', 'trust_10b'].includes(x.ruleCode) && x.entityId === r.entityId && x.period.key === fy.id)
    const adv = rows.filter((x) => x.ruleCode === 'adv_tax' && x.entityId === r.entityId).sort((a, b) => a.due.localeCompare(b.due)).find((x) => x.state !== 'filed')
    const docs = db.docRequests.filter((q) => q.entityId === r.entityId && ['requested', 'rejected'].includes(q.status) && (ITR_DOCS.includes(q.docType) || /26AS|AIS|Form 16|interest|capital/i.test(q.title)))
    return { r, audit, adv, docs }
  }).sort((a, b) => (a.r.state === 'filed') - (b.r.state === 'filed') || a.r.due.localeCompare(b.r.due))
  const filed = itr.filter((r) => r.state === 'filed').length
  return (
    <>
      <div className="row wrap mb"><span className="small muted grow"><b>{ay}</b> (income of {fy.label}) — {filed} of {itr.length} returns filed. Forms are indicative by entity type; confirm eligibility per case.</span><Updated /></div>
      <Tile pad={false}>{!itr.length ? <Empty title="No ITR obligations" /> : <div className="table-wrap"><table className="table dense"><thead><tr><th>Client</th><th>Form</th><th>Tax audit / 10B</th><th>ITR due</th><th>ITR status</th><th>Documents pending</th><th>Next advance tax</th><th>Owner</th><th>Ack. no.</th></tr></thead>
        <tbody>{byEnt.map(({ r, audit, adv, docs }) => <tr key={r.id} className={r.task ? 'click' : ''} onClick={() => r.task && nav(`/work/task/${r.task.id}`)}>
          <td className="small"><b>{r.entity?.tradeName}</b><div className="tiny faint">{r.entity?.type}</div></td><td className="small">{ITR_FORM[r.entity?.type] || 'ITR'}</td>
          <td>{audit ? <State r={audit} /> : <span className="tiny faint">not applicable</span>}</td>
          <td className="small nowrap">{fmtShort(r.due)}</td><td><State r={r} /></td>
          <td className="small">{docs.length ? <a className="link" onClick={(e) => { e.stopPropagation(); nav(`/documents?view=requests&entity=${r.entityId}`) }}>{docs.length} pending</a> : <span className="faint">—</span>}</td>
          <td className="small nowrap">{adv ? <>{fmtShort(adv.due)} <span className="tiny faint">{adv.period.label.split(' ·')[0]}</span></> : <span className="faint">—</span>}</td>
          <td className="small">{r.task ? userName(db, r.task.assigneeId) : <span className="faint tiny">auto-task {fmtShort(r.internalDue)}</span>}</td><td className="mono tiny">{r.filedRef || r.task?.ackRef || ''}</td></tr>)}</tbody></table></div>}</Tile>
    </>
  )
}

export function TdsWorklist() {
  const { db, today, rows } = useRows(); const nav = useNavigate()
  const ents = [...new Set(rows.filter((r) => r.category === 'TDS').map((r) => r.entityId))].map((id) => db.entities.find((e) => e.id === id)).filter(Boolean)
  const fy = fyOf(today)
  const data = ents.map((e) => {
    const mine = rows.filter((r) => r.entityId === e.id && r.category === 'TDS')
    const pay = mine.filter((r) => r.ruleCode === 'tds_pay').sort((a, b) => a.due.localeCompare(b.due))
    const nextPay = pay.find((r) => r.state !== 'filed'); const lastPay = [...pay].reverse().find((r) => r.state === 'filed')
    const ret = mine.filter((r) => ['tds_24q', 'tds_26q'].includes(r.ruleCode)).sort((a, b) => a.due.localeCompare(b.due))
    const nextRet = ret.filter((r) => r.state !== 'filed').slice(0, 2)
    const books = db.books.settings[e.id] ? tdsRegister(db.books, e.id, { from: fy.start, to: today }) : null
    return { e, nextPay, lastPay, nextRet, books, late: pay.filter((r) => r.filedLate).length }
  })
  return (
    <>
      <div className="row wrap mb"><span className="small muted grow">Monthly challans (7th; 30 April for March) and quarterly 24Q/26Q statements for every client with a TAN. Clients whose books are kept here show deducted vs deposited from the ledger.</span><Updated /></div>
      <Tile pad={false}>{!data.length ? <Empty title="No TDS clients" /> : <div className="table-wrap"><table className="table dense"><thead><tr><th>Client</th><th>TAN</th><th>Next challan</th><th>Last deposited</th><th>Quarterly returns</th><th>Books: deducted / deposited ({fy.short})</th><th>Late months</th></tr></thead>
        <tbody>{data.map(({ e, nextPay, lastPay, nextRet, books, late }) => <tr key={e.id}>
          <td className="small"><a className="link" onClick={() => nav(`/clients/${e.id}?tab=compliance`)}><b>{e.tradeName}</b></a></td><td className="mono tiny">{e.tan ? `${e.tan.slice(0, 4)}•••${e.tan.slice(-2)}` : '—'}</td>
          <td className="small">{nextPay ? <div className="row gap-s"><span className="nowrap">{nextPay.period.label} · {fmtShort(nextPay.due)}</span><State r={nextPay} /></div> : '—'}</td>
          <td className="small">{lastPay ? <>{lastPay.period.label}<div className="tiny mono faint">{lastPay.filedRef}</div></> : '—'}</td>
          <td className="small">{nextRet.map((r) => <div key={r.id} className="row gap-s mb-s"><span className="nowrap">{r.name.replace('TDS return ', '')} {r.period.label}</span><State r={r} /></div>)}</td>
          <td className="small">{books ? <a className="link" onClick={() => nav(`/accounting/${e.id}/tds`)}>{inrShort(books.byMonth.reduce((s, m) => s + m.deducted, 0) / 100)} / {inrShort(books.deposits.reduce((s, d) => s + d.amount, 0) / 100)}</a> : <span className="faint tiny">books kept elsewhere</span>}</td>
          <td className="amt" style={{ color: late ? 'var(--warn)' : undefined }}>{late || '—'}</td></tr>)}</tbody></table></div>}</Tile>
    </>
  )
}

export function RocWorklist() {
  const { db, today, rows } = useRows(); const nav = useNavigate()
  const fy = prevFy(fyOf(today))
  const ents = db.entities.filter((e) => e.cin || e.llpin).filter((e) => rows.some((r) => r.entityId === e.id))
  const forms = (e) => (e.llpin ? [['llp_f11', 'Form 11'], ['llp_f8', 'Form 8']] : [['dir3kyc', 'DIR-3 KYC'], ['aoc4', 'AOC-4'], ['mgt7', 'MGT-7']])
  return (
    <>
      <div className="row wrap mb"><span className="small muted grow">Annual MCA filings for {fy.label} with SRN evidence, plus digital signature certificate (DSC) validity — an expired DSC blocks filing.</span><Updated /></div>
      <Tile pad={false}>{!ents.length ? <Empty title="No companies or LLPs" /> : <div className="table-wrap"><table className="table dense"><thead><tr><th>Client</th><th>CIN / LLPIN</th><th>Filings ({fy.label})</th><th>DSCs</th></tr></thead>
        <tbody>{ents.map((e) => <tr key={e.id}>
          <td className="small"><a className="link" onClick={() => nav(`/clients/${e.id}?tab=compliance`)}><b>{e.tradeName}</b></a><div className="tiny faint">{e.type}</div></td><td className="mono tiny">{(e.cin || e.llpin).slice(0, 6)}•••{(e.cin || e.llpin).slice(-4)}</td>
          <td className="small"><div className="row wrap gap-s">{forms(e).map(([code, label]) => { const r = rows.find((x) => x.entityId === e.id && x.ruleCode === code && x.period.key === fy.id); return <div key={code} className="col" style={{ gap: 2, minWidth: 120, cursor: r?.task ? 'pointer' : 'default' }} onClick={() => r?.task && nav(`/work/task/${r.task.id}`)}><span className="tiny muted">{label} · {r ? fmtShort(r.due) : '—'}</span><State r={r} />{r?.filedRef && <span className="mono tiny faint">SRN {r.filedRef.replace(/^SRN\s*/, '')}</span>}</div> })}</div></td>
          <td className="small">{(e.dscs || []).length ? e.dscs.map((d) => { const n = diffDays(d.expiresOn, today); return <div key={d.holder} className="row gap-s mb-s"><KeyRound size={12} className="faint" /><span>{d.holder}</span><Chip tone={n < 0 ? 'bad' : n <= 30 ? 'warn' : 'neutral'}>{n < 0 ? `expired ${-n}d ago` : `valid to ${fmtShort(d.expiresOn)}`}</Chip></div> }) : <span className="faint">—</span>}</td></tr>)}</tbody></table></div>}</Tile>
    </>
  )
}

export function FilingsRegister() {
  const { db, today, rows } = useRows(); const nav = useNavigate()
  const [cat, setCat] = useState('all'); const [q, setQ] = useState('')
  const filed = rows.filter((r) => r.state === 'filed' && (cat === 'all' || r.category === cat) && (!q || `${r.entity?.tradeName} ${r.name} ${r.period.label} ${r.filedRef}`.toLowerCase().includes(q.toLowerCase()))).sort((a, b) => (b.filedAt || 0) - (a.filedAt || 0))
  const late = filed.filter((r) => r.filedLate || (r.filedAt && isoOfMs(r.filedAt) > r.due)).length
  const exp = () => download(`filings-register-${today}.csv`, toCsv([['Client', 'Return / form', 'Period', 'Due', 'Filed on', 'Filed by', 'Evidence', 'On time'], ...filed.map((r) => [r.entity?.tradeName, r.name, r.period.label, r.due, r.filedAt ? isoOfMs(r.filedAt) : '', userName(db, r.filedBy || r.task?.filedBy), r.filedRef || r.task?.ackRef || '', r.filedLate || (r.filedAt && isoOfMs(r.filedAt) > r.due) ? 'late' : 'yes'])]))
  return (
    <>
      <div className="row wrap mb"><Seg value={cat} onChange={setCat} options={[['all', 'All'], ...CATEGORIES.map((c) => [c, c])]} /><div className="search-pill" style={{ maxWidth: 260 }}><Search size={15} /><input style={{ border: 0, outline: 0, background: 'transparent', flex: 1 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Client, form or ARN" /></div><span className="grow" /><span className="small muted">{filed.length} filings · {late} late</span><Button size="sm" icon={Download} onClick={exp}>CSV</Button></div>
      <Tile pad={false}>{!filed.length ? <Empty title="Nothing filed in this view" /> : <div className="table-wrap" style={{ maxHeight: '62vh', overflowY: 'auto' }}><table className="table dense"><thead><tr><th>Filed on</th><th>Client</th><th>Return / form</th><th>Period</th><th>Due</th><th>Evidence (ARN / ack / SRN)</th><th>By</th><th /></tr></thead>
        <tbody>{filed.map((r) => { const isLate = r.filedLate || (r.filedAt && isoOfMs(r.filedAt) > r.due); return <tr key={r.id} className={r.task ? 'click' : ''} onClick={() => r.task && nav(`/work/task/${r.task.id}`)}>
          <td className="small nowrap">{r.filedAt ? fmtDateTime(r.filedAt) : '—'}</td><td className="small">{r.entity?.tradeName}{r.gstin && <div className="mono tiny faint">{maskGstin(r.gstin)}</div>}</td><td className="small"><b>{r.name}</b></td><td className="small">{r.period.label}</td><td className="small nowrap">{fmtShort(r.due)}</td>
          <td className="mono tiny">{r.filedRef || r.task?.ackRef || <span className="faint">missing</span>}</td><td className="small">{userName(db, r.filedBy || r.task?.filedBy)}</td><td>{isLate ? <Chip tone="warn">late</Chip> : <Chip tone="ok">on time</Chip>}</td></tr> })}</tbody></table></div>}</Tile>
      <p className="tiny faint mt">Filing happens on the government portal; this register stores the acknowledgement as evidence and locks it on the task.</p>
    </>
  )
}
