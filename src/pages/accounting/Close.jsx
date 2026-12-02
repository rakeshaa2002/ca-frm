import { useMemo, useState } from 'react'
import { Lock, Unlock, CalendarCheck, Plus, Package } from 'lucide-react'
import { useApi, useRun, useSession } from '../../store/hooks.js'
import { Tile, Chip, Button, Field, Confirm, Modal } from '../../components/ui.jsx'
import * as L from '../../domain/ledger.js'
import { TDS_SECTIONS, GST_RATES } from '../../domain/gst.js'
import { can } from '../../domain/rbac.js'
import { isGstin } from '../../lib/validate.js'
import { amtP, inrP } from '../../lib/format.js'
import { fmtDate, fmtDateTime, monthEnd, addMonths } from '../../lib/dates.js'
import { useBooks } from './useBooks.js'

export default function Close() {
  const { eid, st, fy, books, asOf, today, db } = useBooks()
  const { user } = useSession(); const api = useApi(); const run = useRun()
  const [lockDate, setLockDate] = useState(st.lockedUpTo || monthEnd(addMonths(asOf, -1)))
  const [ask, setAsk] = useState(null); const [newAcc, setNewAcc] = useState(false)
  const pending = books.journals.filter((j) => j.entityId === eid && j.status !== 'posted')
  const stock = useMemo(() => (st.inventory ? L.stockSummary(books, eid, { from: fy.start, to: asOf }) : null), [books, eid, fy, asOf, st.inventory])
  const accounts = L.accountsOf(books, eid)
  return (
    <div className="col gap-l">
      <div className="grid g2">
        <Tile title="Period lock" action={st.lockedUpTo ? <Chip><Lock size={12} />Locked to {fmtDate(st.lockedUpTo)}</Chip> : <Chip tone="warn">Open</Chip>}>
          <p className="small muted mb">Lock periods after review so nothing can be posted, edited or reversed into them. Reopening is partner-only, needs a reason and is audited.</p>
          <div className="row wrap"><input type="date" className="input" style={{ width: 170 }} value={lockDate} onChange={(e) => setLockDate(e.target.value)} />
            {can(user, 'accounting.lock') && <Button icon={Lock} onClick={() => setAsk('lock')} disabled={lockDate <= (st.lockedUpTo || '')}>Lock up to date</Button>}
            {can(user, 'accounting.reopen') && st.lockedUpTo && <Button icon={Unlock} onClick={() => setAsk('reopen')} disabled={lockDate >= st.lockedUpTo}>Reopen to date</Button>}
          </div>
          {pending.length > 0 && <p className="tiny mt-s" style={{ color: 'var(--warn)' }}>{pending.length} unposted voucher(s) must be posted or deleted before locking their dates.</p>}
        </Tile>
        <Tile title="Financial years">
          {st.fys.map((f) => {
            const canClose = can(user, 'accounting.close') && f.status === 'open' && today > f.end
            return (
              <div key={f.id} className="list-item">
                <CalendarCheck size={16} className="faint" />
                <span className="grow small"><b>{f.label}</b> <span className="muted">{fmtDate(f.start)} – {fmtDate(f.end)}</span>{f.closedAt && <span className="tiny faint" style={{ display: 'block' }}>Closed {fmtDateTime(f.closedAt)} · opening balances carried forward</span>}</span>
                <Chip tone={f.status === 'closed' ? 'neutral' : 'ok'} dot>{f.status}</Chip>
                {f.status === 'open' && <Button size="xs" disabled={!canClose} title={today <= f.end ? 'Available after the year ends' : ''} onClick={() => setAsk({ close: f })}>Close year</Button>}
              </div>
            )
          })}
          <p className="tiny faint mt-s">Year-end close carries balance-sheet ledgers forward and transfers profit to the capital/reserves ledger in one balanced opening entry.</p>
        </Tile>
      </div>
      {stock && (
        <Tile title={<span className="row gap-s"><Package size={15} />Stock summary — weighted average · {fy.label}</span>} pad={false}>
          <table className="table dense"><thead><tr><th>Item</th><th>HSN</th><th className="amt">Opening qty</th><th className="amt">Inward</th><th className="amt">Outward</th><th className="amt">Closing qty</th><th className="amt">Avg cost</th><th className="amt">Closing value</th></tr></thead>
            <tbody>{stock.rows.map((r) => <tr key={r.item.id}><td className="small">{r.item.name} <span className="tiny faint">({r.item.unit}, GST {r.item.rate}%)</span></td><td className="mono">{r.item.hsn}</td><td className="amt">{r.openQty}</td><td className="amt">{r.inQty}</td><td className="amt">{r.outQty}</td><td className="amt"><b>{r.qty}</b></td><td className="amt">{amtP(r.avgCost)}</td><td className="amt">{amtP(r.value)}</td></tr>)}
              <tr className="total"><td colSpan={7}>Closing stock (feeds P&L and balance sheet)</td><td className="amt">{amtP(stock.total)}</td></tr></tbody></table>
        </Tile>
      )}
      <Tile title={`Chart of accounts · ${accounts.length} ledgers`} action={can(user, 'accounting.create') && <Button size="sm" icon={Plus} onClick={() => setNewAcc(true)}>New ledger</Button>}>
        <div className="grid g3">{Object.keys(L.GROUPS).map((g) => { const list = accounts.filter((a) => a.group === g); if (!list.length) return null; return <div key={g}><b className="small">{L.GROUPS[g].label}</b> <span className="tiny faint">({L.GROUPS[g].nature})</span><div className="tiny muted">{list.map((a) => a.name).join(' · ')}</div></div> })}</div>
      </Tile>
      <div className="grid g2">
        <Tile title="Tax codes (configurable master)"><div className="small">GST rates: {GST_RATES.map((r) => `${r}%`).join(', ')} (legacy 12% / 28% retained for old periods)</div><div className="small mt-s">Place of supply decides CGST+SGST vs IGST; ITC flag and RCM per bill; blocked-credit ledgers are tagged.</div><div className="tiny faint mt-s">Rates are master data — verify against current notifications.</div></Tile>
        <Tile title="TDS sections">{TDS_SECTIONS.map((s) => <div key={s.code} className="row sb small"><span>{s.label}</span><b>{s.rate}%</b></div>)}</Tile>
      </div>
      {ask === 'lock' && <Confirm title={`Lock books up to ${fmtDate(lockDate)}?`} body={<span className="small">Posting, reversal and edits dated on or before this date will be rejected.</span>} confirmLabel="Lock" onClose={() => setAsk(null)} onConfirm={() => { run(() => api.accounting.lock(eid, lockDate), 'Period locked'); setAsk(null) }} />}
      {ask === 'reopen' && <Confirm title={`Reopen books from ${fmtDate(lockDate)}?`} body={<span className="small">Controlled reopening — the reason is stored in the audit trail.</span>} input={{ label: 'Reason', required: true, placeholder: 'e.g. auditor adjustment for depreciation' }} confirmLabel="Reopen" onClose={() => setAsk(null)} onConfirm={(reason) => { run(() => api.accounting.reopen(eid, lockDate, reason), 'Period reopened'); setAsk(null) }} />}
      {ask?.close && <Confirm title={`Close ${ask.close.label}?`} body={<div className="small col gap-s"><span>Pre-close checks:</span><span>• Unposted vouchers in year: {pending.filter((j) => j.date <= ask.close.end && j.date >= ask.close.start).length}</span><span>• Bank reconciled, depreciation and stock valuation posted (confirm)</span></div>} confirmLabel="Close year" onClose={() => setAsk(null)} onConfirm={() => { run(() => api.accounting.closeYear(eid, ask.close.id), 'Year closed; balances carried forward'); setAsk(null) }} />}
      {newAcc && <NewLedger eid={eid} onClose={() => setNewAcc(false)} />}
    </div>
  )
}
function NewLedger({ eid, onClose }) {
  const api = useApi(); const run = useRun()
  const [f, setF] = useState({ name: '', group: 'indirect_expenses', gstin: '', blocked: false })
  const party = ['sundry_debtors', 'sundry_creditors'].includes(f.group)
  return (
    <Modal title="New ledger" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={() => { if (run(() => api.accounting.createAccount(eid, { name: f.name, group: f.group, gstin: f.gstin, tags: f.blocked ? ['blocked_itc'] : [] }), 'Ledger created')) onClose() }}>Create</Button></>}>
      <div className="col">
        <Field label="Name"><input className="input" autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Group"><select className="select" value={f.group} onChange={(e) => setF({ ...f, group: e.target.value })}>{Object.entries(L.GROUPS).map(([k, g]) => <option key={k} value={k}>{g.label} ({g.nature})</option>)}</select></Field>
        {party && <Field label="GSTIN (optional)" error={f.gstin && !isGstin(f.gstin) ? 'Invalid format or checksum' : ''}><input className="input mono" value={f.gstin} onChange={(e) => setF({ ...f, gstin: e.target.value.toUpperCase() })} maxLength={15} /></Field>}
        {f.group.includes('expenses') && <label className="row small"><input type="checkbox" checked={f.blocked} onChange={(e) => setF({ ...f, blocked: e.target.checked })} />Blocked input tax credit (flag ITC claims for review)</label>}
      </div>
    </Modal>
  )
}
export { inrP }
