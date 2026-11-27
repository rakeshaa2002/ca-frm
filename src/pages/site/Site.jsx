import { useMemo, useRef, useState } from 'react'
import { useLocation, useParams, Link } from 'react-router-dom'
import { Phone, MessageCircle, CheckCircle2, Bot, Send, X, ShieldCheck, ChevronDown } from 'lucide-react'
import { useDb, api } from '../../store/hooks.js'
import { Button, Field, Chip } from '../../components/ui.jsx'
import { SERVICES } from '../../data/templates.js'
import { FAQ, botReply, redactPii, summarise, DISCLAIMER } from '../../domain/chatbot.js'
import { ENTITY_TYPES } from '../../domain/leads.js'

const uidKey = () => `web-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`

function EnquiryForm({ page, utm, loadedAt }) {
  const { db } = useDb()
  const [f, setF] = useState({ name: '', phone: '', email: '', service: page.service, entityType: 'Not yet registered', city: 'Bengaluru', callbackTime: 'Evening (5–7 pm)', consent: false, website: '' })
  const [errors, setErrors] = useState({}); const [state, setState] = useState(null); const [busy, setBusy] = useState(false)
  const key = useRef(uidKey())
  const submit = (e) => {
    e.preventDefault(); if (busy) return
    setBusy(true)
    setTimeout(() => {
      try {
        const res = api.leads.createPublic(f, { domain: db.site.domain, idempotencyKey: key.current, ip: 'visitor-browser', elapsedMs: Date.now() - loadedAt, channel: utm.medium === 'cpc' ? 'google_ads' : 'website', utm, pageUrl: `https://${db.site.domain}/${page.slug}`, referrer: document.referrer || (utm.source === 'google' ? 'https://www.google.com/' : '') })
        setState({ ok: true, res }); setErrors({})
      } catch (err) { setErrors(err.details || {}); setState({ ok: false, msg: err.message }) }
      setBusy(false)
    }, 450)
  }
  if (state?.ok) return (
    <div className="tile"><div className="tile-b col center" style={{ alignItems: 'center', padding: 28 }}>
      <CheckCircle2 size={40} style={{ color: 'var(--ok)' }} />
      <h3 style={{ fontSize: 20 }}>Thank you, {f.name.split(' ')[0]}!</h3>
      <p className="muted">{state.res.duplicate ? 'We already have your enquiry — we’ve added this to it.' : 'A Chartered Accountant from our team will call you within 2 business hours.'}</p>
      <p className="tiny faint">Reference {String(state.res.leadId || 'received').slice(-6).toUpperCase()} · you can opt out of follow-ups at any time.</p>
    </div></div>
  )
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })
  return (
    <form className="tile" onSubmit={submit} noValidate>
      <div className="tile-b col">
        <h3 style={{ fontSize: 18 }}>Get a free consultation</h3>
        <p className="small muted">Takes 30 seconds. No spam — we only call about your enquiry.</p>
        <Field label="Your name" error={errors.name}><input className={`input ${errors.name ? 'err' : ''}`} value={f.name} onChange={set('name')} autoComplete="name" /></Field>
        <div className="form-grid">
          <Field label="Mobile" error={errors.phone}><input className={`input ${errors.phone ? 'err' : ''}`} value={f.phone} onChange={set('phone')} inputMode="tel" autoComplete="tel" placeholder="10-digit mobile" /></Field>
          <Field label="Email (optional)" error={errors.email}><input className="input" value={f.email} onChange={set('email')} autoComplete="email" /></Field>
          <Field label="Service" error={errors.service}><select className="select" value={f.service} onChange={set('service')}>{Object.entries(SERVICES).map(([k, s]) => <option key={k} value={k}>{s.name}</option>)}</select></Field>
          <Field label="Business type"><select className="select" value={f.entityType} onChange={set('entityType')}>{ENTITY_TYPES.map((t) => <option key={t}>{t}</option>)}</select></Field>
          <Field label="City"><input className="input" value={f.city} onChange={set('city')} /></Field>
          <Field label="Best time to call"><select className="select" value={f.callbackTime} onChange={set('callbackTime')}>{['Morning (10–12)', 'Afternoon (12–5)', 'Evening (5–7 pm)', 'Any time'].map((t) => <option key={t}>{t}</option>)}</select></Field>
        </div>
        <input tabIndex={-1} autoComplete="off" aria-hidden="true" value={f.website} onChange={set('website')} style={{ position: 'absolute', left: -9999, width: 1, height: 1, opacity: 0 }} name="website" />
        <label className="row top small" style={{ gap: 8 }}><input type="checkbox" checked={f.consent} onChange={set('consent')} style={{ marginTop: 3 }} /><span>I agree to be contacted about my enquiry by phone, WhatsApp or email. I can opt out any time.</span></label>
        {errors.consent && <span className="small" style={{ color: 'var(--bad)' }}>{errors.consent}</span>}
        {state && !state.ok && <Chip tone="bad">{state.msg}</Chip>}
        <Button variant="primary" type="submit" disabled={busy} className="center" style={{ justifyContent: 'center' }}>{busy ? 'Sending…' : 'Request a call back'}</Button>
        <div className="row tiny faint"><ShieldCheck size={12} />Your details are stored securely and never shared.</div>
      </div>
    </form>
  )
}

