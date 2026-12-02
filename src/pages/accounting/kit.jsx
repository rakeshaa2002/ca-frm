// Parts shared by the accounting screens: pickers, number inputs, the list table, the save buttons, checks and messages.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Search, Download, Save, Send, CheckCheck, Plus, AlertTriangle, Info, Check, X } from 'lucide-react'
import { useSession, useToast, useApi } from '../../store/hooks.js'
import { Button, Chip, Confirm, Empty, Seg, Tile } from '../../components/ui.jsx'
import { can } from '../../domain/rbac.js'
import * as L from '../../domain/ledger.js'
import { tradeItems, subItems } from '../../domain/erp.js'
import { runStock, qtyText } from '../../domain/stock.js'
import { parseAmount, toPaise } from '../../lib/amount.js'
import { drcr, inrP, maskGstin } from '../../lib/format.js'
import { toCsv, download } from '../../lib/csv.js'
import { useBooks } from './useBooks.js'

// ───────────── pickers ─────────────
// options: [{ id, name, sub, right, find }]. The list is drawn in <body>, so a scrolling grid cannot cut it off.
export function Picker({ options, value, onChange, placeholder = 'Type to search…', autoFocus, disabled, label, onNew, newLabel, empty = 'Nothing found' }) {
  const [q, setQ] = useState(''); const [open, setOpen] = useState(false); const [sel, setSel] = useState(0)
  const input = useRef(null), box = useRef(null)
  const cur = options.find((o) => o.id === value)
  const list = useMemo(() => {
    const t = q.trim().toLowerCase()
    if (!t) return options.slice(0, 60)
    const text = (o) => `${o.name} ${o.sub || ''} ${o.find || ''}`.toLowerCase()
    const starts = options.filter((o) => o.name.toLowerCase().split(/\s+/).some((w) => w.startsWith(t)))
    return [...starts, ...options.filter((o) => !starts.includes(o) && text(o).includes(t))].slice(0, 60)
  }, [q, options])
  const rows = list.length + (onNew ? 1 : 0)
  const close = () => { setOpen(false); setQ('') }
  const pick = (i) => { if (i < list.length) { onChange(list[i].id); close() } else if (onNew) { close(); onNew(q.trim()) } }
  useLayoutEffect(() => {
    if (!open) return
    const fit = () => {
      const r = input.current?.getBoundingClientRect(), el = box.current
      if (!r || !el) return
      const width = Math.max(r.width, Math.min(340, window.innerWidth - 16)), below = window.innerHeight - r.bottom - 12, up = below < 180 && r.top > below
      Object.assign(el.style, { width: `${width}px`, left: `${Math.max(8, Math.min(r.left, window.innerWidth - width - 8))}px`, maxHeight: `${Math.min(300, up ? r.top - 12 : below)}px`, top: up ? 'auto' : `${r.bottom + 4}px`, bottom: up ? `${window.innerHeight - r.top + 4}px` : 'auto' })
    }
    fit()
    window.addEventListener('scroll', fit, true); window.addEventListener('resize', fit)
    return () => { window.removeEventListener('scroll', fit, true); window.removeEventListener('resize', fit) }
  }, [open, rows])
  useEffect(() => { if (open) box.current?.querySelector('.sel')?.scrollIntoView({ block: 'nearest' }) }, [sel, open])
  return (
    <>
      <input ref={input} className="input" role="combobox" aria-expanded={open} aria-label={label} autoComplete="off" autoFocus={autoFocus} disabled={disabled} value={open ? q : cur?.name || ''} placeholder={cur ? cur.name : placeholder} title={cur?.name}
        onFocus={() => { setOpen(true); setSel(0) }} onClick={() => setOpen(true)} onBlur={() => setTimeout(close, 150)} onChange={(e) => { setQ(e.target.value); setOpen(true); setSel(0) }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setSel((s) => Math.min(rows - 1, s + 1)) } else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(0, s - 1)) }
          else if (e.key === 'Enter' && open && rows) { e.preventDefault(); pick(sel) } else if (e.key === 'Escape' && open) { e.stopPropagation(); close() }
          else if (e.key === 'Backspace' && !q && value) onChange('')
        }} />
      {open && createPortal(
        <div ref={box} className="bk-pick popover" role="listbox">
          {list.map((o, i) => <div key={o.id} role="option" aria-selected={i === sel} className={`picker-opt ${i === sel ? 'sel' : ''}`} onMouseDown={(e) => { e.preventDefault(); pick(i); input.current?.blur() }} onMouseEnter={() => setSel(i)}><span className="small grow"><b>{o.name}</b>{o.sub && <span className="tiny muted" style={{ display: 'block' }}>{o.sub}</span>}</span>{o.right && <span className="tiny num muted">{o.right}</span>}</div>)}
          {!list.length && !onNew && <div className="small muted" style={{ padding: 10 }}>{empty}</div>}
          {onNew && <div role="option" aria-selected={sel === list.length} className={`picker-opt ${sel === list.length ? 'sel' : ''}`} onMouseDown={(e) => { e.preventDefault(); pick(list.length); input.current?.blur() }} onMouseEnter={() => setSel(list.length)}><span className="small row gap-s"><Plus size={13} /><b>{newLabel || 'Add new'}{q.trim() ? `: ${q.trim()}` : ''}</b></span></div>}
        </div>, document.body)}
    </>
  )
}
export function AccountPicker({ accounts, value, onChange, balances, placeholder = 'Type to search ledgers…', autoFocus, filter, label, disabled }) {
  const options = accounts.filter((a) => !filter || filter(a)).map((a) => ({ id: a.id, name: a.name, sub: `${L.GROUPS[a.group]?.label}${a.gstin ? ` · ${maskGstin(a.gstin)}` : ''}`, right: balances ? drcr(balances.get(a.id)?.closing || 0) : '' }))
  return <Picker options={options} value={value} onChange={onChange} placeholder={placeholder} autoFocus={autoFocus} label={label} disabled={disabled} />
}
// Ledgers of these books, sorted by name. groups: only these account groups.
export function LedgerPicker({ groups, filter, ...p }) {
  const { books, eid } = useBooks()
  const accounts = useMemo(() => L.accountsOf(books, eid).sort((a, b) => a.name.localeCompare(b.name)), [books, eid])
  return <AccountPicker accounts={accounts} filter={(a) => (!groups || groups.includes(a.group)) && (!filter || filter(a))} {...p} />
}
export function PartyPicker({ supplier, both, ...p }) {
  const { books, eid } = useBooks()
  const options = useMemo(() => L.accountsOf(books, eid).filter((a) => (both ? ['sundry_debtors', 'sundry_creditors'].includes(a.group) : a.group === (supplier ? 'sundry_creditors' : 'sundry_debtors'))).sort((a, b) => a.name.localeCompare(b.name)).map((a) => ({ id: a.id, name: a.name, sub: [both && (a.group === 'sundry_creditors' ? 'Supplier' : 'Customer'), a.gstin ? maskGstin(a.gstin) : 'No GSTIN'].filter(Boolean).join(' · ') })), [books, eid, supplier, both])
  return <Picker options={options} placeholder={supplier ? 'Choose supplier…' : 'Choose customer…'} {...p} />
}
// Items that can be used. An item with sub items opens as its sub items (shown under their full names).
export function useItemOptions(date, placeId) {
  const { books, eid, asOf, st } = useBooks()
  return useMemo(() => {
    if (!st.inventory) return []
    const state = runStock(books, eid, date && date <= asOf ? date : asOf)
    return tradeItems(books, eid).sort((a, b) => a.name.localeCompare(b.name)).map((i) => {
      const s = state.get(i.id), here = placeId ? s?.places.get(placeId) || 0 : s?.qty || 0
      return { id: i.id, name: i.name, sub: [i.code, i.brand, `GST ${i.rate}%`].filter(Boolean).join(' · '), right: `${qtyText(here)} ${i.unit}`, find: `${i.barcode || ''} ${i.hsn || ''} ${i.category || ''}`, here, item: i }
    })
  }, [books, eid, date, placeId, asOf, st.inventory])
}
export { subItems }

