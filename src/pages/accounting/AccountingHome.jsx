import { useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { BookOpen, Building2 } from 'lucide-react'
import { useDb, useSession, useToday } from '../../store/hooks.js'
import { PageHeader, Tile, Chip, Empty } from '../../components/ui.jsx'
import { Sparkline } from '../../components/viz.jsx'
import { canSeeEntity, can } from '../../domain/rbac.js'
import * as L from '../../domain/ledger.js'
import { reconciliation, bankState } from '../../domain/bankrec.js'
import { inrShort } from '../../lib/format.js'
import { fyOf, addDays, fmtShort } from '../../lib/dates.js'

const BOOK_TONES = [['indigo', '#4f46e5'], ['teal', '#0d9488'], ['violet', '#7c3aed'], ['blue', '#2563eb'], ['emerald', '#059669'], ['amber', '#d97706']]

export default function AccountingHome() {
  const { db } = useDb(); const { user } = useSession(); const today = useToday(); const nav = useNavigate()
  const list = useMemo(() => {
    const ents = [...db.entities.filter((e) => e.booksEnabled && canSeeEntity(db, user, e.id)), ...(can(user, 'accounting.firm_books') ? [db.firmEntity] : [])]
    const fy = fyOf(today)
    return ents.map((e) => {
      const series = L.monthlySeries(db.books, e.id, fy).filter((m) => m.key <= today.slice(0, 7))
      const pending = db.books.journals.filter((j) => j.entityId === e.id && j.status !== 'posted').length
      const bank = L.accountsOf(db.books, e.id).find((a) => a.group === 'bank_accounts')
      const rec = bank && bankState(db.books, bank.id).statement.startDate ? reconciliation(db.books, e.id, bank.id, addDays(today, -1)) : null
      const last = db.books.journals.filter((j) => j.entityId === e.id && j.status === 'posted').reduce((m, j) => (j.date > m ? j.date : m), '')
      return { e, series, pending, rec, last, st: db.books.settings[e.id], ytd: series.reduce((s, m) => s + m.sales, 0) }
    })
  }, [db, user, today])
  const others = db.entities.filter((e) => !e.booksEnabled && canSeeEntity(db, user, e.id))
  return (
    <>
      <PageHeader title="Accounting" subtitle="Each client is a separate legal-entity book — select one to work in. The firm’s own books are kept apart." />
      {!list.length && <Empty icon={BookOpen} title="No books you can access" />}
      <div className="grid g3">
        {list.map(({ e, series, pending, rec, last, st, ytd }, idx) => {
          const [tileTone, sparkTone] = BOOK_TONES[idx % BOOK_TONES.length]
          return (
          <Tile key={e.id} className={`tile-t-${tileTone}`} onClick={() => nav(`/accounting/${e.id}`)} title={e.id === db.firm.entityId ? 'Firm’s own books' : e.type}>
            <div className="row sb"><b style={{ fontSize: 15 }}>{e.tradeName}</b>{st.inventory && <Chip tone="info">Inventory</Chip>}</div>
            <div className="row sb mt-s"><div><div className="small muted">Sales YTD</div><b className="num">{inrShort(ytd / 100)}</b></div><Sparkline data={series.map((m) => m.sales)} width={120} height={34} tone={sparkTone} /></div>
            <div className="row wrap gap-s mt-s">{pending ? <Chip tone="violet" dot>{pending} unposted</Chip> : <Chip tone="ok" dot>All posted</Chip>}{rec && <Chip tone={rec.unmatchedStmt.length ? 'warn' : 'ok'} dot>{rec.unmatchedStmt.length + rec.unmatchedBook.length} bank exceptions</Chip>}{st.lockedUpTo && <Chip>Locked to {fmtShort(st.lockedUpTo)}</Chip>}</div>
            <div className="tiny faint mt-s">Last posting {fmtShort(last)} · {st.fys.length} FY(s)</div>
          </Tile>
          )
        })}
      </div>
      {others.length > 0 && <Tile title="Clients whose books are kept elsewhere" className="mt"><div className="row wrap gap-s">{others.map((e) => <button key={e.id} className="chip t-neutral" style={{ border: 0 }} onClick={() => nav(`/clients/${e.id}`)}><Building2 size={12} />{e.tradeName}</button>)}</div><p className="tiny faint mt-s">Enable books per client when you take on bookkeeping; opening balances import from Tally/Excel with a validation preview (roadmap).</p></Tile>}
    </>
  )
}
