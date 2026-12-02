import { useMemo, useRef, useState } from 'react'
import { Wand2, Upload, Download, Link2, Unlink, FilePlus2, CheckCircle2, AlertTriangle } from 'lucide-react'
import { useApi, useRun, useSession } from '../../store/hooks.js'
import { Tile, Chip, Button, Modal, Field, Empty } from '../../components/ui.jsx'
import * as L from '../../domain/ledger.js'
import { reconciliation, bankState } from '../../domain/bankrec.js'
import { can } from '../../domain/rbac.js'
import { amtP, inrP } from '../../lib/format.js'
import { fmtDate, fmtShort, addDays } from '../../lib/dates.js'
import { parseCsv, toCsv, download } from '../../lib/csv.js'
import { useBooks } from './useBooks.js'
import { AccountPicker } from './VoucherEntry.jsx'

function ImportModal({ eid, bankId, onClose }) {
  const api = useApi(); const run = useRun()
  const [rows, setRows] = useState(null); const [file, setFile] = useState(''); const [preview, setPreview] = useState(null)
  const onFile = async (f) => { if (!f) return; const text = await f.text(); const r = parseCsv(text); setRows(r); setFile(f.name); setPreview(run(() => api.accounting.previewImport(eid, bankId, r))) }
  return (
    <Modal title="Import bank statement (CSV)" size="wide" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!preview?.valid.length} onClick={() => { if (run(() => api.accounting.importStatement(eid, bankId, rows, { file }), (r) => `Imported ${r.added} line(s); ${r.duplicates} duplicate(s) skipped`)) onClose() }}>Import {preview?.valid.length || 0} line(s)</Button></>}>
      <input type="file" accept=".csv,text/csv" onChange={(e) => onFile(e.target.files?.[0])} />
      <p className="tiny faint mt-s">Columns: Date (DD/MM/YYYY or YYYY-MM-DD), Description, Reference, Withdrawal, Deposit, Balance. Rows are validated before anything is saved; lines already imported are detected as duplicates.</p>
      {preview && (
        <>
          <div className="row mt"><Chip tone="ok">{preview.valid.length} valid</Chip><Chip tone="warn">{preview.duplicates.length} duplicates</Chip><Chip tone="bad">{preview.invalid.length} invalid</Chip></div>
          <div className="table-wrap mt-s" style={{ maxHeight: 320, overflowY: 'auto' }}><table className="table dense"><thead><tr><th>Row</th><th>Date</th><th>Description</th><th className="amt">Amount</th><th>Check</th></tr></thead><tbody>{preview.rows.map((r) => <tr key={r.rowNo}><td className="tiny">{r.rowNo}</td><td className="small">{r.date || '—'}</td><td className="small ellipsis" style={{ maxWidth: 300 }}>{r.desc}</td><td className="amt">{inrP(r.amount)}</td><td>{r.errors.length ? <Chip tone="bad">{r.errors.join(', ')}</Chip> : r.duplicate ? <Chip tone="warn">Duplicate — skip</Chip> : <Chip tone="ok">OK</Chip>}</td></tr>)}</tbody></table></div>
        </>
      )}
    </Modal>
  )
}

