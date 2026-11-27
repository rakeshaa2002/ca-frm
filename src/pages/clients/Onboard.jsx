import { useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { UploadCloud, FileText, ScanText, CheckCircle2, AlertTriangle, ArrowLeft, Sparkles } from 'lucide-react'
import { useApi, useRun, useToday } from '../../store/hooks.js'
import { PageHeader, Tile, Chip, Button, Field, Check2 } from '../../components/ui.jsx'
import { sampleDocs, extractFromFile, mergeFields, NEEDS_REVIEW } from '../../domain/extract.js'
import { generateObligations, ruleSetsFor, CATEGORIES } from '../../domain/compliance.js'
import { SERVICES } from '../../data/templates.js'
import { coversCategory } from '../../data/seed/entities.js'
import { isPan, isGstin, isTan, isCin, STATES, panHolderType } from '../../lib/validate.js'
import { sha256Hex } from '../../lib/csv.js'
import { fyOf } from '../../lib/dates.js'

const FIELDS = [['legalName', 'Legal name'], ['tradeName', 'Trade name'], ['type', 'Entity type'], ['pan', 'PAN'], ['gstin', 'GSTIN'], ['tan', 'TAN'], ['cin', 'CIN'], ['incorporatedOn', 'Incorporated on'], ['address', 'Registered address'], ['stateCode', 'State']]
const SUGGEST = { 'Pvt Ltd': ['gst_monthly', 'tds', 'roc_annual', 'stat_audit', 'itr', 'bookkeeping'], LLP: ['gst_monthly', 'tds', 'itr'], Individual: ['itr'], Proprietorship: ['gst_monthly', 'itr', 'bookkeeping'], Partnership: ['gst_monthly', 'tds', 'itr'] }

export default function Onboard() {
  const today = useToday(); const nav = useNavigate(); const api = useApi(); const run = useRun()
  const [results, setResults] = useState([]); const [over, setOver] = useState(false); const [busy, setBusy] = useState(false)
  const [vals, setVals] = useState({}); const [verified, setVerified] = useState({}); const [services, setServices] = useState(null)
  const [contact, setContact] = useState({ contactName: '', phone: '', email: '', whatsappConsent: true })
  const fileRef = useRef(null)
  const merged = useMemo(() => mergeFields(results), [results])
  const value = (k) => vals[k] ?? merged.fields[k]?.value ?? ''
  const conf = (k) => (vals[k] != null && vals[k] !== merged.fields[k]?.value ? 1 : merged.fields[k]?.confidence ?? null)
  const ingest = async (files) => {
    setBusy(true)
    const out = []
    for (const f of files) {
      const r = extractFromFile(f, today)
      if (f.arrayBuffer) try { r.sha256 = await sha256Hex(await f.arrayBuffer()) } catch { /* ignore */ }
      out.push({ ...r, file: f.name })
    }
    setTimeout(() => { setResults((x) => [...x, ...out]); setBusy(false) }, 700)
  }
  const type = value('type') || (isPan(value('pan')) ? ({ C: 'Pvt Ltd', F: 'LLP', P: 'Individual', T: 'Trust' }[value('pan')[3]] || '') : '')
  const svc = services || SUGGEST[type] || ['itr']
  const draft = { id: 'preview', type, stateCode: value('stateCode') || '29', tan: value('tan'), turnoverCr: 1, gstins: value('gstin') ? [{ gstin: value('gstin'), frequency: 'monthly' }] : [], flags: { employees: !!value('tan'), advanceTax: true }, services: svc }
  const fy = fyOf(today)
  const obs = useMemo(() => (type ? generateObligations(draft, fy, ruleSetsFor(fy)).filter((o) => coversCategory(draft, o.category) && o.dueDate >= today) : []), [type, value('gstin'), value('tan'), svc.join(','), today]) // eslint-disable-line
  const provenance = FIELDS.filter(([k]) => value(k)).map(([k, label]) => ({ key: k, label, value: value(k), confidence: conf(k) ?? 1, source: merged.fields[k]?.source || 'Entered manually', verified: !!verified[k] || (conf(k) ?? 1) >= NEEDS_REVIEW, edited: vals[k] != null }))
  const unverified = provenance.filter((p) => !p.verified)
  const errors = { pan: value('pan') && !isPan(value('pan')) && 'Invalid PAN', gstin: value('gstin') && !isGstin(value('gstin')) && 'Invalid GSTIN / checksum', tan: value('tan') && !isTan(value('tan')) && 'Invalid TAN', cin: value('cin') && !isCin(value('cin')) && 'Invalid CIN', link: value('gstin') && value('pan') && value('gstin').slice(2, 12) !== value('pan') && 'GSTIN does not contain this PAN' }
  const create = () => {
    const r = run(() => api.clients.create({ legalName: value('legalName').replace(/\b\w+/g, (w) => (w.length > 3 ? w[0] + w.slice(1).toLowerCase() : w)), tradeName: value('tradeName'), type, pan: value('pan'), gstin: value('gstin'), tan: value('tan'), cin: value('cin'), address: value('address'), stateCode: value('stateCode') || '29', city: (value('address').match(/(Bengaluru|Chennai|Hyderabad|Mumbai|Mysuru|Coimbatore)/) || [])[1] || '', incorporatedOn: value('incorporatedOn'), employees: !!value('tan'), ...contact }, { provenance, services: svc }), (x) => `Client created — ${x.obligations} obligations mapped, ${x.tasks} tasks generated`)
    if (r) nav(`/clients/${r.entityId}`)
  }
  return (
    <>
      <PageHeader title="Onboard a client" subtitle="Drop the PAN card, incorporation certificate or GST certificate — fields are extracted, you verify, and the compliance calendar is mapped automatically." actions={<Button variant="ghost" icon={ArrowLeft} onClick={() => nav('/clients')}>Back</Button>} />
      <div className="grid" style={{ gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1.25fr)', alignItems: 'start' }}>
        <div className="col gap-l">
          <div className={`tile ${over ? 'click' : ''}`} style={{ borderStyle: 'dashed', borderWidth: 2, borderColor: over ? 'var(--accent)' : 'var(--line)', textAlign: 'center' }} onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); ingest([...e.dataTransfer.files]) }}>
            <div className="tile-b col" style={{ alignItems: 'center', padding: 28 }}>
              <UploadCloud size={36} style={{ color: 'var(--accent)' }} />
              <b>Drag & drop documents here</b><span className="small muted">PAN card, Certificate of Incorporation, GST REG-06, Form 26AS</span>
              <input ref={fileRef} type="file" multiple hidden onChange={(e) => ingest([...e.target.files])} />
              <Button size="sm" onClick={() => fileRef.current.click()}>Choose files</Button>
              {busy && <div className="row small"><ScanText size={14} className="faint" />Reading documents…</div>}
            </div>
          </div>
          <Tile title="Try with sample documents">
            <div className="col gap-s">{sampleDocs(today).map((s) => <button key={s.id} className="persona" onClick={() => ingest([{ name: s.file, size: 120000 }])}><FileText size={18} className="faint" /><span className="grow"><b className="small">{s.kind}</b><span className="tiny muted" style={{ display: 'block' }}>{s.file}</span></span><Sparkles size={14} /></button>)}</div>
            <p className="tiny faint mt-s">Demo: sample files return their known fields; other files return low-confidence placeholders (OCR service not connected in this MVP).</p>
          </Tile>
          {results.length > 0 && <Tile title="Processed">{results.map((r, i) => <div key={i} className="row small" style={{ padding: '4px 0' }}><FileText size={14} className="faint" /><span className="grow ellipsis">{r.file}</span><Chip tone={r.simulated ? 'warn' : 'ok'}>{r.kind}</Chip></div>)}{merged.conflicts.map((c, i) => <div key={i} className="row small" style={{ color: 'var(--warn)' }}><AlertTriangle size={13} />{c.key}: “{c.a.value}” vs “{c.b.value}” — higher confidence kept</div>)}</Tile>}
        </div>
        <div className="col gap-l">
          <Tile title="Extracted fields — verify before creating" action={unverified.length ? <Chip tone="warn" dot>{unverified.length} to verify</Chip> : results.length ? <Chip tone="ok" dot>Verified</Chip> : null}>
            {FIELDS.map(([k, label]) => {
              const c = conf(k); const low = c != null && c < NEEDS_REVIEW
              return (
                <div key={k} className="row top" style={{ padding: '5px 0' }}>
                  <div style={{ width: 140 }} className="small muted">{label}</div>
                  <div className="grow col gap-s">
                    {k === 'stateCode' ? <select className="select" value={value(k) || '29'} onChange={(e) => setVals({ ...vals, [k]: e.target.value })}>{Object.entries(STATES).map(([code, s]) => <option key={code} value={code}>{s.name}</option>)}</select>
                      : k === 'type' ? <select className="select" value={type} onChange={(e) => setVals({ ...vals, type: e.target.value })}><option value="">—</option>{['Pvt Ltd', 'Public Ltd', 'LLP', 'Partnership', 'Proprietorship', 'Individual', 'Trust'].map((t) => <option key={t}>{t}</option>)}</select>
                      : <input className={`input ${['pan', 'gstin', 'tan', 'cin'].includes(k) ? 'mono' : ''} ${errors[k] ? 'err' : ''}`} value={value(k)} onChange={(e) => setVals({ ...vals, [k]: ['pan', 'gstin', 'tan', 'cin'].includes(k) ? e.target.value.toUpperCase() : e.target.value })} />}
                    {merged.fields[k] && <span className="tiny faint" title={merged.fields[k].source}>{merged.fields[k].source}</span>}
                    {errors[k] && <span className="tiny" style={{ color: 'var(--bad)' }}>{errors[k]}</span>}
                    {k === 'pan' && isPan(value('pan')) && <span className="tiny faint">Holder type from PAN: {panHolderType(value('pan'))}</span>}
                  </div>
                  <div style={{ width: 120 }} className="row gap-s">{c != null && <Chip tone={c >= NEEDS_REVIEW ? 'ok' : c >= 0.6 ? 'warn' : 'bad'}>{Math.round(c * 100)}%</Chip>}{low && <label className="row tiny"><input type="checkbox" checked={!!verified[k]} onChange={(e) => setVerified({ ...verified, [k]: e.target.checked })} />verified</label>}</div>
                </div>
              )
            })}
            {errors.link && <Chip tone="bad">{errors.link}</Chip>}
          </Tile>
          <Tile title="Primary contact & consent">
            <div className="form-grid"><Field label="Name"><input className="input" value={contact.contactName} onChange={(e) => setContact({ ...contact, contactName: e.target.value })} /></Field><Field label="Mobile"><input className="input" value={contact.phone} onChange={(e) => setContact({ ...contact, phone: e.target.value })} /></Field><Field label="Email"><input className="input" value={contact.email} onChange={(e) => setContact({ ...contact, email: e.target.value })} /></Field><label className="row small" style={{ marginTop: 22 }}><input type="checkbox" checked={contact.whatsappConsent} onChange={(e) => setContact({ ...contact, whatsappConsent: e.target.checked })} />WhatsApp consent recorded</label></div>
          </Tile>
          <Tile title="Services & compliance calendar">
            <div className="row wrap gap-s mb">{Object.entries(SERVICES).filter(([k]) => !['llp_registration', 'company_incorporation'].includes(k)).map(([k, s]) => <Check2 key={k} done={svc.includes(k)} onClick={() => setServices(svc.includes(k) ? svc.filter((x) => x !== k) : [...svc, k])}>{s.name}</Check2>)}</div>
            <div className="small"><b>{obs.length}</b> obligations will be created for the rest of {fy.label} from the current rule set{obs.length ? ':' : ''}</div>
            <div className="row wrap gap-s mt-s">{CATEGORIES.map((c) => { const n = obs.filter((o) => o.category === c).length; return n ? <Chip key={c} tone="accent">{c} · {n}</Chip> : null })}</div>
            <div className="tiny faint mt-s">Tasks are generated for anything due in the next 30 days and assigned to the engagement team.</div>
          </Tile>
          <div className="row"><span className="grow small muted">{unverified.length ? `Tick “verified” for ${unverified.map((u) => u.label).join(', ')} — AI-extracted values need human confirmation.` : 'Extraction provenance and confidence are stored with the client record.'}</span><Button variant="primary" icon={CheckCircle2} disabled={!value('legalName') || !type || unverified.length > 0 || Object.values(errors).some(Boolean)} onClick={create}>Create client</Button></div>
        </div>
      </div>
    </>
  )
}
