import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Download, ArrowLeft } from 'lucide-react'
import { Tile, Button, Chip, Empty } from '../../components/ui.jsx'
import * as L from '../../domain/ledger.js'
import { amtP, drcr } from '../../lib/format.js'
import { fmtDate } from '../../lib/dates.js'
import { toCsv, download } from '../../lib/csv.js'
import { useBooks } from './useBooks.js'
import { VoucherDrawer } from './DayBook.jsx'

export default function Ledgers() {
  const { eid, fy, asOf, books } = useBooks()
  const [sp, setSp] = useSearchParams()
  const acc = sp.get('acc'); const [q, setQ] = useState(''); const [open, setOpen] = useState(null)
  const [from, setFrom] = useState(fy.start); const [to, setTo] = useState(asOf)
  const bal = useMemo(() => L.balances(books, eid, { to: asOf }), [books, eid, asOf])
  const accounts = L.accountsOf(books, eid)
  const quick = [['Cash book', accounts.find((a) => a.group === 'cash_in_hand')], ['Bank book', accounts.find((a) => a.group === 'bank_accounts')]].filter((x) => x[1])
  if (acc) {
    const a = accounts.find((x) => x.id === acc)
    const lg = L.ledgerOf(books, eid, acc, { from, to })
    const exp = () => download(`ledger-${a.name}.csv`, toCsv([['Date', 'Voucher', 'Particulars', 'Debit', 'Credit', 'Balance'], ['', '', 'Opening balance', '', '', drcr(lg.opening)], ...lg.rows.map((r) => [r.date, r.journal.number, r.particulars, r.dr ? (r.dr / 100).toFixed(2) : '', r.cr ? (r.cr / 100).toFixed(2) : '', drcr(r.balance)])]))
    return (
      <Tile pad={false}>
        <div className="row wrap" style={{ padding: 12 }}><Button size="sm" variant="ghost" icon={ArrowLeft} onClick={() => setSp({})}>All ledgers</Button><b>{a?.name}</b><Chip>{L.GROUPS[a?.group]?.label}</Chip><span className="grow" /><input type="date" className="input" style={{ width: 150 }} value={from} min={fy.start} max={fy.end} onChange={(e) => setFrom(e.target.value)} /><input type="date" className="input" style={{ width: 150 }} value={to} min={fy.start} max={fy.end} onChange={(e) => setTo(e.target.value)} /><Button size="sm" icon={Download} onClick={exp}>CSV</Button></div>
        <div className="table-wrap" style={{ maxHeight: '64vh', overflowY: 'auto' }}>
          <table className="table dense"><thead><tr><th>Date</th><th>Voucher</th><th>Particulars</th><th className="amt">Debit</th><th className="amt">Credit</th><th className="amt">Balance</th></tr></thead>
            <tbody><tr className="grp"><td colSpan={5}>Opening balance</td><td className="amt">{drcr(lg.opening)}</td></tr>
              {lg.rows.map((r) => <tr key={r.id} className="click" onClick={() => setOpen(r.journal.id)}><td className="small nowrap">{fmtDate(r.date)}</td><td className="mono">{r.journal.number}</td><td className="small">{r.particulars}<div className="tiny faint ellipsis" style={{ maxWidth: 360 }}>{r.journal.narration}</div></td><td className="amt">{r.dr ? amtP(r.dr) : ''}</td><td className="amt">{r.cr ? amtP(r.cr) : ''}</td><td className="amt">{drcr(r.balance)}</td></tr>)}
              <tr className="total"><td colSpan={3}>Closing balance</td><td className="amt">{amtP(lg.rows.reduce((s, r) => s + r.dr, 0))}</td><td className="amt">{amtP(lg.rows.reduce((s, r) => s + r.cr, 0))}</td><td className="amt">{drcr(lg.closing)}</td></tr></tbody></table>
        </div>
        {open && <VoucherDrawer id={open} onClose={() => setOpen(null)} />}
      </Tile>
    )
  }
  const groups = Object.keys(L.GROUPS).map((g) => ({ g, list: accounts.filter((a) => a.group === g && (!q || a.name.toLowerCase().includes(q.toLowerCase()))) })).filter((x) => x.list.length)
  return (
    <Tile pad={false}>
      <div className="row wrap" style={{ padding: 12 }}><input className="input" style={{ maxWidth: 280 }} placeholder="Search ledgers…" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />{quick.map(([l, a]) => <Button key={l} size="sm" onClick={() => setSp({ acc: a.id })}>{l}</Button>)}<span className="grow small muted">Balances as of {fmtDate(asOf)} · derived from posted entries only</span></div>
      {!groups.length && <Empty title="No ledgers match" />}
      <table className="table dense"><tbody>{groups.map(({ g, list }) => [
        <tr key={g} className="grp"><td>{L.GROUPS[g].label}</td><td className="amt">{drcr(list.reduce((s, a) => s + (bal.get(a.id)?.closing || 0), 0))}</td></tr>,
        ...list.map((a) => <tr key={a.id} className="click" onClick={() => setSp({ acc: a.id })}><td className="small" style={{ paddingLeft: 26 }}>{a.name}{a.gstin && <span className="tiny faint"> · {a.gstin}</span>}{a.tags?.includes('blocked_itc') && <Chip tone="warn">blocked ITC</Chip>}</td><td className="amt">{drcr(bal.get(a.id)?.closing || 0)}</td></tr>),
      ])}</tbody></table>
    </Tile>
  )
}
