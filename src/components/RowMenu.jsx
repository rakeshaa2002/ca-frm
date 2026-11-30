// The ⋮ menu at the end of a table row. It renders into <body>, so a scrolling table cannot cut it off.
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { EllipsisVertical } from 'lucide-react'
import { IconButton } from './ui.jsx'

export default function RowMenu({ label, items }) {
  const [at, setAt] = useState(null) // the button's position while the menu is open
  const wrap = useRef(null); const menu = useRef(null)
  const button = () => wrap.current?.querySelector('button')
  const close = (focus) => { setAt(null); if (focus) button()?.focus() }
  const open = !!at

  // keep the menu on screen: below the button when there is room, otherwise above it
  useLayoutEffect(() => {
    if (!at || !menu.current) return
    const m = menu.current.getBoundingClientRect()
    menu.current.style.left = `${Math.max(8, at.right - m.width)}px`
    menu.current.style.top = `${at.bottom + 4 + m.height > window.innerHeight - 8 ? Math.max(8, at.top - m.height - 4) : at.bottom + 4}px`
    menu.current.querySelector('button')?.focus({ preventScroll: true })
  }, [at])
  useEffect(() => {
    if (!open) return
    const outside = (e) => { if (!menu.current?.contains(e.target) && !wrap.current?.contains(e.target)) setAt(null) }
    const away = () => { const r = button()?.getBoundingClientRect(); if (!r || Math.abs(r.top - at.top) > 4 || Math.abs(r.right - at.right) > 4) setAt(null) } // only when the button itself has moved
    document.addEventListener('mousedown', outside); window.addEventListener('scroll', away, true); window.addEventListener('resize', away)
    return () => { document.removeEventListener('mousedown', outside); window.removeEventListener('scroll', away, true); window.removeEventListener('resize', away) }
  }, [open, at])
  const onKeyDown = (e) => {
    if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); close(true) }
    if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return
    e.preventDefault()
    const all = [...menu.current.querySelectorAll('button')]
    all[(all.indexOf(document.activeElement) + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length].focus()
  }

  if (!items.length) return null
  return (
    <span ref={wrap}>
      <IconButton icon={EllipsisVertical} label={label} className="sm" aria-haspopup="menu" aria-expanded={open} onClick={() => setAt(open ? null : button().getBoundingClientRect())} />
      {open && createPortal(
        <div ref={menu} className="popover row-menu" role="menu" aria-label={label} onKeyDown={onKeyDown}>
          {items.map(({ label: text, icon: I, onClick }) => <button key={text} type="button" role="menuitem" onClick={() => { close(true); onClick() }}><I size={14} />{text}</button>)}
        </div>, document.body)}
    </span>
  )
}
