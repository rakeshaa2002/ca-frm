// Accounting controls (Practice OS 03): fixed assets & depreciation, budgets, cost centres, recurring journals and
// the Accounting Quality Checker. Each view reads the ledger; changes go through the audited service layer.
import { useMemo, useState } from 'react'
import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import { Plus, Play, ShieldCheck, Repeat, Pause, Trash2, CheckCircle2, AlertTriangle, Target, Building2 } from 'lucide-react'
import { useApi, useRun, useSession } from '../../store/hooks.js'
import { Tile, Chip, Button, Modal, Field, Empty, Updated } from '../../components/ui.jsx'
import { Ring, Bar } from '../../components/viz.jsx'
import { can } from '../../domain/rbac.js'
import * as L from '../../domain/ledger.js'
import * as FA from '../../domain/fixedassets.js'
import * as C from '../../domain/controls.js'
import * as T from '../../domain/trade.js'
import { userName } from '../../state/selectors.js'
import { inrP, inrShort, pct } from '../../lib/format.js'
import { fmtDate, fmtShort } from '../../lib/dates.js'
import { useBooks } from './useBooks.js'
import { VoucherDrawer } from './DayBook.jsx'

const VIEWS = [['assets', 'Fixed assets'], ['budgets', 'Budgets'], ['costcentres', 'Cost centres'], ['recurring', 'Recurring journals'], ['quality', 'Quality checker']]