// ───────────── number inputs ─────────────
// Amount in paise. Accepts 25,000, 1200*3, 2.5k and 1.2L.
export function Money({ value, onChange, placeholder = '0.00', className = '', ...p }) {
  const [txt, setTxt] = useState(value ? String(value / 100) : '')
  useEffect(() => { if (!value) { if (parseAmount(txt)) setTxt('') } else { const cur = parseAmount(txt); if (cur == null || toPaise(cur) !== value) setTxt(String(value / 100)) } }, [value]) // eslint-disable-line
  const v = parseAmount(txt)
  return <input {...p} inputMode="decimal" className={`input num right ${txt && v == null ? 'err' : ''} ${className}`} value={txt} placeholder={placeholder} title={p.title || 'You can type 25,000, 1200*3, 2.5k or 1.2L'} onChange={(e) => { setTxt(e.target.value); const x = parseAmount(e.target.value); onChange(x == null ? 0 : toPaise(x)) }} onBlur={() => { if (v != null) setTxt(String(v)) }} />
}
// A plain number kept as typed text, so "2." and "0.5" can be entered.
export const Num = ({ value, onChange, className = '', ...p }) => <input {...p} inputMode="decimal" className={`input num right ${className}`} value={value ?? ''} onChange={(e) => { if (/^-?\d*\.?\d*$/.test(e.target.value)) onChange(e.target.value) }} />
export const DateInput = ({ value, onChange, ...p }) => <input type="date" className="input" value={value || ''} onChange={(e) => onChange(e.target.value)} {...p} />
export const Select = ({ value, onChange, options, blank, ...p }) => (
  <select className="select" value={value ?? ''} onChange={(e) => onChange(e.target.value)} {...p}>
    {blank != null && <option value="">{blank}</option>}
    {options.map((o) => { const [v, l] = Array.isArray(o) ? o : [o, o]; return <option key={v} value={v}>{l}</option> })}
  </select>
)
export const RATE_OPTIONS = [0, 5, 12, 18, 28, 40].map((r) => [r, `${r}%`])

