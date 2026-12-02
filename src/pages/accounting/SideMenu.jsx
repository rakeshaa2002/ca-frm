// The accounting side menu: a rail of icons, a list for each icon, and a second list where an entry has one.
// Lists are drawn in <body> so nothing can cut them off. On phones the same menu opens as one scrolling panel.
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronRight, ChevronDown, Search } from 'lucide-react'
import { Drawer } from '../../components/ui.jsx'
import { screensOf } from './menu.js'

const GAP = 6
// Keeps a list beside what opened it and inside the window.
function place(el, left, top) {
  if (!el) return
  const r = el.getBoundingClientRect()
  el.style.left = `${Math.max(8, Math.min(left, window.innerWidth - r.width - 8))}px`
  el.style.top = `${Math.max(8, Math.min(top, window.innerHeight - r.height - 8))}px`
}

export default function SideMenu({ menu, current, go }) {
  const [open, setOpen] = useState(null) // key of the open group
  const [sub, setSub] = useState(null) // label of the open second list
  const rail = useRef(null), list = useRef(null), list2 = useRef(null)
  const group = menu.find((g) => g.key === open)
  const entry = group?.items.find((i) => i.label === sub)
  const activeKey = menu.find((g) => g.to === current?.to || g.items?.some((i) => i.to === current?.to || i.sub?.some((s) => s.to === current?.to)))?.key
  const railButton = (key) => rail.current?.querySelector(`[data-key="${key}"]`)
  const close = (focus) => { if (focus && open) railButton(open)?.focus(); setOpen(null); setSub(null) }

  useLayoutEffect(() => { if (open) { const b = railButton(open)?.getBoundingClientRect(); if (b) place(list.current, b.right + GAP, b.top - 4) } }, [open])
  useLayoutEffect(() => {
    if (!sub) return
    const row = list.current?.querySelector('[aria-expanded="true"]')?.getBoundingClientRect(), box = list.current?.getBoundingClientRect()
    if (row && box) place(list2.current, box.right + 4, row.top - 6)
  }, [sub])
  useEffect(() => {
    if (!open) return
    const outside = (e) => { if (![rail, list, list2].some((r) => r.current?.contains(e.target))) close() }
    const away = () => close()
    document.addEventListener('mousedown', outside); window.addEventListener('resize', away)
    return () => { document.removeEventListener('mousedown', outside); window.removeEventListener('resize', away) }
  }, [open]) // eslint-disable-line

  const pick = (to) => { close(); go(to) }
  const focusFirst = (ref) => setTimeout(() => ref.current?.querySelector('button')?.focus(), 0)
  const move = (e, ref) => {
    const all = [...ref.current.querySelectorAll('button')]
    const i = all.indexOf(document.activeElement)
    all[(i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus()
  }
  const keys = (ref) => (e) => {
    if (e.key === 'Escape') { e.preventDefault(); close(true) }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); move(e, ref) }
    if (e.key === 'ArrowRight' && ref === list && document.activeElement?.dataset.sub) { e.preventDefault(); setSub(document.activeElement.dataset.sub); focusFirst(list2) }
    if (e.key === 'ArrowLeft') { e.preventDefault(); if (ref === list2) { const b = list.current?.querySelector('[aria-expanded="true"]'); setSub(null); b?.focus() } else close(true) }
    if (e.key === 'Tab') close()
  }
  const toggle = (g) => { if (!g.items) return pick(g.to); setSub(null); setOpen(open === g.key ? null : g.key) }

  return (
    <nav className="bk-rail" ref={rail} aria-label="Accounting menu" onKeyDown={(e) => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); move(e, rail) } if (e.key === 'Escape') close(true) }}>
      {menu.map((g) => (
        <button key={g.key} type="button" data-key={g.key} className={`${activeKey === g.key ? 'on' : ''} ${open === g.key ? 'open' : ''}`} aria-haspopup={g.items ? 'menu' : undefined} aria-expanded={g.items ? open === g.key : undefined}
          onClick={(e) => { toggle(g); if (e.detail === 0 && g.items) focusFirst(list) }}
          onPointerEnter={(e) => { if (e.pointerType === 'mouse' && open && g.items && open !== g.key) { setSub(null); setOpen(g.key) } }}
          onKeyDown={(e) => { if (e.key === 'ArrowRight' && g.items) { e.preventDefault(); setSub(null); setOpen(g.key); focusFirst(list) } }}>
          <g.icon size={18} /><span>{g.label}</span>
        </button>
      ))}
      {group && createPortal(
        <div className="bk-fly" ref={list} role="menu" aria-label={group.label} onKeyDown={keys(list)}>
          {group.items.map((i, n) => (
            <div key={i.label}>
              {i.more && !group.items[n - 1]?.more && <div className="bk-line" />}
              <button type="button" role="menuitem" data-sub={i.sub ? i.label : undefined} aria-haspopup={i.sub ? 'menu' : undefined} aria-expanded={i.sub ? sub === i.label : undefined}
                className={i.to === current?.to || i.sub?.some((s) => s.to === current?.to) ? 'on' : ''}
                onPointerEnter={(e) => { if (e.pointerType === 'mouse') setSub(i.sub ? i.label : null) }}
                onClick={(e) => { if (!i.sub) return pick(i.to); setSub(i.label); if (e.detail === 0) focusFirst(list2) }}>
                <span className="grow">{i.label}</span>{i.sub && <ChevronRight size={14} />}
              </button>
            </div>
          ))}
        </div>, document.body)}
      {entry?.sub && createPortal(
        <div className="bk-fly" ref={list2} role="menu" aria-label={entry.label} onKeyDown={keys(list2)}>
          {entry.sub.map((s) => <button key={s.to} type="button" role="menuitem" className={s.to === current?.to ? 'on' : ''} onClick={() => pick(s.to)}>{s.label}</button>)}
        </div>, document.body)}
    </nav>
  )
}

