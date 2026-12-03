// Small pieces shared by the HRMS screens.
import { Download } from 'lucide-react'
import { Button, Empty } from '../../components/ui.jsx'
import { download, toCsv } from '../../lib/csv.js'

export const exportCsv = (name, { head, rows }) => download(`${name}.csv`, toCsv([head, ...rows]))
export const ExportButton = ({ name, data, label = 'Export CSV' }) => <Button size="sm" icon={Download} disabled={!data.rows.length} onClick={() => exportCsv(name, data)}>{label}</Button>

export function Table({ head, rows, empty = 'Nothing yet' }) {
  if (!rows.length) return <Empty title={empty} />
  return (
    <div className="table-wrap"><table className="table dense">
      <thead><tr>{head.map((h, i) => <th key={i}>{h}</th>)}</tr></thead>
      <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, k) => <td key={k} className="small">{c === '' || c == null ? '—' : c}</td>)}</tr>)}</tbody>
    </table></div>
  )
}

export const Lines = ({ lines }) => lines.map(([k, v]) => <div key={k} className="row sb small" style={{ padding: '3px 0' }}><span className="muted">{k}</span><span className="num">{v}</span></div>)