// ───────────── list ─────────────
// cols: [{ h, c: (row) => node, amt, csv: (row) => text, w }]   search: (row) => text   tabs: [[key, label, test, tone?]]
export function DataTable({ rows, cols, onRow, search, placeholder = 'Search', tabs, tab, onTab, tools, empty = 'Nothing here yet', emptyHelp, file, foot, rowKey = (r) => r.id, size = 50, title }) {
  const [q, setQ] = useState(''); const [n, setN] = useState(size); const [own, setOwn] = useState(tabs?.[0]?.[0])
  const active = onTab ? tab : own
  const test = tabs?.find((t) => t[0] === active)?.[2]
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const shown = rows.filter((r) => (!test || test(r)) && (!words.length || words.every((w) => search(r).toLowerCase().includes(w))))
  const out = cols.filter((c) => c.csv)
  return (
    <Tile pad={false} title={title}>
      {(search || tabs || tools || file) && (
        <div className="bk-tools">
          {tabs && <Seg value={active} onChange={(v) => { setN(size); (onTab || setOwn)(v) }} options={tabs.map(([k, l, t]) => [k, t ? `${l} (${rows.filter(t).length})` : l])} />}
          {search && <label className="search-pill"><Search size={14} /><input value={q} onChange={(e) => { setQ(e.target.value); setN(size) }} placeholder={placeholder} aria-label={placeholder} /></label>}
          <span className="grow" />
          {tools}
          {file && shown.length > 0 && <Button size="sm" icon={Download} onClick={() => download(`${file}.csv`, toCsv([out.map((c) => c.h), ...shown.map((r) => out.map((c) => c.csv(r)))]))}>CSV</Button>}
        </div>
      )}
      {!shown.length ? <Empty title={rows.length ? 'Nothing matches' : empty}>{!rows.length && emptyHelp}</Empty> : (
        <div className="table-wrap"><table className="table dense"><thead><tr>{cols.map((c, i) => <th key={i} className={c.amt ? 'amt' : ''} style={c.w ? { width: c.w } : undefined}>{c.h}</th>)}</tr></thead>
          <tbody>{shown.slice(0, n).map((r) => <tr key={rowKey(r)} className={onRow ? 'click' : ''} tabIndex={onRow ? 0 : undefined} onClick={onRow ? () => onRow(r) : undefined} onKeyDown={onRow ? (e) => { if (e.key === 'Enter' && e.target === e.currentTarget) onRow(r) } : undefined}>{cols.map((c, i) => <td key={i} className={c.amt ? 'amt' : 'small'}>{c.c(r)}</td>)}</tr>)}{foot?.(shown)}</tbody></table></div>
      )}
      {shown.length > n && <div className="center" style={{ padding: 10 }}><Button size="sm" onClick={() => setN(n + size)}>Show more ({shown.length - n} left)</Button></div>}
    </Tile>
  )
}
export const Stat = ({ label, value, hint, tone, onClick, on }) => (
  <button type="button" className={`bk-stat ${on ? 'on' : ''}`} onClick={onClick} disabled={!onClick}><span className="tiny muted">{label}</span><b className="num" style={tone ? { color: `var(--${tone})` } : undefined}>{value}</b>{hint && <span className="tiny faint">{hint}</span>}</button>
)
export const Stage = ({ stage }) => <Chip tone={stage.tone} dot>{stage.label}</Chip>
// Title line of a screen: what it is for, and its main button.
export const Head = ({ title, help, children }) => <div className="bk-headline"><div className="grow"><h2>{title}</h2>{help && <p className="small muted">{help}</p>}</div>{children}</div>