export default function Banking() {
  const { eid, books, asOf, db } = useBooks()
  const { user } = useSession(); const api = useApi(); const run = useRun()
  const banks = L.accountsOf(books, eid).filter((a) => a.group === 'bank_accounts')
  const [bankId, setBankId] = useState(banks[0]?.id)
  const [selLine, setSelLine] = useState(null); const [selKey, setSelKey] = useState(null)
  const [importing, setImporting] = useState(false); const [mk, setMk] = useState(null)
  const st = bankState(books, bankId)
  const recDate = st.statement.lines.at(-1)?.date || addDays(asOf, -1)
  const rec = useMemo(() => reconciliation(books, eid, bankId, recDate), [books, eid, bankId, recDate, db.meta.updatedAt]) // eslint-disable-line
  const canDo = can(user, 'accounting.create')
  if (!banks.length) return <Empty title="No bank ledgers in these books" />
  const sample = () => download(`statement-sample-${eid}.csv`, toCsv([['Date', 'Description', 'Reference', 'Withdrawal', 'Deposit', 'Balance'], ...st.statement.lines.slice(-6).map((l) => [l.date, l.desc, l.ref, l.amount < 0 ? (-l.amount / 100).toFixed(2) : '', l.amount > 0 ? (l.amount / 100).toFixed(2) : '', l.balance != null ? (l.balance / 100).toFixed(2) : '']), [addDays(recDate, 1), 'NEFT CR-NEW CUSTOMER PAYMENT', 'UTR990011', '', '15000.00', '']]))
  return (
    <div className="col gap-l">
      <div className="row wrap">
        <select className="select" style={{ width: 'auto' }} value={bankId} onChange={(e) => setBankId(e.target.value)}>{banks.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
        <span className="small muted">Statement from {fmtDate(rec.statementStart)} to {fmtDate(rec.lastLineDate)} · source: {st.statement.source || 'import'}</span>
        <span className="grow" />
        {canDo && <><Button size="sm" icon={Download} onClick={sample}>Sample CSV</Button><Button size="sm" icon={Upload} onClick={() => setImporting(true)}>Import CSV</Button><Button size="sm" variant="primary" icon={Wand2} onClick={() => run(() => api.accounting.autoMatch(eid, bankId), (n) => `${n} line(s) matched automatically`)}>Auto-match</Button></>}
      </div>
      <div className="grid g4">
        {[['Balance as per books', rec.bookBalance], ['Balance as per bank', rec.stmtBalance], ['Matched lines', rec.matched.length, true], ['Exceptions', rec.unmatchedStmt.length + rec.unmatchedBook.length, true]].map(([l, v, n]) => <div key={l} className="kpi"><span className="v" style={{ fontSize: 18 }}>{n ? v : inrP(v)}</span><span className="l">{l}</span></div>)}
      </div>
      <div className="grid g2">
        <Tile title={`On the statement, not in books · ${rec.unmatchedStmt.length}`}>
          {!rec.unmatchedStmt.length && <div className="empty small">All statement lines matched</div>}
          {rec.unmatchedStmt.map((l) => (
            <div key={l.id} className={`list-item click ${selLine === l.id ? 'sel' : ''}`} style={{ background: selLine === l.id ? 'var(--accent-soft)' : undefined }} onClick={() => setSelLine(selLine === l.id ? null : l.id)}>
              <span className="grow"><b className="small">{l.desc}</b><span className="tiny muted" style={{ display: 'block' }}>{fmtShort(l.date)}{l.ref ? ` · ${l.ref}` : ''}</span></span>
              <b className="num small" style={{ color: l.amount < 0 ? 'var(--bad)' : 'var(--ok)' }}>{inrP(l.amount)}</b>
              {canDo && <Button size="xs" icon={FilePlus2} onClick={(e) => { e.stopPropagation(); setMk(l) }}>Voucher</Button>}
            </div>
          ))}
        </Tile>
        <Tile title={`In books, not on the statement · ${rec.unmatchedBook.length}`}>
          {!rec.unmatchedBook.length && <div className="empty small">All book entries presented</div>}
          {rec.unmatchedBook.map((e) => (
            <div key={e.key} className="list-item click" style={{ background: selKey === e.key ? 'var(--accent-soft)' : undefined }} onClick={() => setSelKey(selKey === e.key ? null : e.key)}>
              <span className="grow"><b className="small">{e.narration}</b><span className="tiny muted" style={{ display: 'block' }}>{fmtShort(e.date)} · {e.number}{e.ref ? ` · ${e.ref}` : ''} · {e.amount < 0 ? 'cheque/transfer not yet presented' : 'deposit not yet credited'}</span></span>
              <b className="num small">{inrP(e.amount)}</b>
            </div>
          ))}
          {selLine && selKey && <Button variant="primary" icon={Link2} className="mt-s" onClick={() => { if (run(() => api.accounting.match(eid, bankId, selLine, selKey), 'Matched') !== undefined) { setSelLine(null); setSelKey(null) } }}>Match selected</Button>}
        </Tile>
      </div>
      <Tile title={`Bank reconciliation statement as at ${fmtDate(recDate)}`} action={rec.valid ? <Chip tone="ok" dot><CheckCircle2 size={12} />Totals validated</Chip> : <Chip tone="bad" dot><AlertTriangle size={12} />Difference {inrP(rec.difference)}</Chip>}>
        <table className="table dense report"><tbody>
          <tr><td>Balance as per books</td><td className="amt">{inrP(rec.bookBalance)}</td></tr>
          <tr className="lvl1"><td>Less: deposits recorded but not yet credited by bank</td><td className="amt">−{amtP(rec.adj.depositsNotCredited)}</td></tr>
          <tr className="lvl1"><td>Add: cheques / payments issued but not yet presented</td><td className="amt">+{amtP(rec.adj.chequesNotPresented)}</td></tr>
          <tr className="lvl1"><td>Add: credits in bank not yet recorded in books</td><td className="amt">+{amtP(rec.adj.creditsNotInBooks)}</td></tr>
          <tr className="lvl1"><td>Less: debits in bank not yet recorded in books</td><td className="amt">−{amtP(rec.adj.debitsNotInBooks)}</td></tr>
          <tr className="total"><td>Computed balance as per bank</td><td className="amt">{inrP(rec.computedBank)}</td></tr>
          <tr><td>Balance as per bank statement</td><td className="amt">{inrP(rec.stmtBalance)}</td></tr>
        </tbody></table>
        {rec.valid && canDo && <Button size="sm" className="mt-s" onClick={() => run(() => api.accounting.markReconciled(eid, bankId, recDate), 'Reconciliation recorded')}>Mark reconciled to {fmtShort(recDate)}</Button>}
        {st.reconciledUpTo && <span className="tiny faint" style={{ marginLeft: 10 }}>Last reconciled to {fmtDate(st.reconciledUpTo)}</span>}
      </Tile>
      <Tile title={`Matched · ${rec.matched.length}`} pad={false}>
        <table className="table dense"><tbody>{rec.matched.map(({ line, entry }) => <tr key={line.id}><td className="small">{fmtShort(line.date)} · {line.desc}</td><td className="small muted">{entry?.number} · {entry?.narration}</td><td className="amt">{inrP(line.amount)}</td><td>{canDo && <button className="icon-btn sm" title="Unmatch" onClick={() => run(() => api.accounting.unmatch(eid, bankId, line.id))}><Unlink size={13} /></button>}</td></tr>)}</tbody></table>
      </Tile>
      {importing && <ImportModal eid={eid} bankId={bankId} onClose={() => setImporting(false)} />}
      {mk && <MakeVoucher eid={eid} bankId={bankId} line={mk} onClose={() => setMk(null)} />}
    </div>
  )
}
function MakeVoucher({ eid, bankId, line, onClose }) {
  const { books } = useBooks(); const api = useApi(); const run = useRun()
  const accounts = L.accountsOf(books, eid)
  const guess = line.amount < 0 ? accounts.find((a) => a.code === 'bchg') : accounts.find((a) => line.desc.toLowerCase().includes(a.name.split(' ')[0].toLowerCase()) && a.group === 'sundry_debtors') || accounts.find((a) => a.code === 'intinc')
  const [acc, setAcc] = useState(guess?.id || ''); const [narr, setNarr] = useState(line.desc)
  return (
    <Modal title={`Create ${line.amount < 0 ? 'payment' : 'receipt'} from bank line`} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!acc} onClick={() => { if (run(() => api.accounting.voucherFromStatement(eid, bankId, line.id, { accountId: acc, narration: narr }), (r) => r.status === 'posted' ? 'Posted and matched' : 'Submitted for approval')) onClose() }}>Create</Button></>}>
      <p className="small mb">{fmtDate(line.date)} · {line.desc} · <b>{inrP(line.amount)}</b></p>
      <Field label={line.amount < 0 ? 'Expense / party' : 'Received from'}><AccountPicker accounts={accounts} value={acc} onChange={setAcc} filter={(a) => !['bank_accounts', 'cash_in_hand'].includes(a.group)} /></Field>
      <Field label="Narration" className="mt"><input className="input" value={narr} onChange={(e) => setNarr(e.target.value)} /></Field>
    </Modal>
  )
}