function Chatbot({ page, utm }) {
  const { db } = useDb()
  const [open, setOpen] = useState(false)
  const [msgs, setMsgs] = useState([{ from: 'bot', text: `Hi! I can answer common questions about ${SERVICES[page.service]?.name || 'our services'}. ${DISCLAIMER}` }])
  const [text, setText] = useState(''); const [handoff, setHandoff] = useState(null); const [lead, setLead] = useState({ name: '', phone: '', consent: false }); const [done, setDone] = useState(null)
  const end = useRef(null)
  const say = (t) => {
    const r = botReply(t)
    const user = { from: 'user', text: r.type === 'pii' ? redactPii(t) : t }
    const bot = { from: 'bot', text: r.text, faqId: r.faqId }
    setMsgs((m) => [...m, user, bot]); setText('')
    if (r.type === 'handoff') setHandoff(r.reason)
    setTimeout(() => end.current?.scrollIntoView({ behavior: 'smooth' }), 50)
  }
  const submit = () => {
    try {
      const res = api.leads.createPublic({ name: lead.name, phone: lead.phone, service: page.service, consent: lead.consent, conversation: summarise(msgs), message: `Chatbot handoff: ${handoff}` }, { domain: db.site.domain, idempotencyKey: `chat-${lead.phone}-${new Date().toISOString().slice(0, 10)}`, ip: 'visitor-browser', channel: 'chatbot', utm: { ...utm, medium: utm.medium || 'chatbot' }, pageUrl: `https://${db.site.domain}/${page.slug}` })
      setDone(res); setMsgs((m) => [...m, { from: 'bot', text: 'Thanks! A CA will call you shortly. I’ve passed on a summary of our chat so you won’t need to repeat yourself.' }])
    } catch (e) { setMsgs((m) => [...m, { from: 'bot', text: e.message }]) }
  }
  return (
    <div className="chatbot">
      {open ? (
        <div className="tile chat-panel">
          <div className="tile-h" style={{ paddingBottom: 10, borderBottom: '1px solid var(--line)' }}><span className="row gap-s"><Bot size={16} /><b className="small">Ask {db.firm.shortName}</b></span><button className="icon-btn sm" onClick={() => setOpen(false)} aria-label="Close chat"><X size={15} /></button></div>
          <div className="thread" style={{ flex: 1, maxHeight: 'none', padding: 12 }}>
            {msgs.map((m, i) => <div key={i} className={`bubble ${m.from === 'user' ? 'out' : 'in'}`}>{m.text}</div>)}
            {!handoff && msgs.length < 3 && <div className="row wrap gap-s">{FAQ.slice(0, 4).map((f) => <button key={f.id} className="btn xs" onClick={() => say(f.q)}>{f.q}</button>)}</div>}
            {handoff && !done && (
              <div className="tile" style={{ boxShadow: 'none' }}><div className="tile-b col gap-s">
                <b className="small">Talk to a CA</b>
                <input className="input" placeholder="Your name" value={lead.name} onChange={(e) => setLead({ ...lead, name: e.target.value })} />
                <input className="input" placeholder="Mobile" value={lead.phone} onChange={(e) => setLead({ ...lead, phone: e.target.value })} />
                <label className="row small"><input type="checkbox" checked={lead.consent} onChange={(e) => setLead({ ...lead, consent: e.target.checked })} />OK to contact me</label>
                <Button size="sm" variant="primary" onClick={submit} disabled={!lead.consent}>Request call</Button>
              </div></div>
            )}
            <div ref={end} />
          </div>
          <div className="row" style={{ padding: 10, borderTop: '1px solid var(--line)' }}><input className="input" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && text.trim() && say(text)} placeholder="Type a question…" /><button className="icon-btn" onClick={() => text.trim() && say(text)} aria-label="Send"><Send size={16} /></button></div>
          <div className="tiny faint" style={{ padding: '0 12px 10px' }}>Answers approved FAQs only · never asks for PAN/Aadhaar · {DISCLAIMER}</div>
        </div>
      ) : <Button variant="primary" icon={MessageCircle} onClick={() => setOpen(true)} style={{ borderRadius: 30, padding: '12px 18px', boxShadow: 'var(--shadow-lg)' }}>Questions? Chat with us</Button>}
    </div>
  )
}

