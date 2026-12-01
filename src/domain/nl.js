// Command-bar language parser (⌘K, typed or spoken). Deterministic and transparent: it returns
// the intent plus the filters it understood so the UI can show them as chips before acting.
const STATES = { karnataka: '29', bengaluru: '29', bangalore: '29', mysuru: '29', mangaluru: '29', 'tamil nadu': '33', tamilnadu: '33', chennai: '33', coimbatore: '33', telangana: '36', hyderabad: '36', maharashtra: '27', mumbai: '27', kerala: '32' }
const STATE_LABEL = { '29': 'Karnataka', '33': 'Tamil Nadu', '36': 'Telangana', '27': 'Maharashtra', '32': 'Kerala' }
const CATS = [[/\bgst\b/, 'GST'], [/\btds\b/, 'TDS'], [/income.?tax|\bitr\b|advance tax/, 'Income Tax'], [/\broc\b|\bmca\b/, 'ROC'], [/\bllp form|\bform (8|11)\b/, 'LLP'], [/\bpf\b|\besi\b/, 'PF/ESI']]
const FILINGS = [
  [/gstr\s*-?\s*3\s*b/, ['gstr3b_m', 'gstr3b_q'], 'GSTR-3B'], [/gstr\s*-?\s*1\b/, ['gstr1_m', 'gstr1_q'], 'GSTR-1'], [/gstr\s*-?\s*9\s*c/, ['gstr9c'], 'GSTR-9C'],
  [/gstr\s*-?\s*9\b/, ['gstr9'], 'GSTR-9'], [/\b24\s*q\b/, ['tds_24q'], '24Q'], [/\b26\s*q\b/, ['tds_26q'], '26Q'], [/aoc\s*-?\s*4/, ['aoc4'], 'AOC-4'],
  [/mgt\s*-?\s*7/, ['mgt7'], 'MGT-7'], [/dir\s*-?\s*3/, ['dir3kyc'], 'DIR-3 KYC'], [/form\s*8\b/, ['llp_f8'], 'LLP Form 8'], [/form\s*11\b/, ['llp_f11'], 'LLP Form 11'],
  [/advance tax/, ['adv_tax'], 'Advance tax'], [/\bitr\b|income.?tax return/, ['itr_nonaudit', 'itr_audit'], 'ITR'], [/tds payment|tds challan/, ['tds_pay'], 'TDS payment'],
]
const STATUS = [[/overdue|late|missed/, 'overdue', 'Overdue'], [/waiting (for|on) (the )?client|missing doc|pending doc/, 'waiting_client', 'Waiting for client'],
  [/(ready for|in|awaiting) review/, 'review', 'In review'], [/\botp\b|client approval/, 'client_otp', 'Awaiting client OTP'], [/\bfiled\b|completed|done/, 'filed', 'Filed'],
  [/pending|open|not filed|unfiled|due|outstanding/, 'pending', 'Pending']]
const WHEN = [[/\btoday\b/, 'today', 'Due today'], [/tomorrow/, 'tomorrow', 'Due tomorrow'], [/this week|next 7 days|7 days|week/, 'week', 'Next 7 days'], [/this month/, 'month', 'This month']]
const DOCS = [[/bank statements?/, 'bank_statement', 'bank statement'], [/purchase (register|bills?|invoices?)/, 'purchase_register', 'purchase register & bills'], [/sales (register|invoices?)/, 'sales_register', 'sales register'],
  [/form\s*16/, 'form16', 'Form 16'], [/26\s*as|\bais\b/, 'ais_26as', 'AIS / Form 26AS'], [/financials?|financial statements|balance sheet/, 'financials', 'financial statements'], [/expense bills?/, 'expense_bills', 'expense bills']]
const MODULES = { home: '/', dashboard: '/', leads: '/leads', pipeline: '/leads', clients: '/clients', 'tasks management': '/work', kanban: '/work/kanban', approvals: '/work/review', work: '/work', tasks: '/work', board: '/work/board', compliance: '/compliance', calendar: '/compliance', accounting: '/accounting', books: '/accounting', documents: '/documents', agreements: '/clients?tab=agreements', queries: '/queries', communication: '/comms', billing: '/billing', invoices: '/billing', hrms: '/people', people: '/people', attendance: '/people', assets: '/people/assets', reports: '/reports', settings: '/settings', 'audit log': '/settings/audit' }
const STOP = new Set(['pvt', 'ltd', 'private', 'limited', 'llp', 'and', 'the', 'co', 'company', 'of', '&', 'dr', 'm/s', 'ms'])
const norm = (s) => s.toLowerCase().replace(/[^a-z0-9\s&-]/g, ' ').replace(/\s+/g, ' ').trim()

