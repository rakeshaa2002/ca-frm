import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Plus, Trash2, Save, Send, CheckCheck, Scale, Paperclip, RotateCcw, AlertTriangle } from 'lucide-react'
import { useApi, useRun, useSession } from '../../store/hooks.js'
import { Tile, Chip, Button, Field, Kbd, Toggle } from '../../components/ui.jsx'
import * as L from '../../domain/ledger.js'
import { buildVoucher, TDS_SECTIONS, GST_RATES } from '../../domain/gst.js'
import { can } from '../../domain/rbac.js'
import { parseAmount, toPaise } from '../../lib/amount.js'
import { amtP, inrP, drcr } from '../../lib/format.js'
import { stateName } from '../../lib/validate.js'
import { useBooks, DIRTY } from './useBooks.js'

const TYPES = [['contra', 'Contra', 'F4'], ['payment', 'Payment', 'F5'], ['receipt', 'Receipt', 'F6'], ['journal', 'Journal', 'F7'], ['sales', 'Sales', 'F8'], ['purchase', 'Purchase', 'F9'], ['credit_note', 'Credit note', '^F8'], ['debit_note', 'Debit note', '^F9']]
const KEYMAP = { F4: 'contra', F5: 'payment', F6: 'receipt', F7: 'journal', F8: 'sales', F9: 'purchase' }

export function AccountPicker({ accounts, value, onChange, balances, placeholder = 'Type to search ledgers…', autoFocus, filter }) {
  const [q, setQ] = useState(''); const [open, setOpen] = useState(false); const [sel, setSel] = useState(0)
  const cur = accounts.find((a) => a.id === value)
  const list = useMemo(() => {
    const t = q.trim().toLowerCase()
    const base = accounts.filter((a) => !filter || filter(a))
    if (!t) return base.slice(0, 60)
    const starts = base.filter((a) => a.name.toLowerCase().split(/\s+/).some((w) => w.startsWith(t)))
    const rest = base.filter((a) => !starts.includes(a) && `${a.name} ${L.GROUPS[a.group]?.label}`.toLowerCase().includes(t))
    return [...starts, ...rest].slice(0, 60)
  }, [q, accounts, filter])
  const pick = (a) => { onChange(a.id); setOpen(false); setQ('') }
  return (
    <div className="picker">
      <input className="input" autoFocus={autoFocus} value={open ? q : cur?.name || ''} placeholder={placeholder} onFocus={() => { setOpen(true); setSel(0) }} onBlur={() => setTimeout(() => setOpen(false), 150)}
        onChange={(e) => { setQ(e.target.value); setOpen(true); setSel(0) }}
        onKeyDown={(e) => { if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => Math.min(list.length - 1, s + 1)) } else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(0, s - 1)) } else if (e.key === 'Enter' && open && list[sel]) { e.preventDefault(); pick(list[sel]) } else if (e.key === 'Escape') setOpen(false) }} />
      {open && list.length > 0 && (
        <div className="picker-list popover">
          {list.map((a, i) => <div key={a.id} className={`picker-opt ${i === sel ? 'sel' : ''}`} onMouseDown={() => pick(a)} onMouseEnter={() => setSel(i)}><span className="small"><b>{a.name}</b><span className="tiny muted" style={{ display: 'block' }}>{L.GROUPS[a.group]?.label}{a.gstin ? ` · ${a.gstin}` : ''}</span></span><span className="tiny num muted">{balances ? drcr(balances.get(a.id)?.closing || 0) : ''}</span></div>)}
        </div>
      )}
    </div>
  )
}
function Amount({ value, onChange, placeholder = '0.00', ...p }) {
  const [txt, setTxt] = useState(value ? String(value / 100) : '')
  useEffect(() => { if (!value) setTxt(''); else { const cur = parseAmount(txt); if (cur == null || toPaise(cur) !== value) setTxt(String(value / 100)) } }, [value]) // eslint-disable-line
  const v = parseAmount(txt)
  return <input className={`input num right ${txt && v == null ? 'err' : ''}`} value={txt} placeholder={placeholder} title="Supports 25,000 · 1200*3 · 2.5k · 1.2L" onChange={(e) => { setTxt(e.target.value); const x = parseAmount(e.target.value); onChange(x == null ? 0 : toPaise(x)) }} onBlur={() => { if (v != null) setTxt(String(v)) }} {...p} />
}