// ───────────── messages and saving ─────────────
export function Problems({ errors = [], warnings = [], show = true }) {
  if (!(show && errors.length) && !warnings.length) return null
  return (
    <div className="col gap-s" role="status">
      {show && errors.map((e) => <div key={e} className="bk-msg bad"><AlertTriangle size={14} />{e}</div>)}
      {warnings.map((w) => <div key={w} className="bk-msg warn"><Info size={14} />{w}</div>)}
    </div>
  )
}
export const Note = ({ children }) => <p className="tiny faint row top gap-s"><Info size={12} style={{ flex: 'none', marginTop: 2 }} /><span>{children}</span></p>

// Runs a save and reports it. A possible duplicate is asked about first instead of failing.
export function useEnter() {
  const toast = useToast()
  const [ask, setAsk] = useState(null)
  const enter = (fn, ok, after) => {
    const go = (confirmed) => {
      try {
        const r = fn(confirmed)
        if (ok) toast(typeof ok === 'function' ? ok(r) : ok, 'ok')
        after?.(r)
        return r
      } catch (e) {
        if (e.code === 'DUPLICATE' && e.details?.duplicates && !confirmed) { setAsk({ text: e.message, go: () => go(true) }); return undefined }
        toast(e.message || 'Something went wrong', ['FORBIDDEN', 'MAKER_CHECKER'].includes(e.code) ? 'warn' : 'bad')
        return undefined
      }
    }
    return go(false)
  }
  const dialog = ask && <Confirm title="Possible duplicate" body={<span className="small">{ask.text}</span>} confirmLabel="Not a duplicate, save it" onClose={() => setAsk(null)} onConfirm={() => { setAsk(null); ask.go() }} />
  return { enter, dialog }
}
export const enteredText = (what) => (r) => (r.status === 'posted' ? `${what} posted${r.number ? ` as ${r.number}` : ''}` : r.status === 'submitted' ? `${what} sent for approval` : `${what} saved as a draft`)
// Draft, submit for approval, or post (partners only). Every voucher and checked stock document uses these buttons.
export function EntryButtons({ onSave, draft = true, size = '' }) {
  const { user } = useSession()
  const direct = can(user, 'accounting.post_direct')
  return (
    <>
      {draft && <Button size={size} icon={Save} onClick={() => onSave('draft')}>Save draft</Button>}
      <Button size={size} variant={direct ? '' : 'primary'} icon={Send} onClick={() => onSave('submit')}>Submit for approval</Button>
      {direct && <Button size={size} variant="primary" icon={CheckCheck} onClick={() => onSave('post')} title="Recorded as approved by you">Post now</Button>}
    </>
  )
}
// A button that asks for a reason before it acts.
export function AskReason({ label, title, body, icon, tone = 'primary', variant = '', size = '', confirmLabel, placeholder, optional, onDone }) {
  const [open, setOpen] = useState(false)
  return <><Button size={size} variant={variant} icon={icon} onClick={() => setOpen(true)}>{label}</Button>
    {open && <Confirm title={title || label} body={body && <span className="small">{body}</span>} input={{ label: optional ? 'Note (optional)' : 'Reason', required: !optional, placeholder }} tone={tone} confirmLabel={confirmLabel || label} onClose={() => setOpen(false)} onConfirm={(v) => { setOpen(false); onDone(v) }} />}</>
}
// The entry a form will make, worked out by the same builder the save uses.
export function EntryPreview({ build }) {
  const { books, eid } = useBooks()
  const accs = L.accountMap(books)
  const out = useMemo(() => { try { const v = build(); return { v, errs: L.validateJournal(books, { ...v, entityId: eid }) } } catch (e) { return { error: e.message } } }, [build, books, eid])
  if (out.error) return <div className="small muted">{out.error}</div>
  const t = L.sumLines(out.v.lines)
  return (
    <>
      <table className="table dense"><thead><tr><th>Ledger</th><th className="amt">Debit</th><th className="amt">Credit</th></tr></thead>
        <tbody>{out.v.lines.map((l, i) => <tr key={i}><td className="small">{accs.get(l.accountId)?.name || '—'}{l.memo && <div className="tiny faint">{l.memo}</div>}</td><td className="amt">{l.dr ? inrP(l.dr) : ''}</td><td className="amt">{l.cr ? inrP(l.cr) : ''}</td></tr>)}
          <tr className="total"><td className="small">{t.dr === t.cr ? <span className="row gap-s"><Check size={13} style={{ color: 'var(--ok)' }} />Balanced</span> : <span className="row gap-s"><X size={13} style={{ color: 'var(--bad)' }} />Not balanced</span>}</td><td className="amt">{inrP(t.dr)}</td><td className="amt">{inrP(t.cr)}</td></tr></tbody></table>
      {out.errs.map((e) => <div key={e.message} className="bk-msg bad mt-s"><AlertTriangle size={14} />{e.message}</div>)}
    </>
  )
}
// Keeps an unfinished form while the user looks at another screen. It stays in this browser tab only.
export function useDraft(key, blank) {
  const [f, setF] = useState(() => { try { return JSON.parse(sessionStorage.getItem(key)) || blank() } catch { return blank() } })
  const [kept, setKept] = useState(() => { try { return !!sessionStorage.getItem(key) } catch { return false } })
  const first = useRef(JSON.stringify(f))
  useEffect(() => { const now = JSON.stringify(f); if (now !== first.current) { try { sessionStorage.setItem(key, now) } catch { /* storage is full or blocked */ } } }, [f, key])
  const clear = () => { try { sessionStorage.removeItem(key) } catch { /* ignore */ } }
  const reset = (next = blank()) => { clear(); first.current = JSON.stringify(next); setKept(false); setF(next) }
  return { f, setF, set: (patch) => setF((x) => ({ ...x, ...patch })), kept, clear, reset }
}
export const useCan = (perm) => { const { user } = useSession(); return can(user, perm) }
export { useApi }