function Assets() {
  const { eid, books, fy, asOf, db } = useBooks(); const { user } = useSession(); const api = useApi(); const run = useRun()
  const [open, setOpen] = useState(null); const [adding, setAdding] = useState(false); const [rates, setRates] = useState(null)
  const s = useMemo(() => FA.faSchedule(books, eid, fy, asOf), [books, eid, fy, asOf])
  const blocks = useMemo(() => FA.itBlocks(books, eid, fy), [books, eid, fy])
  const items = (books.assets || []).filter((x) => x.entityId === eid)
  const pendingDraft = books.journals.find((j) => j.entityId === eid && j.meta?.depreciationRun && j.status !== 'posted')
  const accs = s.rows.map((r) => r.account)
  const [f, setF] = useState({ accountId: accs[0]?.id || '', name: '', tag: '', location: '', putToUse: asOf, cost: '' })
  if (!s.rows.length) return <Empty icon={Building2} title="No fixed-asset ledgers in these books" />
  return (
    <div className="col gap-l">
      <div className="grid g4">
        <Tile><div className="small muted">Opening WDV ({fy.label})</div><div className="big-num">{inrShort(s.totals.opening / 100)}</div></Tile>
        <Tile><div className="small muted">Additions</div><div className="big-num">{inrShort(s.totals.addTotal / 100)}</div></Tile>
        <Tile><div className="small muted">Depreciation booked / due to date</div><div className="big-num">{inrShort(s.totals.depCharged / 100)} <span className="small muted">/ {inrShort(s.totals.expected / 100)}</span></div></Tile>
        <Tile><div className="small muted">Shortfall to book</div><div className="big-num" style={{ color: s.totals.shortfall ? 'var(--warn)' : 'var(--ok)' }}>{inrShort(s.totals.shortfall / 100)}</div>
          {can(user, 'accounting.create') && (pendingDraft ? <Button size="xs" className="mt-s" onClick={() => setOpen(pendingDraft.id)}>Open pending draft</Button> : <Button size="xs" className="mt-s" variant="primary" icon={Play} disabled={!s.totals.shortfall} onClick={() => run(() => api.accounting.runDepreciation(eid, s.to), (r) => `Depreciation draft ₹${Math.round(r.total / 100).toLocaleString('en-IN')} created — checker must post`)}>Run depreciation to {fmtShort(s.to)}</Button>)}</Tile>
      </div>
      <Tile title="Fixed-asset schedule (books, WDV)" action={<Updated extra={`as of ${fmtDate(s.to)}`} />} pad={false}><div className="table-wrap"><table className="table dense"><thead><tr><th>Ledger</th><th>Rate</th><th className="amt">Opening</th><th className="amt">Additions</th><th className="amt">Disposals</th><th className="amt">Depreciation</th><th className="amt">Closing WDV</th><th className="amt">Ledger balance</th><th /></tr></thead>
        <tbody>{s.rows.map((r) => { const led = L.accountBalance(books, eid, r.account.id, s.to); return <tr key={r.account.id}>
          <td className="small"><b>{r.account.name}</b></td><td className="small">{r.rate}% <span className="tiny faint">IT {r.itRate}%</span></td><td className="amt">{inrP(r.opening)}</td><td className="amt">{inrP(r.addTotal)}</td><td className="amt">{inrP(r.dispTotal)}</td>
          <td className="amt">{inrP(r.depCharged)}{r.shortfall > 0 && <div className="tiny" style={{ color: 'var(--warn)' }}>+{inrP(r.shortfall)} due</div>}</td><td className="amt"><b>{inrP(r.closing)}</b></td>
          <td className="amt">{led === r.closing ? <Chip tone="ok">ties</Chip> : <Chip tone="bad">{inrP(led)}</Chip>}</td>
          <td>{can(user, 'accounting.approve') && <Button size="xs" onClick={() => setRates({ account: r.account, depRate: r.rate, itRate: r.itRate })}>Rates</Button>}</td></tr> })}</tbody></table></div></Tile>
      <div className="grid g2">
        <Tile title="Income-tax depreciation by block" pad={false}><table className="table dense"><thead><tr><th>Block</th><th className="amt">Opening WDV</th><th className="amt">Additions ≥180 d</th><th className="amt">Additions &lt;180 d</th><th className="amt">Depreciation</th></tr></thead>
          <tbody>{blocks.map((b) => <tr key={b.rate}><td className="small"><b>{b.rate}%</b><div className="tiny faint">{b.accounts.join(', ')}</div></td><td className="amt">{inrP(b.opening)}</td><td className="amt">{inrP(b.addFull)}</td><td className="amt">{inrP(b.addHalf)}</td><td className="amt"><b>{inrP(b.dep)}</b></td></tr>)}</tbody></table>
          <p className="tiny faint" style={{ padding: '8px 14px' }}>Half rate for assets put to use for less than 180 days in the year. Full-year figure for the tax computation; book and tax WDV differ, which drives deferred tax.</p></Tile>
        <Tile title={`Asset register · ${items.length} items`} action={can(user, 'accounting.create') && <Button size="xs" icon={Plus} onClick={() => setAdding(true)}>Add asset</Button>} pad={false}>
          <div className="table-wrap" style={{ maxHeight: 340, overflowY: 'auto' }}><table className="table dense"><thead><tr><th>Tag</th><th>Asset</th><th className="amt">Cost</th><th>Verified</th><th /></tr></thead>
            <tbody>{items.map((x) => { const stale = !x.verifiedOn || x.verifiedOn < `${Number(asOf.slice(0, 4)) - 1}${asOf.slice(4)}`; return <tr key={x.id}><td className="mono tiny">{x.tag}</td><td className="small">{x.name}<div className="tiny faint">{accs.find((a) => a.id === x.accountId)?.name} · {x.location} · in use {fmtShort(x.putToUse)}</div></td><td className="amt">{inrShort(x.cost / 100)}</td>
              <td className="small">{x.verifiedOn ? <span style={{ color: stale ? 'var(--warn)' : undefined }}>{fmtShort(x.verifiedOn)}<div className="tiny faint">{userName(db, x.verifiedBy)}</div></span> : <Chip tone="warn">never</Chip>}</td>
              <td>{can(user, 'accounting.create') && <Button size="xs" icon={CheckCircle2} onClick={() => run(() => api.accounting.verifyAsset(x.id, { note: 'Physical verification' }), 'Verified')}>Verify</Button>}</td></tr> })}</tbody></table></div></Tile>
      </div>
      {adding && <Modal title="Add asset to register" onClose={() => setAdding(false)} footer={<><Button onClick={() => setAdding(false)}>Cancel</Button><Button variant="primary" onClick={() => { if (run(() => api.accounting.addAsset(eid, { ...f, cost: Math.round(Number(f.cost) * 100) }), 'Asset added')) setAdding(false) }}>Add</Button></>}>
        <div className="form-grid"><Field label="Ledger"><select className="select" value={f.accountId} onChange={(e) => setF({ ...f, accountId: e.target.value })}>{accs.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field><Field label="Description"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label="Tag (blank = auto)"><input className="input mono" value={f.tag} onChange={(e) => setF({ ...f, tag: e.target.value })} /></Field><Field label="Location"><input className="input" value={f.location} onChange={(e) => setF({ ...f, location: e.target.value })} /></Field>
          <Field label="Put to use"><input type="date" className="input" value={f.putToUse} onChange={(e) => setF({ ...f, putToUse: e.target.value })} /></Field><Field label="Cost ₹"><input className="input num" value={f.cost} onChange={(e) => setF({ ...f, cost: e.target.value })} /></Field></div>
        <p className="tiny faint mt">The register tracks physical items; the cost itself is capitalised through a purchase or journal voucher to the ledger.</p></Modal>}
      {rates && <Modal title={`Rates — ${rates.account.name}`} onClose={() => setRates(null)} footer={<><Button onClick={() => setRates(null)}>Cancel</Button><Button variant="primary" onClick={() => { if (run(() => api.accounting.setAssetRates(rates.account.id, rates), 'Rates updated')) setRates(null) }}>Save</Button></>}>
        <div className="form-grid"><Field label="Book rate % (WDV)"><input className="input num" value={rates.depRate} onChange={(e) => setRates({ ...rates, depRate: e.target.value })} /></Field><Field label="Income-tax block rate %"><input className="input num" value={rates.itRate} onChange={(e) => setRates({ ...rates, itRate: e.target.value })} /></Field></div></Modal>}
      {open && <VoucherDrawer id={open} onClose={() => setOpen(null)} />}
    </div>
  )
}

function Budgets() {
  const { eid, books, fy, asOf } = useBooks(); const { user } = useSession(); const api = useApi(); const run = useRun()
  const r = useMemo(() => C.budgetVsActual(books, eid, fy, asOf), [books, eid, fy, asOf])
  const edit = can(user, 'accounting.approve')
  const net = (r.totals.incomeActual - r.totals.expenseActual) - (r.totals.incomeBudget - r.totals.expenseBudget)
  return (
    <div className="col gap-l">
      <div className="grid g3">
        <Tile><div className="small muted">Income — budget vs actual (YTD)</div><div className="big-num">{inrShort(r.totals.incomeActual / 100)} <span className="small muted">/ {inrShort(r.totals.incomeBudget / 100)}</span></div></Tile>
        <Tile><div className="small muted">Expenses — budget vs actual (YTD)</div><div className="big-num">{inrShort(r.totals.expenseActual / 100)} <span className="small muted">/ {inrShort(r.totals.expenseBudget / 100)}</span></div></Tile>
        <Tile><div className="small muted">Profit vs budget</div><div className="big-num" style={{ color: net >= 0 ? 'var(--ok)' : 'var(--bad)' }}>{net >= 0 ? '+' : ''}{inrShort(net / 100)}</div><div className="tiny faint">{r.elapsed} of 12 months elapsed · budgets phased evenly</div></Tile>
      </div>
      <Tile title={`Budget vs actual — ${fy.label}`} action={<Updated extra={`as of ${fmtDate(asOf)}`} />} pad={false}><div className="table-wrap"><table className="table dense"><thead><tr><th>Ledger</th><th className="amt">Annual budget</th><th className="amt">Budget YTD</th><th className="amt">Actual YTD</th><th className="amt">Variance</th><th>Used</th></tr></thead>
        <tbody>{r.rows.map((x) => <tr key={x.account.id}>
          <td className="small"><b>{x.account.name}</b><div className="tiny faint">{x.nature}</div></td>
          <td className="amt">{edit ? <input className="input num right" style={{ width: 130 }} defaultValue={x.annual == null ? '' : x.annual / 100} placeholder="—" onBlur={(e) => { const v = e.target.value.trim(); const cur = x.annual == null ? '' : String(x.annual / 100); if (v !== cur) run(() => api.accounting.saveBudget(eid, fy.id, x.account.id, v === '' ? '' : Math.round(Number(v) * 100)), 'Budget saved') }} /> : x.annual == null ? '—' : inrP(x.annual)}</td>
          <td className="amt">{x.ytdBudget == null ? '—' : inrP(x.ytdBudget)}</td><td className="amt">{inrP(x.actual)}</td>
          <td className="amt" style={{ color: x.variance == null ? undefined : x.adverse ? 'var(--bad)' : 'var(--ok)' }}>{x.variance == null ? '—' : `${x.variance > 0 ? '+' : ''}${inrP(x.variance)}`}</td>
          <td style={{ minWidth: 120 }}>{x.ytdBudget ? <div className="row"><div className="grow"><Bar value={Math.min(1.5, x.actual / x.ytdBudget)} max={1.5} tone={x.adverse ? 'bad' : 'ok'} /></div><span className="tiny num">{pct(x.actual / x.ytdBudget)}</span></div> : <span className="tiny faint">no budget</span>}</td></tr>)}</tbody></table></div></Tile>
      <p className="tiny faint">Variance colour follows impact: income below budget or expenses above budget are adverse. Edit the annual figure to re-phase.</p>
    </div>
  )
}

function CostCentres() {
  const { eid, books, fy, asOf } = useBooks(); const { user } = useSession(); const api = useApi(); const run = useRun()
  const [name, setName] = useState('')
  const rows = useMemo(() => C.costCentreReport(books, eid, { from: fy.start, to: asOf }), [books, eid, fy, asOf])
  const centres = (books.costCentres || []).filter((c) => c.entityId === eid)
  const max = Math.max(1, ...rows.map((r) => Math.max(r.income, r.expense)))
  return (
    <div className="col gap-l">
      <Tile title={`Profit by cost centre — ${fy.label}`} action={can(user, 'accounting.approve') && <div className="row"><input className="input" style={{ width: 200 }} placeholder="New cost centre" value={name} onChange={(e) => setName(e.target.value)} /><Button size="sm" icon={Plus} disabled={!name.trim()} onClick={() => { if (run(() => api.accounting.createCostCentre(eid, name), 'Cost centre created')) setName('') }}>Add</Button></div>} pad={false}>
        {!centres.length ? <Empty icon={Target} title="No cost centres yet">Add centres (branch, product line, project) and pick one on each voucher.</Empty> : <table className="table dense"><thead><tr><th>Cost centre</th><th>Income vs expense</th><th className="amt">Income</th><th className="amt">Expense</th><th className="amt">Contribution</th><th className="amt">Margin</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.centre.id}><td className="small"><b>{r.centre.name}</b></td><td style={{ minWidth: 160 }}><Bar value={r.income} max={max} tone="ok" /><div style={{ height: 3 }} /><Bar value={r.expense} max={max} tone="warn" /></td><td className="amt">{inrP(r.income)}</td><td className="amt">{inrP(r.expense)}</td><td className="amt" style={{ color: r.profit < 0 ? 'var(--bad)' : undefined }}><b>{inrP(r.profit)}</b></td><td className="amt">{r.margin == null ? '—' : pct(r.margin)}</td></tr>)}</tbody></table>}
      </Tile>
      <p className="tiny faint">Cost centre is chosen at voucher level and can be changed only while the voucher is a draft; posted entries are immutable (reverse and re-enter to re-allocate).</p>
    </div>
  )
}