export default function Site() {
  const { db } = useDb()
  const loc = useLocation()
  const slug = loc.pathname.split('/')[2] || 'llp-registration'
  const page = db.site.pages.find((p) => p.slug === slug) || db.site.pages[0]
  const utm = useMemo(() => { const sp = new URLSearchParams(loc.search); return Object.fromEntries(['source', 'medium', 'campaign', 'term', 'content'].map((k) => [k, sp.get(`utm_${k}`)]).filter(([, v]) => v)) }, [loc.search])
  const [loadedAt] = useState(Date.now())
  const [faq, setFaq] = useState(null)
  return (
    <div className="site">
      <nav className="site-nav">
        <span className="logo">{db.firm.initials}</span><b>{db.firm.name}</b><span className="small muted desktop-only">{db.firm.tagline}</span>
        <div className="grow" />
        {db.site.pages.filter((p) => p.published).map((p) => <Link key={p.slug} to={`/site/${p.slug}${loc.search}`} className={`small ${p.slug === page.slug ? 'bold' : 'muted'} desktop-only`}>{SERVICES[p.service]?.name}</Link>)}
        <a className="btn sm" href="tel:+918000000000"><Phone size={14} />Call</a>
      </nav>
      {!page.published && <div className="center small" style={{ background: 'var(--warn-soft)', color: 'var(--warn)', padding: 6 }}>Preview — this page is not published</div>}
      <section className="site-hero">
        <div className="col gap-l">
          <Chip tone="accent">Chartered Accountants · Bengaluru & Chennai</Chip>
          <h1>{page.h1}</h1>
          <p style={{ fontSize: 17 }} className="muted">{page.intro}</p>
          {page.priceFrom && <p className="bold">From ₹{page.priceFrom.toLocaleString('en-IN')} + government fees</p>}
          <div className="grid g2">{page.benefits.map((b) => <div key={b} className="row small"><CheckCircle2 size={16} style={{ color: 'var(--ok)' }} />{b}</div>)}</div>
          <div className="row wrap"><a className="btn" href="https://wa.me/918000000000" target="_blank" rel="noreferrer"><MessageCircle size={15} />WhatsApp us</a><a className="btn" href="tel:+918000000000"><Phone size={15} />Call now</a></div>
          {Object.keys(utm).length > 0 && <div className="tiny faint">Tracking (captured server-side): {Object.entries(utm).map(([k, v]) => `${k}=${v}`).join(' · ')}</div>}
        </div>
        <EnquiryForm page={page} utm={utm} loadedAt={loadedAt} />
      </section>
      <section className="site-sec">
        <h2 style={{ fontSize: 24, marginBottom: 14 }}>How it works</h2>
        <div className="grid g3">{page.process.map((p, i) => <div key={p} className="tile"><div className="tile-b"><span className="chip t-accent">Step {i + 1}</span><div className="bold mt-s">{p}</div></div></div>)}</div>
      </section>
      {page.service === 'llp_registration' && (
        <section className="site-sec">
          <h2 style={{ fontSize: 24, marginBottom: 14 }}>Frequently asked questions</h2>
          <div className="col gap-s">{FAQ.map((f) => <div key={f.id} className="tile"><button className="row sb" style={{ width: '100%', border: 0, background: 'transparent', padding: '14px 16px', textAlign: 'left' }} onClick={() => setFaq(faq === f.id ? null : f.id)}><b>{f.q}</b><ChevronDown size={16} /></button>{faq === f.id && <div className="tile-b muted" style={{ paddingTop: 0 }}>{f.a}</div>}</div>)}</div>
        </section>
      )}
      <footer className="site-sec tiny faint">© {db.firm.name}. Information on this page is general in nature and not professional advice. Content reviewed for professional-advertising guidelines. {db.firm.poweredBy && `Website & CA Firm OS by ${db.firm.poweredBy}.`}</footer>
      <Chatbot page={page} utm={utm} />
    </div>
  )
}