// The whole menu in one panel, for phones.
export function MenuPanel({ menu, current, go, onClose }) {
  const [open, setOpen] = useState(menu.find((g) => g.items?.some((i) => i.to === current?.to || i.sub?.some((s) => s.to === current?.to)))?.key || 'sales')
  const pick = (to) => { onClose(); go(to) }
  const row = (s, deep) => <button key={s.to} type="button" className={`bk-item ${deep ? 'deep' : ''} ${s.to === current?.to ? 'on' : ''}`} onClick={() => pick(s.to)}>{s.label}</button>
  return (
    <Drawer title="Accounting menu" onClose={onClose}>
      <div className="bk-panel">
        {menu.map((g) => (
          <div key={g.key}>
            <button type="button" className="bk-head" aria-expanded={g.items ? open === g.key : undefined} onClick={() => (g.items ? setOpen(open === g.key ? null : g.key) : pick(g.to))}><g.icon size={18} /><span className="grow">{g.label}</span>{g.items && <ChevronDown size={16} style={{ transform: open === g.key ? 'rotate(180deg)' : undefined }} />}</button>
            {open === g.key && g.items?.map((i) => (i.sub ? <div key={i.label}><div className="bk-under">{i.label}</div>{i.sub.map((s) => row(s, true))}</div> : row(i)))}
          </div>
        ))}
      </div>
    </Drawer>
  )
}

// Type a few letters to jump to any screen.
export function FindScreen({ menu, go }) {
  const [q, setQ] = useState(''); const [sel, setSel] = useState(0); const [on, setOn] = useState(false)
  const input = useRef(null)
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const hits = words.length ? screensOf(menu).filter((s) => { const t = `${s.label} ${s.group} ${s.under || ''} ${s.find || ''}`.toLowerCase(); return words.every((w) => t.includes(w)) }).slice(0, 8) : []
  useEffect(() => {
    const h = (e) => { if (e.altKey && e.key.toLowerCase() === 'm') { e.preventDefault(); input.current?.focus() } }
    window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h)
  }, [])
  const pick = (s) => { setQ(''); setOn(false); input.current?.blur(); go(s.to) }
  return (
    <div className="bk-find">
      <Search size={14} />
      <input ref={input} value={q} placeholder="Find a screen (Alt+M)" aria-label="Find a screen" role="combobox" aria-expanded={on && hits.length > 0} aria-controls="bk-find-list" autoComplete="off"
        onFocus={() => setOn(true)} onBlur={() => setTimeout(() => setOn(false), 150)} onChange={(e) => { setQ(e.target.value); setSel(0); setOn(true) }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(0, Math.min(hits.length - 1, s + (e.key === 'ArrowDown' ? 1 : -1)))) }
          if (e.key === 'Enter' && hits[sel]) { e.preventDefault(); pick(hits[sel]) }
          if (e.key === 'Escape') { setQ(''); input.current?.blur() }
        }} />
      {on && words.length > 0 && (
        <div className="bk-hits popover" id="bk-find-list" role="listbox">
          {hits.map((s, i) => <button key={s.to} type="button" role="option" aria-selected={i === sel} className={i === sel ? 'sel' : ''} onMouseDown={(e) => { e.preventDefault(); pick(s) }} onMouseEnter={() => setSel(i)}><b>{s.label}</b><span className="tiny muted">{[s.group, s.under].filter(Boolean).join(' › ')}</span></button>)}
          {!hits.length && <div className="small muted" style={{ padding: 10 }}>No screen found</div>}
        </div>
      )}
    </div>
  )
}