const blank = (type, today, defaults) => ({
  date: today, ref: '', narration: '', bankId: defaults.bank, payeeId: '', payerId: '', amount: 0, tdsSection: '', tdsDeducted: 0, fromId: defaults.cash, toId: defaults.bank,
  partyId: '', invoiceNo: '', itc: true, rcm: false, zeroRated: false, lines: type === 'journal' ? [{ accountId: '', dr: 0, cr: 0 }, { accountId: '', dr: 0, cr: 0 }] : [{ accountId: '', itemId: '', qty: '', taxable: 0, rate: 18 }],
})

export default function VoucherEntry() {
  const { eid, st, books, today, fy } = useBooks()
  const { user } = useSession(); const api = useApi(); const run = useRun(); const nav = useNavigate()
  const [sp, setSp] = useSearchParams()
  const type = sp.get('type') || 'payment'
  const accounts = useMemo(() => L.accountsOf(books, eid).sort((a, b) => a.name.localeCompare(b.name)), [books, eid])
  const items = books.items.filter((i) => i.entityId === eid)
  const defaults = { bank: accounts.find((a) => a.group === 'bank_accounts')?.id || '', cash: accounts.find((a) => a.group === 'cash_in_hand')?.id || '' }
  const date0 = today > fy.end ? fy.end : today
  const key = `caos.vdraft.${eid}.${type}.${user.id}`
  const [f, setF] = useState(() => { try { return JSON.parse(localStorage.getItem(key)) || blank(type, date0, defaults) } catch { return blank(type, date0, defaults) } })
  const [restored, setRestored] = useState(() => { try { return !!localStorage.getItem(key) } catch { return false } })
  const [savedAt, setSavedAt] = useState(null)
  const [confirmDup, setConfirmDup] = useState(false)
  const [attach, setAttach] = useState(null)
  const fileRef = useRef(null)
  useEffect(() => { try { const s = JSON.parse(localStorage.getItem(key)); setF(s || blank(type, date0, defaults)); setRestored(!!s) } catch { setF(blank(type, date0, defaults)) } setConfirmDup(false) }, [type, eid]) // eslint-disable-line
  // prefill from Sales / Purchases "Record receipt / payment" links: ?party=&amount=(paise)&ref=
  const preParty = sp.get('party')
  useEffect(() => {
    if (!preParty) return
    const amt = Number(sp.get('amount')) || 0; const ref = sp.get('ref') || ''
    setF((x) => ({ ...x, ...(type === 'receipt' ? { payerId: preParty } : type === 'payment' ? { payeeId: preParty } : { partyId: preParty }), ...(amt ? { amount: amt } : {}), ...(ref ? { ref, narration: `${type === 'receipt' ? 'Received against' : 'Paid against'} ${ref}` } : {}) }))
    const n = new URLSearchParams(sp); ['party', 'amount', 'ref'].forEach((k) => n.delete(k)); setSp(n, { replace: true })
  }, [preParty]) // eslint-disable-line
  const dirty = JSON.stringify(f) !== JSON.stringify(blank(type, date0, defaults))
  useEffect(() => { DIRTY.value = dirty; const t = setTimeout(() => { try { if (dirty) { localStorage.setItem(key, JSON.stringify(f)); setSavedAt(new Date()) } else localStorage.removeItem(key) } catch { /* ignore */ } }, 400); return () => clearTimeout(t) }, [f, dirty, key])
  useEffect(() => { const h = (e) => { if (DIRTY.value) { e.preventDefault(); e.returnValue = '' } }; window.addEventListener('beforeunload', h); return () => { window.removeEventListener('beforeunload', h); DIRTY.value = false } }, [])
  const set = (patch) => setF((x) => ({ ...x, ...patch }))
  const setType = (t) => setSp({ type: t })
  const balances = useMemo(() => L.balances(books, eid, { to: f.date && f.date >= fy.start && f.date <= fy.end ? f.date : date0 }), [books, eid, f.date, fy, date0])

  const form = useMemo(() => {
    const lines = f.lines.map((l) => {
      if (!['sales', 'purchase', 'credit_note', 'debit_note'].includes(type)) return l
      if (!l.itemId) return { ...l }
      const it = items.find((i) => i.id === l.itemId)
      const accName = ['sales', 'credit_note'].includes(type) ? 'Sales' : 'Purchases'
      const acc = accounts.find((a) => a.name.startsWith(accName) && a.name.includes(`${it.rate}%`)) || accounts.find((a) => a.group === (['sales', 'credit_note'].includes(type) ? 'sales' : 'purchases'))
      return { ...l, accountId: acc?.id, rate: it.rate }
    })
    return { ...f, lines, partyId: f.partyId, attachments: attach ? [attach.name] : [] }
  }, [f, type, items, accounts, attach])
  const preview = useMemo(() => { try { const v = buildVoucher(books, type, { ...form, entityId: eid }); return { v, errs: L.validateJournal(books, { ...v, lines: v.lines.map((l) => ({ ...l, dr: l.dr || 0, cr: l.cr || 0 })) }) } } catch (e) { return { error: e.message } } }, [form, books, type, eid])
  const dups = useMemo(() => (preview.v ? L.findDuplicates(books, { ...preview.v, id: '__new' }) : []), [preview, books])
  const totals = preview.v ? L.sumLines(preview.v.lines) : { dr: 0, cr: 0 }
  const balanced = preview.v && totals.dr === totals.cr && totals.dr > 0

  const submit = (action) => {
    const r = run(() => api.accounting.createVoucher(eid, type, form, { action, confirmDuplicate: confirmDup }), (x) => action === 'draft' ? 'Saved as draft' : action === 'submit' ? 'Submitted for approval (maker-checker)' : `Posted as ${x.number}`)
    if (r) { try { localStorage.removeItem(key) } catch { /* ignore */ } DIRTY.value = false; setF(blank(type, date0, defaults)); setRestored(false); setAttach(null); setConfirmDup(false) }
  }
  useEffect(() => {
    const h = (e) => {
      if (KEYMAP[e.key] && !e.ctrlKey && !e.altKey) { e.preventDefault(); setType(KEYMAP[e.key]) }
      if (e.ctrlKey && e.key === 'F8') { e.preventDefault(); setType('credit_note') }
      if (e.ctrlKey && e.key === 'F9') { e.preventDefault(); setType('debit_note') }
      if (e.altKey && /^[4-9]$/.test(e.key)) { e.preventDefault(); setType(KEYMAP[`F${e.key}`]) }
      if (e.ctrlKey && e.key.toLowerCase() === 's') { e.preventDefault(); submit('draft') }
      if (e.ctrlKey && e.key === 'Enter') { e.preventDefault(); submit(can(user, 'accounting.post_direct') ? 'post' : 'submit') }
    }
    window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h)
  }) // eslint-disable-line

  const cashBank = (a) => ['bank_accounts', 'cash_in_hand', 'bank_od'].includes(a.group)
  const notStock = (a) => !(st.inventory && a.tags?.includes('stock'))
  const isInv = ['sales', 'purchase', 'credit_note', 'debit_note'].includes(type)
  const partyGroup = ['sales', 'credit_note'].includes(type) ? 'sundry_debtors' : 'sundry_creditors'
  const party = accounts.find((a) => a.id === f.partyId)
  const setLine = (i, patch) => set({ lines: f.lines.map((l, k) => (k === i ? { ...l, ...patch } : l)) })
  const diff = totals.dr - totals.cr
  return (
    <div className="grid" style={{ gridTemplateColumns: 'minmax(0, 1.35fr) minmax(300px, 1fr)', alignItems: 'start' }}>
      <Tile>
        <div className="row wrap mb">{TYPES.map(([t, l, k]) => <button key={t} className={`btn sm ${type === t ? 'primary' : ''}`} onClick={() => setType(t)}>{l} <span className="tiny" style={{ opacity: 0.7 }}>{k}</span></button>)}</div>
        {restored && <div className="row small mb" style={{ color: 'var(--info)' }}><RotateCcw size={14} />Restored your unsaved {L.VTYPES[type].label.toLowerCase()} draft from this device.<Button size="xs" onClick={() => { setF(blank(type, date0, defaults)); setRestored(false) }}>Discard</Button></div>}
        <div className="form-grid">
          <Field label="Date" hint={st.lockedUpTo ? `locked to ${st.lockedUpTo}` : ''}><input type="date" className="input" value={f.date} min={fy.start} max={fy.end} onChange={(e) => set({ date: e.target.value })} /></Field>
          <Field label={isInv ? (type.includes('sales') || type === 'credit_note' ? 'Invoice / note no.' : 'Supplier invoice no.') : 'Reference (cheque / UTR)'}><input className="input" value={isInv ? f.invoiceNo : f.ref} onChange={(e) => set(isInv ? { invoiceNo: e.target.value } : { ref: e.target.value })} /></Field>
          {type === 'payment' && <><Field label="Paid from"><AccountPicker accounts={accounts} balances={balances} value={f.bankId} onChange={(v) => set({ bankId: v })} filter={cashBank} /></Field><Field label="Paid to (party / expense)"><AccountPicker autoFocus accounts={accounts} balances={balances} value={f.payeeId} onChange={(v) => set({ payeeId: v })} filter={(a) => !cashBank(a) && notStock(a)} /></Field><Field label="Amount"><Amount value={f.amount} onChange={(v) => set({ amount: v })} /></Field><Field label="TDS"><select className="select" value={f.tdsSection} onChange={(e) => set({ tdsSection: e.target.value })}><option value="">No TDS</option>{TDS_SECTIONS.map((s) => <option key={s.code} value={s.code}>{s.label} — {s.rate}%</option>)}</select></Field></>}
          {type === 'receipt' && <><Field label="Received into"><AccountPicker accounts={accounts} balances={balances} value={f.bankId} onChange={(v) => set({ bankId: v })} filter={cashBank} /></Field><Field label="Received from"><AccountPicker autoFocus accounts={accounts} balances={balances} value={f.payerId} onChange={(v) => set({ payerId: v })} filter={(a) => !cashBank(a) && notStock(a)} /></Field><Field label="Amount (gross)"><Amount value={f.amount} onChange={(v) => set({ amount: v })} /></Field><Field label="TDS deducted by customer"><Amount value={f.tdsDeducted} onChange={(v) => set({ tdsDeducted: v })} /></Field></>}
          {type === 'contra' && <><Field label="From"><AccountPicker accounts={accounts} balances={balances} value={f.fromId} onChange={(v) => set({ fromId: v })} filter={cashBank} /></Field><Field label="To"><AccountPicker accounts={accounts} balances={balances} value={f.toId} onChange={(v) => set({ toId: v })} filter={cashBank} /></Field><Field label="Amount"><Amount value={f.amount} onChange={(v) => set({ amount: v })} /></Field></>}
          {isInv && <><Field label={partyGroup === 'sundry_debtors' ? 'Customer' : 'Supplier'}><AccountPicker autoFocus accounts={accounts} balances={balances} value={f.partyId} onChange={(v) => set({ partyId: v })} filter={(a) => a.group === partyGroup} /></Field>
            <Field label="Place of supply"><div className="row small" style={{ minHeight: 36 }}>{party ? <><Chip tone="accent">{stateName(party.stateCode || st.stateCode)}</Chip><span className="muted">{(party.stateCode || st.stateCode) === st.stateCode ? 'Intra-state → CGST + SGST' : party.stateCode === '96' ? 'Export' : 'Inter-state → IGST'}</span></> : <span className="faint">select party</span>}</div></Field></>}
        </div>
        {type === 'purchase' && <div className="row mt"><label className="row small"><Toggle on={f.itc} onChange={(v) => set({ itc: v })} label="ITC" />Claim input tax credit</label><label className="row small"><Toggle on={f.rcm} onChange={(v) => set({ rcm: v })} label="RCM" />Reverse charge</label></div>}
        {type === 'sales' && party?.stateCode === '96' && <label className="row small mt"><Toggle on={f.zeroRated} onChange={(v) => set({ zeroRated: v })} label="Zero-rated" />Export under LUT (zero-rated)</label>}
        {(type === 'journal' || isInv) && (
          <table className="table vgrid mt"><thead><tr>{type === 'journal' ? <><th>Ledger</th><th className="amt" style={{ width: 140 }}>Debit</th><th className="amt" style={{ width: 140 }}>Credit</th></> : <><th>{st.inventory ? 'Item / ledger' : 'Ledger'}</th>{st.inventory && <th style={{ width: 80 }}>Qty</th>}<th className="amt" style={{ width: 140 }}>Taxable value</th><th style={{ width: 90 }}>GST %</th></>}<th style={{ width: 36 }} /></tr></thead>
            <tbody>{f.lines.map((l, i) => (
              <tr key={i}>
                {type === 'journal' ? <><td><AccountPicker accounts={accounts} balances={balances} value={l.accountId} onChange={(v) => setLine(i, { accountId: v })} filter={notStock} /></td><td><Amount value={l.dr} onChange={(v) => setLine(i, { dr: v, cr: v ? 0 : l.cr })} /></td><td><Amount value={l.cr} onChange={(v) => setLine(i, { cr: v, dr: v ? 0 : l.dr })} /></td></> : <>
                  <td>{st.inventory ? <select className="select" value={l.itemId} onChange={(e) => { const it = items.find((x) => x.id === e.target.value); setLine(i, { itemId: e.target.value, rate: it?.rate ?? l.rate, taxable: it && l.qty ? Math.round(Number(l.qty) * (type.includes('sales') || type === 'credit_note' ? it.price : it.cost)) : l.taxable }) }}><option value="">Select item…</option>{items.map((it) => <option key={it.id} value={it.id}>{it.name} ({it.unit}) · HSN {it.hsn}</option>)}</select> : <AccountPicker accounts={accounts} balances={balances} value={l.accountId} onChange={(v) => setLine(i, { accountId: v })} filter={(a) => (type.includes('sales') || type === 'credit_note' ? ['sales', 'direct_incomes', 'indirect_incomes'] : ['purchases', 'direct_expenses', 'indirect_expenses', 'fixed_assets']).includes(a.group)} />}</td>
                  {st.inventory && <td><input className="input num" value={l.qty} onChange={(e) => { const it = items.find((x) => x.id === l.itemId); const q = e.target.value; setLine(i, { qty: q, taxable: it && Number(q) ? Math.round(Number(q) * (type.includes('sales') || type === 'credit_note' ? it.price : it.cost)) : l.taxable }) }} /></td>}
                  <td><Amount key={`${i}-${l.itemId}-${l.qty}`} value={l.taxable} onChange={(v) => setLine(i, { taxable: v })} /></td>
                  <td><select className="select" value={l.rate} disabled={!!l.itemId} onChange={(e) => setLine(i, { rate: Number(e.target.value) })}>{[...GST_RATES, 12, 28].sort((a, b) => a - b).map((r) => <option key={r} value={r}>{r}%</option>)}</select></td></>}
                <td><button className="icon-btn sm" aria-label="Remove line" onClick={() => set({ lines: f.lines.filter((_, k) => k !== i) })} disabled={f.lines.length <= (type === 'journal' ? 2 : 1)}><Trash2 size={13} /></button></td>
              </tr>))}</tbody>
          </table>
        )}
        {(type === 'journal' || isInv) && <div className="row mt-s"><Button size="sm" icon={Plus} onClick={() => set({ lines: [...f.lines, type === 'journal' ? { accountId: '', dr: 0, cr: 0 } : { accountId: '', itemId: '', qty: '', taxable: 0, rate: 18 }] })}>Add line</Button>{type === 'journal' && diff !== 0 && f.lines.length && <Button size="sm" icon={Scale} onClick={() => { const last = f.lines.length - 1; setLine(last, diff > 0 ? { cr: (f.lines[last].cr || 0) + diff, dr: 0 } : { dr: (f.lines[last].dr || 0) - diff, cr: 0 }) }}>Balance last line</Button>}</div>}
        {(books.costCentres || []).some((c) => c.entityId === eid) && <Field label="Cost centre (optional)" className="mt"><select className="select" value={f.costCentre || ''} onChange={(e) => set({ costCentre: e.target.value })}><option value="">— not allocated —</option>{books.costCentres.filter((c) => c.entityId === eid).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>}
        <Field label="Narration" className="mt"><input className="input" value={f.narration} onChange={(e) => set({ narration: e.target.value })} placeholder="Being …" /></Field>
        <div className="row mt wrap">
          <input ref={fileRef} type="file" hidden onChange={(e) => setAttach(e.target.files?.[0] || null)} />
          <Button size="sm" icon={Paperclip} onClick={() => fileRef.current.click()}>{attach ? attach.name : 'Attach bill'}</Button>
          <span className="grow tiny faint">{savedAt ? `Draft autosaved ${savedAt.toLocaleTimeString()}` : 'Autosaves on this device'}</span>
          <Button icon={Save} onClick={() => submit('draft')} title="Ctrl+S">Save draft</Button>
          <Button variant={can(user, 'accounting.post_direct') ? '' : 'primary'} icon={Send} disabled={!balanced || (dups.length > 0 && !confirmDup)} onClick={() => submit('submit')} title="Ctrl+Enter">Submit for approval</Button>
          {can(user, 'accounting.post_direct') && <Button variant="primary" icon={CheckCheck} disabled={!balanced || (dups.length > 0 && !confirmDup)} onClick={() => submit('post')}>Post (self-approved)</Button>}
        </div>
        <div className="tiny faint mt-s"><Kbd>Enter</Kbd> picks a ledger · <Kbd>Ctrl S</Kbd> draft · <Kbd>Ctrl Enter</Kbd> {can(user, 'accounting.post_direct') ? 'post' : 'submit'} · amounts accept 1200*3, 2.5k, 1.2L</div>
      </Tile>
      <div className="col gap-l">
        <Tile title="Journal preview" action={balanced ? <Chip tone="ok" dot>Balanced</Chip> : <Chip tone="bad" dot>{preview.error ? 'Incomplete' : 'Not balanced'}</Chip>}>
          {preview.error && <div className="small muted">{preview.error}</div>}
          {preview.v && <table className="table dense"><thead><tr><th>Ledger</th><th className="amt">Dr</th><th className="amt">Cr</th></tr></thead><tbody>
            {preview.v.lines.map((l, i) => <tr key={i}><td className="small">{accounts.find((a) => a.id === l.accountId)?.name || '—'}{l.memo && <div className="tiny faint">{l.memo}</div>}</td><td className="amt">{l.dr ? amtP(l.dr) : ''}</td><td className="amt">{l.cr ? amtP(l.cr) : ''}</td></tr>)}
            <tr className="total"><td>Total</td><td className="amt">{amtP(totals.dr)}</td><td className="amt">{amtP(totals.cr)}</td></tr></tbody></table>}
          {preview.errs?.filter((e) => e.code !== 'UNBALANCED' || !balanced).slice(0, 3).map((e, i) => <div key={i} className="row tiny" style={{ color: 'var(--bad)' }}><AlertTriangle size={12} />{e.message}</div>)}
        </Tile>
        <Tile title="Ledger effect">
          {preview.v ? [...new Set(preview.v.lines.map((l) => l.accountId))].filter(Boolean).map((id) => { const a = accounts.find((x) => x.id === id); const before = balances.get(id)?.closing || 0; const delta = preview.v.lines.filter((l) => l.accountId === id).reduce((s, l) => s + (l.dr || 0) - (l.cr || 0), 0); return <div key={id} className="row sb small" style={{ padding: '4px 0' }}><span className="ellipsis grow">{a?.name}</span><span className="num faint">{drcr(before)}</span><span className="num">→</span><b className="num">{drcr(before + delta)}</b></div> }) : <div className="small faint">Fill the voucher to see how balances move.</div>}
        </Tile>
        {dups.length > 0 && <Tile title="Possible duplicate"><div className="small">Same party, amount and dates within 3 days: {dups.map((d) => d.number || 'draft').join(', ')}</div><label className="row small mt-s"><input type="checkbox" checked={confirmDup} onChange={(e) => setConfirmDup(e.target.checked)} />This is not a duplicate — continue</label></Tile>}
        <Tile title="Controls"><div className="col gap-s small"><span>Maker: <b>{user.name}</b> — {can(user, 'accounting.post_direct') ? 'partner direct posting is logged as self-approved' : 'a checker (senior or above) must approve before posting'}</span><span>Voucher number allocated at posting: {L.VTYPES[type].series}/{fy.short}/####</span><span>Posted vouchers are immutable — corrections go through reversal.</span>{st.lockedUpTo && <span>Entries on or before {st.lockedUpTo} are rejected (period lock).</span>}</div></Tile>
      </div>
    </div>
  )
}
export { inrP }