function RecurringJournals() {
  const { eid, books, asOf } = useBooks(); const { user } = useSession(); const api = useApi(); const run = useRun()
  const [modal, setModal] = useState(false); const [open, setOpen] = useState(null)
  const list = (books.docs || []).filter((d) => d.entityId === eid && d.kind === 'recurring_jv')
  const accs = L.accountsOf(books, eid).sort((a, b) => a.name.localeCompare(b.name))
  const due = list.reduce((n, t) => n + T.dueRuns(t, asOf).filter((d) => !t.runs.some((r) => r.date === d)).length, 0)
  const [f, setF] = useState({ notes: '', frequency: 'monthly', date: asOf, nextDate: asOf, jvLines: [{ accountId: '', dr: '', cr: '' }, { accountId: '', dr: '', cr: '' }] })
  const setLine = (i, p) => setF((x) => ({ ...x, jvLines: x.jvLines.map((l, k) => (k === i ? { ...l, ...p } : l)) }))
  const tot = f.jvLines.reduce((t, l) => ({ dr: t.dr + (Number(l.dr) || 0), cr: t.cr + (Number(l.cr) || 0) }), { dr: 0, cr: 0 })
  const edit = can(user, 'accounting.create')
  return (
    <div className="col gap-l">
      <div className="row"><span className="small muted grow">Rent, provisions, amortisation and other repeating entries. Each run creates a draft journal for the checker — nothing posts by itself.</span>{edit && <><Button icon={Repeat} disabled={!due} onClick={() => run(() => api.accounting.runRecurring(eid), (n) => `${n} draft(s) created`)}>Generate due ({due})</Button><Button variant="primary" icon={Plus} onClick={() => setModal(true)}>New recurring journal</Button></>}</div>
      <Tile pad={false}>{!list.length ? <Empty icon={Repeat} title="No recurring journals" /> : <table className="table dense"><thead><tr><th>Template</th><th>Entry</th><th className="amt">Amount</th><th>Frequency</th><th>Next run</th><th>Runs</th><th>Status</th><th /></tr></thead>
        <tbody>{list.map((t) => <tr key={t.id}><td className="small"><span className="mono tiny">{t.number}</span><div className="tiny faint">{t.notes}</div></td><td className="tiny">{t.jvLines.map((l) => `${l.dr ? 'Dr' : 'Cr'} ${accs.find((a) => a.id === l.accountId)?.name}`).join(' · ')}</td><td className="amt">{inrP(t.total)}</td><td className="small">{t.frequency}</td>
          <td className="small" style={{ color: t.status === 'active' && t.nextDate <= asOf ? 'var(--warn)' : undefined }}>{fmtShort(t.nextDate)}</td><td className="small">{t.runs.length}{t.runs.length > 0 && <a className="link tiny" onClick={() => setOpen(t.runs.at(-1).journalId)}> · last</a>}</td>
          <td><Chip tone={T.DOC_STATUS[t.status].tone} dot>{T.DOC_STATUS[t.status].label}</Chip></td>
          <td>{edit && t.status !== 'closed' && (t.status === 'active' ? <Button size="xs" icon={Pause} onClick={() => run(() => api.accounting.setDocStatus(t.id, 'paused'), 'Paused')}>Pause</Button> : <Button size="xs" icon={Play} onClick={() => run(() => api.accounting.setDocStatus(t.id, 'active'), 'Resumed')}>Resume</Button>)}</td></tr>)}</tbody></table>}</Tile>
      {modal && <Modal title="New recurring journal" size="wide" onClose={() => setModal(false)} footer={<><span className="grow small" style={{ color: tot.dr === tot.cr && tot.dr ? 'var(--ok)' : 'var(--bad)' }}>Dr {inrP(tot.dr * 100)} · Cr {inrP(tot.cr * 100)}</span><Button onClick={() => setModal(false)}>Cancel</Button><Button variant="primary" disabled={tot.dr !== tot.cr || !tot.dr} onClick={() => { if (run(() => api.accounting.saveDoc(eid, { kind: 'recurring_jv', ...f, jvLines: f.jvLines.map((l) => ({ accountId: l.accountId, dr: Math.round(Number(l.dr || 0) * 100), cr: Math.round(Number(l.cr || 0) * 100) })) }), 'Recurring journal saved')) setModal(false) }}>Save</Button></>}>
        <div className="form-grid"><Field label="Description" className="span2"><input className="input" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} placeholder="e.g. Monthly rent provision" /></Field><Field label="Frequency"><select className="select" value={f.frequency} onChange={(e) => setF({ ...f, frequency: e.target.value })}>{Object.keys(T.FREQ).map((k) => <option key={k}>{k}</option>)}</select></Field><Field label="First run on"><input type="date" className="input" value={f.nextDate} onChange={(e) => setF({ ...f, nextDate: e.target.value, date: e.target.value })} /></Field></div>
        <table className="table dense mt"><thead><tr><th>Ledger</th><th className="amt">Debit ₹</th><th className="amt">Credit ₹</th><th /></tr></thead><tbody>{f.jvLines.map((l, i) => <tr key={i}><td><select className="select" value={l.accountId} onChange={(e) => setLine(i, { accountId: e.target.value })}><option value="">—</option>{accs.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></td><td><input className="input num right" value={l.dr} onChange={(e) => setLine(i, { dr: e.target.value, cr: e.target.value ? '' : l.cr })} /></td><td><input className="input num right" value={l.cr} onChange={(e) => setLine(i, { cr: e.target.value, dr: e.target.value ? '' : l.dr })} /></td><td>{f.jvLines.length > 2 && <button className="icon-btn sm" title="Remove" onClick={() => setF({ ...f, jvLines: f.jvLines.filter((_, k) => k !== i) })}><Trash2 size={13} /></button>}</td></tr>)}</tbody></table>
        <Button size="sm" className="mt-s" icon={Plus} onClick={() => setF({ ...f, jvLines: [...f.jvLines, { accountId: '', dr: '', cr: '' }] })}>Add line</Button></Modal>}
      {open && <VoucherDrawer id={open} onClose={() => setOpen(null)} />}
    </div>
  )
}