export function matchEntity(text, entities) {
  const t = ` ${norm(text)} `
  let best = null
  for (const e of entities) {
    const tokens = norm(`${e.legalName} ${e.tradeName || ''}`).split(' ').filter((w) => w.length > 2 && !STOP.has(w))
    const uniq = [...new Set(tokens)]
    const hits = uniq.filter((w) => t.includes(` ${w} `) || t.includes(` ${w}s `) || t.includes(` ${w}'s `))
    if (!hits.length) continue
    const first = tokens[0]
    const score = hits.length * 10 + (hits.includes(first) ? 5 : 0)
    if (!hits.includes(first) && hits.length < 2) continue
    if (!best || score > best.score) best = { entity: e, score }
  }
  return best?.entity || null
}
export function matchStaff(text, users) {
  const t = norm(text)
  return users.find((u) => { const f = norm(u.name.replace(/^CA\s+/, '')).split(' ')[0]; return new RegExp(`\\b${f}\\b`).test(t) }) || null
}

export function parseCommand(input, { entities = [], users = [] } = {}) {
  const raw = (input || '').trim()
  const t = norm(raw)
  if (!t) return { intent: 'empty', chips: [] }
  const chips = []
  const entity = matchEntity(raw, entities)
  if (/\b(dark|night) mode\b/.test(t)) return { intent: 'theme', theme: 'dark', chips: [{ k: 'Action', v: 'Dark mode' }] }
  if (/\b(light|day) mode\b/.test(t)) return { intent: 'theme', theme: 'light', chips: [{ k: 'Action', v: 'Light mode' }] }

  // Draft a message / reminder
  if (/^(draft|write|compose|prepare)\b|\b(remind|reminder|nudge|chase)\b/.test(t)) {
    const tone = /\bfirm|strict|urgent|final\b/.test(t) ? 'firm' : 'polite'
    const docs = DOCS.filter(([re]) => re.test(t)).map(([, key, label]) => ({ key, label }))
    const channel = /\bemail|mail\b/.test(t) ? 'email' : /whatsapp|message|text/.test(t) ? 'whatsapp' : 'auto'
    if (entity) chips.push({ k: 'Client', v: entity.tradeName || entity.legalName })
    docs.forEach((d) => chips.push({ k: 'Document', v: d.label }))
    chips.push({ k: 'Tone', v: tone })
    return { intent: 'draft', entity, docs, tone, channel, chips }
  }
  // New voucher
  const vm = /(new|create|enter|record|add|post)\s+(a\s+)?(payment|receipt|contra|journal|sales|purchase|credit note|debit note)/.exec(t)
  if (vm) {
    const type = vm[3].replace(' ', '_')
    if (entity) chips.push({ k: 'Books', v: entity.tradeName || entity.legalName })
    chips.push({ k: 'Voucher', v: vm[3] })
    return { intent: 'voucher', type, entity, chips }
  }
  // Reports & books
  const rm = /(trial balance|\btb\b|profit (and|&) loss|\bp ?& ?l\b|\bpnl\b|balance sheet|cash ?flow|day ?book|ledgers?|bank (rec|reconciliation)|gst summary|2b reconciliation)/.exec(t)
  if (rm && entity) {
    const k = rm[1]
    const report = /trial|\btb\b/.test(k) ? 'tb' : /profit|p ?& ?l|pnl/.test(k) ? 'pnl' : /balance sheet/.test(k) ? 'bs' : /cash/.test(k) ? 'cf' : /day/.test(k) ? 'daybook' : /bank/.test(k) ? 'bank' : /gst|2b/.test(k) ? 'gst' : 'ledgers'
    return { intent: 'report', report, entity, chips: [{ k: 'Books', v: entity.tradeName || entity.legalName }, { k: 'Report', v: k }] }
  }
  if (entity && /\bbooks?\b|accounts?\b|accounting/.test(t)) return { intent: 'books', entity, chips: [{ k: 'Books', v: entity.tradeName || entity.legalName }] }
  // People capacity
  if (/capacity|bandwidth|who is free|available|workload|overloaded/.test(t)) return { intent: 'capacity', chips: [{ k: 'View', v: 'Team capacity' }] }
  if (/unbilled|leakage|extra work/.test(t)) return { intent: 'navigate', to: '/billing?tab=leakage', chips: [{ k: 'Billing', v: 'Unbilled & leakage' }] }
  if (/receivable|unpaid invoice|outstanding invoice|overdue invoice|collections?/.test(t)) return { intent: 'navigate', to: '/billing?tab=receivables', chips: [{ k: 'Billing', v: 'Receivables' }] }
  if (/new lead|add lead/.test(t)) return { intent: 'navigate', to: '/leads?new=1', chips: [{ k: 'Leads', v: 'New lead' }] }
  if (/new client|onboard/.test(t)) return { intent: 'navigate', to: '/clients/new', chips: [{ k: 'Clients', v: 'Onboard' }] }

  // Compliance / task queries
  const cats = CATS.filter(([re]) => re.test(t)).map(([, c]) => c)
  const filings = FILINGS.filter(([re]) => re.test(t))
  const states = [...new Set(Object.keys(STATES).filter((k) => new RegExp(`\\b${k}\\b`).test(t)).map((k) => STATES[k]))]
  const status = STATUS.find(([re]) => re.test(t))
  const when = WHEN.find(([re]) => re.test(t))
  const staff = matchStaff(raw, users)
  const wantsTasks = /\btasks?\b|\bwork\b|assigned/.test(t)
  if (filings.length || cats.length || states.length || (status && !wantsTasks) || when) {
    const f = { rules: filings.flatMap(([, r]) => r), categories: filings.length ? [] : cats, states, status: status?.[1] || null, when: when?.[1] || null, entityId: entity?.id || null, staffId: staff?.id || null }
    if (entity) chips.push({ k: 'Client', v: entity.tradeName || entity.legalName })
    f.categories.forEach((c) => chips.push({ k: 'Category', v: c }))
    filings.forEach(([, , label]) => chips.push({ k: 'Filing', v: label }))
    states.forEach((s) => chips.push({ k: 'State', v: STATE_LABEL[s] }))
    if (status) chips.push({ k: 'Status', v: status[2] })
    if (when) chips.push({ k: 'When', v: when[2] })
    if (staff) chips.push({ k: 'Owner', v: staff.name })
    return { intent: 'obligations', filters: f, chips }
  }
  if (wantsTasks || staff) {
    const f = { staffId: staff?.id || null, status: status?.[1] || null, when: when?.[1] || null, entityId: entity?.id || null }
    if (staff) chips.push({ k: 'Owner', v: staff.name })
    if (status) chips.push({ k: 'Status', v: status[2] })
    if (entity) chips.push({ k: 'Client', v: entity.tradeName || entity.legalName })
    return { intent: 'tasks', filters: f, chips }
  }
  const mod = Object.keys(MODULES).find((k) => new RegExp(`\\b${k}\\b`).test(t))
  if (mod && /^(go to|open|show|view)?\s*/.test(t) && !entity) return { intent: 'navigate', to: MODULES[mod], chips: [{ k: 'Go to', v: mod }] }
  if (entity) return { intent: 'client', entity, chips: [{ k: 'Client', v: entity.tradeName || entity.legalName }] }
  return { intent: 'search', q: raw, chips: [] }
}

export function draftReminder({ entity, contact, docs = [], tone = 'polite', firmName, link, deadline, staffName }) {
  const name = contact?.name?.split(' ')[0] || 'Sir/Madam'
  const list = docs.length ? docs.map((d) => d.label || d).join(', ') : 'the pending documents'
  const by = deadline ? ` by ${deadline}` : ''
  if (tone === 'firm') {
    return `Dear ${name},\n\nThis is a reminder that we are still awaiting the ${list} for ${entity?.tradeName || entity?.legalName}. Without these we cannot complete the filing${by}, and a delay may attract late fees or interest.\n\nPlease upload them today using your secure link: ${link}\n\nRegards,\n${staffName || 'Team'}\n${firmName}`
  }
  return `Hello ${name} ji,\n\nHope you are well. To complete this month’s work for ${entity?.tradeName || entity?.legalName}, could you please share the ${list}${by}?\n\nYou can upload directly from your phone — no password needed: ${link}\n\nThank you!\n${staffName || 'Team'}, ${firmName}`
}