function Quality() {
  const { eid, books, fy, asOf } = useBooks(); const nav = useNavigate()
  const q = useMemo(() => C.qualityCheck(books, eid, fy, asOf), [books, eid, fy, asOf])
  const tone = { high: 'bad', medium: 'warn', low: 'info' }
  return (
    <div className="col gap-l">
      <Tile><div className="row"><Ring value={q.score / 100} size={64} stroke={7} tone={q.score >= 80 ? 'ok' : q.score >= 60 ? 'warn' : 'bad'}>{q.score}</Ring><div className="grow"><b>Accounting quality score</b><div className="small muted">{q.issues} item(s) across {q.checks.filter((c) => c.count).length} check(s) need attention before sign-off. Scores drop faster for high-severity items.</div></div><Updated extra={`as of ${fmtDate(q.asOf)}`} /></div></Tile>
      {q.checks.map((c) => <Tile key={c.id} title={<span className="row gap-s">{c.count ? <AlertTriangle size={15} style={{ color: `var(--${tone[c.severity]})` }} /> : <ShieldCheck size={15} style={{ color: 'var(--ok)' }} />}{c.label}</span>} action={<Chip tone={c.count ? tone[c.severity] : 'ok'} dot>{c.count ? `${c.count} · ${c.severity}` : 'clear'}</Chip>} pad={false}>
        {c.count > 0 && <div style={{ maxHeight: 220, overflowY: 'auto' }}>{c.items.slice(0, 30).map((it, i) => <div key={i} className="list-item click small" onClick={() => nav(it.link)}><span className="grow">{it.text}</span></div>)}</div>}
        <p className="tiny faint" style={{ padding: '6px 14px' }}>{c.help}</p></Tile>)}
    </div>
  )
}

export default function Controls() {
  const { eid } = useBooks(); const loc = useLocation()
  const view = VIEWS.find(([k]) => loc.pathname.endsWith(`/${k}`))?.[0] || 'assets'
  const V = { assets: Assets, budgets: Budgets, costcentres: CostCentres, recurring: RecurringJournals, quality: Quality }[view]
  return (
    <>
      <div className="row wrap gap-s mb">{VIEWS.map(([k, l]) => <NavLink key={k} to={`/accounting/${eid}/${k}`} className={() => `chip ${view === k ? 't-accent' : 't-neutral'}`} style={{ textDecoration: 'none' }}>{l}</NavLink>)}</div>
      <V />
    </>
  )
}
