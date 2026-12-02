// Sales, purchase and master data of client books: invoices, bills and notes made on the document form, customers and
// suppliers, items, prices, agents, collections, counter sales and marketplaces. Orders and challans are saved by the
// accounting service (saveDoc, setDocStatus, convertDoc).
import { fail } from '../../domain/errors.js'
import { requirePerm } from '../../domain/rbac.js'
import * as L from '../../domain/ledger.js'
import * as E from '../../domain/erp.js'
import * as R from '../../domain/retail.js'
import { buildVoucher, buildExpense } from '../../domain/gst.js'
import { stockEvents, stockOnHand, mainPlace, locationsOf } from '../../domain/stock.js'
import { uid } from '../../lib/rng.js'
import { fyOf } from '../../lib/dates.js'
import { isGstin, isPan, isEmail, isIfsc, isMobile, STATES } from '../../lib/validate.js'
import { booksKit, rupees } from './booksKit.js'

export function erpApi(ctx) {
  const { tx, done, now } = ctx
  const { guard, openDate, needStock, noShortage, enterVoucher, doneWord } = booksKit(ctx)
  const pct = (v, what) => { const n = Number(v); if (!Number.isFinite(n) || n < 0 || n > 100) fail('VALIDATION', `${what} must be between 0 and 100%`); return n }
  const paise = (v, what) => { const n = Math.round(Number(v || 0)); if (!Number.isFinite(n) || n < 0) fail('VALIDATION', `${what} cannot be negative`); return n }
  const mine = (list, id, entityId, what) => (list || []).find((x) => x.id === id && x.entityId === entityId) || fail('NOT_FOUND', `${what} not found`)
  const serial = (d, entityId, key, series, date, width = 3) => { const fy = fyOf(date); d.books.docCounters ||= {}; const k = `${entityId}|${key}|${fy.id}`; d.books.docCounters[k] = (d.books.docCounters[k] || 0) + 1; return `${series}/${fy.short}/${String(d.books.docCounters[k]).padStart(width, '0')}` }
  const partyOf = (d, entityId, id, group) => { const a = d.books.accounts.find((x) => x.id === id && x.entityId === entityId); if (!a || (group && a.group !== group)) fail('VALIDATION', group === 'sundry_creditors' ? 'Choose the supplier' : 'Choose the customer'); return a }
  const edit = (what) => (fn) => (actorId, entityId, ...rest) => tx(actorId, what, (d, u) => { requirePerm(u, 'accounting.create', 'change these books'); guard(d, u, entityId); return fn(d, u, entityId, ...rest) })

  return {
    // ───────────── invoices, bills and notes ─────────────
    saveBill(actorId, entityId, kind, form, { action = 'draft', id = null, confirmDuplicate = false } = {}) {
      return tx(actorId, `voucher.${action}`, (d, u) => {
        requirePerm(u, 'accounting.create', 'enter invoices and bills'); guard(d, u, entityId)
        const k = E.BILL_KINDS[kind] || fail('VALIDATION', 'Unknown document type')
        if (id) { const old = mine(d.books.journals, id, entityId, 'Draft'); if (E.billKindOf(old) !== kind || !old.meta?.lines || old.meta.ecom) fail('IMMUTABLE', 'This draft cannot be edited here') }
        const { errors } = E.billProblems(d.books, entityId, kind, form, { except: id })
        if (errors.length) fail('VALIDATION', errors[0], errors)
        if (form.agentId) mine(d.books.agents, form.agentId, entityId, 'Agent')
        if (form.placeId && !locationsOf(d.books, entityId).some((l) => l.id === form.placeId)) fail('VALIDATION', 'Unknown location')
        if (form.dueDate && form.dueDate < form.date) fail('VALIDATION', 'The due date cannot be before the document date')
        const { type, form: f } = E.billInput(d.books, entityId, kind, form, { except: id })
        const j = enterVoucher(d, u, entityId, buildVoucher(d.books, type, { ...f, entityId }), { action, id, confirmDuplicate, costCentre: f.costCentre })
        return done({ id: j.id, status: j.status, number: j.number }, { target: { type: 'journal', id: j.id, label: f.invoiceNo }, entityId, summary: `${k.label} ${f.invoiceNo} ${doneWord(j, action)} — ${rupees(j.meta.gst.total)}` })
      })
    },
    // Printing or emailing a document is recorded, because it shows full GSTINs.
    logShare: (actorId, entityId, { number, how }) => tx(actorId, 'books.share', (d, u) => {
      requirePerm(u, 'accounting.view', 'open these books'); guard(d, u, entityId)
      return done(true, { entityId, summary: `${String(number).slice(0, 40)} ${how === 'email' ? 'opened in email' : 'printed'}` })
    }),

    // ───────────── customers and suppliers ─────────────
    saveParty: edit('books.party')((d, u, entityId, input) => {
      const supplier = input.kind === 'supplier'
      const group = supplier ? 'sundry_creditors' : 'sundry_debtors'
      const a = input.id ? partyOf(d, entityId, input.id, group) : null
      const text = (v) => String(v || '').trim()
      const name = text(input.name), gstin = text(input.gstin).toUpperCase(), pan = text(input.pan).toUpperCase() || (gstin ? gstin.slice(2, 12) : '')
      if (!name) fail('VALIDATION', 'Enter the name')
      if (gstin && !isGstin(gstin)) fail('VALIDATION', 'The GSTIN is not valid')
      if (pan && !isPan(pan)) fail('VALIDATION', 'The PAN is not valid')
      if (gstin && pan !== gstin.slice(2, 12)) fail('VALIDATION', 'The PAN does not match the GSTIN')
      if (text(input.email) && !isEmail(text(input.email))) fail('VALIDATION', 'The email address is not valid')
      if (text(input.phone) && !isMobile(text(input.phone))) fail('VALIDATION', 'Enter a 10-digit mobile number')
      const others = L.accountsOf(d.books, entityId).filter((x) => x.id !== a?.id)
      if (others.some((x) => x.name.toLowerCase() === name.toLowerCase())) fail('DUPLICATE', 'A ledger with this name already exists')
      if (gstin && others.some((x) => x.gstin === gstin && x.group === group)) fail('DUPLICATE', `Another ${supplier ? 'supplier' : 'customer'} already has this GSTIN`)
      const stateCode = gstin ? gstin.slice(0, 2) : text(input.stateCode) || d.books.settings[entityId].stateCode
      const creditDays = Math.round(Number(input.creditDays ?? 30))
      if (!(creditDays >= 0 && creditDays <= 365)) fail('VALIDATION', 'Credit days must be between 0 and 365')
      if (input.priceListId) mine(d.books.priceLists, input.priceListId, entityId, 'Price list')
      if (input.agentId) mine(d.books.agents, input.agentId, entityId, 'Agent')
      const patch = { name, gstin, pan, stateCode, creditDays, email: text(input.email), phone: text(input.phone), address: text(input.address), shipTo: text(input.shipTo), priceListId: input.priceListId || '', agentId: input.agentId || '', creditLimit: supplier ? 0 : paise(input.creditLimit, 'The credit limit') }
      if (supplier) {
        const m = input.msme || {}
        if (m.size && !['micro', 'small', 'medium'].includes(m.size)) fail('VALIDATION', 'Choose the MSME size')
        if (m.size && !['manufacturer', 'service', 'trader'].includes(m.activity)) fail('VALIDATION', 'Choose what the MSME does')
        patch.msme = m.size ? { size: m.size, activity: m.activity, udyam: text(m.udyam), agreement: !!m.agreement } : null
      }
      const row = a || { id: `${entityId}:${uid('a').slice(2)}`, entityId, code: '', group, tags: [], partyType: supplier ? 'vendor' : 'customer' }
      const before = a ? { name: a.name, creditDays: a.creditDays, creditLimit: a.creditLimit || 0, stateCode: a.stateCode } : null
      Object.assign(row, patch)
      // Changing bank details is a known fraud risk: it is dated, the checker is told, and whoever changed them cannot
      // approve a payment to this supplier for 30 days.
      let bankChanged = false
      if (supplier && input.bank) {
        const bank = { name: text(input.bank.name), acc: text(input.bank.acc).replace(/\s/g, ''), ifsc: text(input.bank.ifsc).toUpperCase() }
        if (!/^\d{9,18}$/.test(bank.acc)) fail('VALIDATION', 'The account number must have 9 to 18 digits')
        if (!isIfsc(bank.ifsc)) fail('VALIDATION', 'The IFSC is not valid')
        bankChanged = bank.acc !== row.bank?.acc || bank.ifsc !== row.bank?.ifsc
        if (bankChanged) row.bank = { ...bank, changedAt: now(), changedBy: u.id, isNew: !row.bank }
      }
      if (!a) d.books.accounts.push(row)
      if (bankChanged && !row.bank.isNew) ctx.notify(d, d.engagements.find((g) => g.entityId === entityId && g.service === 'bookkeeping')?.team?.manager || 'u_arun', { type: 'voucher', title: `Supplier bank details changed — ${d.books.settings[entityId].name}`, body: `${name}: changed by ${u.name}. Confirm by phone before paying.`, link: `/accounting/${entityId}/suppliers` })
      return done(row.id, { target: { type: 'account', id: row.id, label: name }, entityId, summary: `${supplier ? 'Supplier' : 'Customer'} ${a ? 'updated' : 'added'}: ${name}${bankChanged ? ' (bank details changed)' : ''}`, before, after: a ? { name, creditDays, creditLimit: patch.creditLimit, stateCode } : null })
    }),
    revealPartyBank: (actorId, entityId, partyId) => tx(actorId, 'books.reveal_bank', (d, u) => {
      requirePerm(u, 'clients.reveal', 'view full account numbers'); guard(d, u, entityId)
      const a = partyOf(d, entityId, partyId, 'sundry_creditors')
      if (!a.bank) fail('NOT_FOUND', 'No bank details are saved')
      return done(`${a.bank.acc} (${a.bank.ifsc})`, { target: { type: 'account', id: a.id, label: a.name }, entityId, summary: `Viewed the full bank account number of ${a.name}` })
    }),
    addFollowUp: edit('books.follow_up')((d, u, entityId, f) => {
      const a = partyOf(d, entityId, f.partyId, 'sundry_debtors')
      const note = String(f.note || '').trim()
      if (!['Call', 'Email', 'Visit', 'Message'].includes(f.mode)) fail('VALIDATION', 'Choose how you contacted them')
      if (!note) fail('VALIDATION', 'Write what was said')
      const promiseAmt = paise(f.promiseAmt, 'The promised amount')
      if (!!promiseAmt !== !!f.promiseDate) fail('VALIDATION', 'Enter both the promised amount and date, or neither')
      for (const x of [f.promiseDate, f.nextOn]) if (x && x < ctx.today()) fail('VALIDATION', 'Choose today or a later date')
      const row = { id: uid('fu'), entityId, partyId: a.id, at: now(), on: ctx.today(), by: u.id, mode: f.mode, note, promiseDate: f.promiseDate || '', promiseAmt, nextOn: f.nextOn || '' }
      ;(d.books.followUps ||= []).unshift(row)
      return done(row.id, { target: { type: 'account', id: a.id, label: a.name }, entityId, summary: `Collection follow-up with ${a.name} (${f.mode.toLowerCase()})${promiseAmt ? `, promised ${rupees(promiseAmt)} by ${f.promiseDate}` : ''}` })
    }),

    // ───────────── items ─────────────
    saveItem: edit('books.item')((d, u, entityId, input) => {
      needStock(d, entityId)
      const b = d.books, text = (v) => String(v || '').trim()
      const it = input.id ? mine(b.items, input.id, entityId, 'Item') : null
      const moved = (id) => !!b.items.find((x) => x.id === id)?.opening?.qty || stockEvents(b, entityId).some((e) => e.moves.some((m) => m.itemId === id)) || (b.docs || []).some((x) => x.lines?.some((l) => l.itemId === id))
      const parentId = it ? it.parentId || '' : input.parentId || ''
      const parent = parentId ? mine(b.items, parentId, entityId, 'Main item') : null
      if (parent?.parentId) fail('VALIDATION', 'A sub item cannot have its own sub items')
      if (parent && !it && !E.isParent(b, parent.id) && moved(parent.id)) fail('VALIDATION', `${parent.name} is already used in stock or documents, so it cannot have sub items. Add a new main item first`)
      const variant = parent ? text(input.variant) : ''
      if (parent && !variant) fail('VALIDATION', 'Enter the size, colour, pack or grade')
      const name = parent ? `${parent.name} – ${variant}` : text(input.name)
      if (!name) fail('VALIDATION', 'Enter the item name')
      const rest = b.items.filter((x) => x.entityId === entityId && x.id !== it?.id)
      if (rest.some((x) => x.name.toLowerCase() === name.toLowerCase())) fail('DUPLICATE', 'An item with this name already exists')
      const code = text(input.code), barcode = text(input.barcode)
      if (code && rest.some((x) => (x.code || '').toLowerCase() === code.toLowerCase())) fail('DUPLICATE', 'This item code is already used')
      if (barcode && rest.some((x) => x.barcode === barcode)) fail('DUPLICATE', 'This barcode is already used')
      const hsn = parent ? parent.hsn : text(input.hsn)
      if (hsn && !/^\d{4,8}$/.test(hsn)) fail('VALIDATION', 'HSN must have 4 to 8 digits')
      const unit = parent ? parent.unit : text(input.unit) || 'Nos'
      if (it && unit !== it.unit && moved(it.id)) fail('VALIDATION', 'The unit cannot change once the item has been used')
      const rate = parent ? parent.rate : pct(input.rate ?? 18, 'GST')
      const active = input.active !== false
      if (it && !active && stockOnHand(b, entityId, it.id, '9999-12-31')) fail('VALIDATION', 'This item still has stock')
      const patch = { name, code, barcode, hsn, unit, rate, variant, type: parent ? parent.type : text(input.type) || 'Trading goods', category: parent ? parent.category : text(input.category), brand: parent ? parent.brand : text(input.brand), price: paise(input.price, 'The selling price'), cost: paise(input.cost, 'The cost'), minRate: paise(input.minRate, 'The minimum price'), reorder: Math.max(0, Number(input.reorder) || 0), active }
      const before = it ? { name: it.name, rate: it.rate, price: it.price, cost: it.cost } : null
      const row = it || { id: `${entityId}:${uid('it').slice(2)}`, entityId, opening: { date: b.settings[entityId].fys[0].start, qty: 0, value: 0 }, ...(parentId ? { parentId } : {}) }
      Object.assign(row, patch)
      if (!it) b.items.push(row)
      for (const sub of it ? b.items.filter((x) => x.parentId === it.id) : []) Object.assign(sub, { hsn, unit, rate, type: patch.type, category: patch.category, brand: patch.brand, name: `${name} – ${sub.variant}` })
      return done(row.id, { target: { type: 'item', id: row.id, label: name }, entityId, summary: `Item ${it ? 'updated' : 'added'}: ${name} (GST ${rate}%)`, before, after: it ? { name, rate, price: row.price, cost: row.cost } : null })
    }),

    // ───────────── prices and agents ─────────────
    savePriceList: edit('books.price_list')((d, u, entityId, input) => {
      const list = input.id ? mine(d.books.priceLists, input.id, entityId, 'Price list') : null
      const side = list?.side || input.side, name = String(input.name || '').trim()
      if (!['sales', 'purchase'].includes(side)) fail('VALIDATION', 'Choose sales or purchase')
      if (!name) fail('VALIDATION', 'Name the price list')
      if ((d.books.priceLists || []).some((x) => x.entityId === entityId && x.side === side && x.id !== list?.id && x.name.toLowerCase() === name.toLowerCase())) fail('DUPLICATE', 'A price list with this name already exists')
      if (input.from && input.to && input.to < input.from) fail('VALIDATION', 'The end date is before the start date')
      const rates = {}
      for (const [id, v] of Object.entries(input.rates || {})) if (v !== '' && v != null) { mine(d.books.items, id, entityId, 'Item'); rates[id] = paise(v, 'A price') }
      const row = list || { id: uid('pl'), entityId, side }
      Object.assign(row, { name, from: input.from || '', to: input.to || '', isDefault: !!input.isDefault, active: input.active !== false, rates })
      if (row.isDefault) for (const x of d.books.priceLists || []) if (x.entityId === entityId && x.side === side && x.id !== row.id) x.isDefault = false
      if (!list) (d.books.priceLists ||= []).push(row)
      return done(row.id, { entityId, summary: `${side === 'sales' ? 'Sales' : 'Purchase'} price list ${list ? 'updated' : 'added'}: ${name} (${Object.keys(rates).length} prices)` })
    }),
    // Discount for a party, or charges for a brand or a party and brand. A blank percentage removes the rule.
    savePriceRule: edit('books.price_rule')((d, u, entityId, { side, type, partyId = '', brand = '', pct: value }) => {
      if (!['sales', 'purchase'].includes(side) || !['party', 'brand', 'party_brand'].includes(type)) fail('VALIDATION', 'Choose the rule')
      const a = type !== 'brand' ? partyOf(d, entityId, partyId, side === 'sales' ? 'sundry_debtors' : 'sundry_creditors') : null
      if (type !== 'party' && !E.brandsOf(d.books, entityId).includes(brand)) fail('VALIDATION', 'Choose the brand')
      const rules = (d.books.priceRules ||= [])
      const same = (r) => r.entityId === entityId && r.side === side && r.type === type && (type === 'brand' || r.partyId === partyId) && (type === 'party' || r.brand === brand)
      const old = rules.find(same)
      const what = `${type === 'party' ? 'Discount' : 'Charges'} for ${[a?.name, type !== 'party' && brand].filter(Boolean).join(', ')} (${side})`
      const before = old ? { pct: old.pct } : null
      if (value === '' || value == null) { d.books.priceRules = rules.filter((r) => !same(r)); return done(true, { entityId, summary: `${what} removed`, before }) }
      const p = pct(value, 'The rate')
      if (old) old.pct = p; else rules.push({ id: uid('pr'), entityId, side, type, ...(type !== 'brand' ? { partyId } : {}), ...(type !== 'party' ? { brand } : {}), pct: p })
      return done(true, { entityId, summary: `${what}: ${p}%`, before, after: { pct: p } })
    }),
    saveAgent: edit('books.agent')((d, u, entityId, input) => {
      const old = input.id ? mine(d.books.agents, input.id, entityId, 'Agent') : null
      const name = String(input.name || '').trim(), type = old?.type || input.type
      const sides = ['sales', 'purchase'].filter((s) => (input.sides || []).includes(s))
      if (!name) fail('VALIDATION', 'Enter the name')
      if (!['agent', 'salesman'].includes(type)) fail('VALIDATION', 'Choose agent or salesman')
      if (!sides.length) fail('VALIDATION', 'Choose sales, purchase or both')
      if (String(input.phone || '').trim() && !isMobile(input.phone)) fail('VALIDATION', 'Enter a 10-digit mobile number')
      if ((d.books.agents || []).some((x) => x.entityId === entityId && x.id !== old?.id && x.name.toLowerCase() === name.toLowerCase())) fail('DUPLICATE', 'This name is already in the list')
      const row = old || { id: uid('ag'), entityId, type }
      Object.assign(row, { name, phone: String(input.phone || '').trim(), sides, active: input.active !== false })
      if (!old) {
        // what we owe them: an outside agent is a supplier, a salesman is staff (salary, so not section 194H)
        const ledgerName = type === 'agent' ? `${name} (agent)` : `Commission payable: ${name}`
        if (L.accountsOf(d.books, entityId).some((x) => x.name.toLowerCase() === ledgerName.toLowerCase())) fail('DUPLICATE', 'A ledger with this name already exists')
        const acc = { id: `${entityId}:${uid('a').slice(2)}`, entityId, code: '', name: ledgerName, tags: [], ...(type === 'agent' ? { group: 'sundry_creditors', partyType: 'vendor', stateCode: d.books.settings[entityId].stateCode, gstin: '', creditDays: 30 } : { group: 'current_liabilities' }) }
        d.books.accounts.push(acc); row.ledgerId = acc.id
        ;(d.books.agents ||= []).push(row)
      }
      return done(row.id, { entityId, summary: `${type === 'agent' ? 'Agent' : 'Salesman'} ${old ? 'updated' : 'added'}: ${name}` })
    }),
    saveCommissionRate: edit('books.commission_rate')((d, u, entityId, { side, agentId, brand = '', pct: value }) => {
      const agent = mine(d.books.agents, agentId, entityId, 'Agent')
      if (!agent.sides.includes(side)) fail('VALIDATION', `${agent.name} does not work on ${side}`)
      if (brand && !E.brandsOf(d.books, entityId).includes(brand)) fail('VALIDATION', 'Choose the brand')
      const rates = (d.books.commissionRates ||= [])
      const same = (r) => r.entityId === entityId && r.side === side && r.agentId === agentId && (r.brand || '') === brand
      const old = rates.find(same), before = old ? { pct: old.pct } : null
      if (value === '' || value == null) { d.books.commissionRates = rates.filter((r) => !same(r)); return done(true, { entityId, summary: `Commission rate removed for ${agent.name}${brand ? ` (${brand})` : ''}`, before }) }
      const p = pct(value, 'Commission')
      if (old) old.pct = p; else rates.push({ id: uid('cr'), entityId, side, agentId, brand, pct: p })
      return done(true, { entityId, summary: `Commission for ${agent.name}${brand ? ` on ${brand}` : ''}: ${p}% of ${side}`, before, after: { pct: p } })
    }),
    // Books the commission not yet settled for a period. Outside agents: TDS under section 194H.
    bookCommission: edit('books.commission')((d, u, entityId, { side, agentId, from, to, date }, { action = 'draft' } = {}) => {
      const row = E.commissionRows(d.books, entityId, { side, from, to }).find((r) => r.agent.id === agentId) || fail('NOT_FOUND', 'Agent not found')
      if (!(row.commission > 0)) fail('VALIDATION', 'There is no commission to book for this period')
      if (date < to) fail('VALIDATION', 'Date the entry on or after the last day of the period')
      L.ensureLedgers(d.books, entityId, ['commission'])
      const input = buildExpense(d.books, { entityId, date, partyId: row.agent.ledgerId, tdsSection: row.agent.type === 'agent' ? '194H' : '', narration: `Commission for ${row.agent.name}, ${from} to ${to}`, lines: [{ accountId: L.findTagged(d.books, entityId, 'commission').id, taxable: row.commission, rate: 0 }] })
      const j = enterVoucher(d, u, entityId, input, { action, confirmDuplicate: true })
      ;(d.books.commissionRuns ||= []).push({ id: uid('cm'), entityId, side, agentId, from, to, amount: row.commission, journalId: j.id, vouchers: row.rows.filter((r) => !r.settled).map((r) => r.j.id) })
      return done({ id: j.id, status: j.status }, { target: { type: 'journal', id: j.id }, entityId, summary: `Commission for ${row.agent.name} ${doneWord(j, action)} — ${rupees(row.commission)}` })
    }),

    // ───────────── counter sales ─────────────
    counterBill: edit('pos.bill')((d, u, entityId, f) => {
      needStock(d, entityId)
      const date = f.date || ctx.today()
      openDate(d, entityId, date)
      for (const l of f.lines || []) { const it = mine(d.books.items, l.itemId, entityId, 'Item'); if (E.isParent(d.books, it.id) || it.active === false) fail('VALIDATION', `Choose another item instead of ${it.name}`) }
      const problems = R.counterProblems(d.books, entityId, f)
      if (problems.length) fail('VALIDATION', problems[0], problems)
      if (f.placeId && !locationsOf(d.books, entityId).some((l) => l.id === f.placeId)) fail('VALIDATION', 'Unknown location')
      const t = R.counterTotals(d.books, f.lines, f)
      const payments = Object.fromEntries(Object.entries(f.payments).map(([m, v]) => [m, Math.round(Number(v) || 0)]).filter(([, v]) => v))
      const c = f.customer || {}, customer = { name: String(c.name || '').trim(), phone: String(c.phone || '').trim(), address: String(c.address || '').trim() }
      if (customer.phone && !isMobile(customer.phone)) fail('VALIDATION', 'Enter a 10-digit mobile number')
      const b = { id: uid('pb'), entityId, number: serial(d, entityId, 'pos', 'CS', date, 4), date, at: now(), by: u.id, lines: t.lines, total: t.payable, payments, ...(customer.name || customer.phone ? { customer } : {}), ...(f.placeId && f.placeId !== mainPlace(entityId) ? { placeId: f.placeId } : {}) }
      ;(d.books.posBills ||= []).push(b)
      noShortage(d, entityId, b.lines.map((l) => l.itemId))
      return done({ id: b.id, number: b.number, total: b.total }, { target: { type: 'pos', id: b.id, label: b.number }, entityId, summary: `Counter bill ${b.number} — ${rupees(b.total)} (${Object.keys(payments).map((m) => R.PAY_MODES[m]).join(' + ')})` })
    }),
    cancelCounterBill: edit('pos.cancel')((d, u, entityId, billId, reason) => {
      const b = mine(d.books.posBills, billId, entityId, 'Bill')
      if (R.billStage(d.books, b).key !== 'open') fail('INVALID_TRANSITION', 'Only bills of a day that is not closed can be cancelled')
      if (!String(reason || '').trim()) fail('VALIDATION', 'Give the reason')
      openDate(d, entityId, b.date)
      b.cancelled = { by: u.id, at: now(), reason: reason.trim() }
      noShortage(d, entityId, b.lines.map((l) => l.itemId))
      return done(true, { target: { type: 'pos', id: b.id, label: b.number }, entityId, summary: `Counter bill ${b.number} cancelled (${reason.trim()})` })
    }),
    closeCounterDay: edit('pos.close')((d, u, entityId, date, { action = 'submit' } = {}) => {
      L.ensureLedgers(d.books, entityId, ['upi_card', 'round_off'])
      const { input, bills } = R.buildCounterDay(d.books, entityId, date)
      const j = enterVoucher(d, u, entityId, input, { action, confirmDuplicate: true })
      for (const b of bills) b.journalId = j.id
      return done({ id: j.id, status: j.status, bills: bills.length }, { target: { type: 'journal', id: j.id }, entityId, summary: `Counter sales for ${date}: ${bills.length} bill(s), ${doneWord(j, action)} — ${rupees(input.meta.gst.total)}` })
    }),

    // ───────────── marketplaces ─────────────
    saveChannel: edit('ecom.channel')((d, u, entityId, input) => {
      needStock(d, entityId)
      const old = input.id ? mine(d.books.channels, input.id, entityId, 'Marketplace') : null
      const name = String(input.name || '').trim(), gstin = String(input.gstin || '').trim().toUpperCase()
      const feePct = pct(input.feePct, 'The fee')
      if (!name) fail('VALIDATION', 'Enter the marketplace name')
      if (!isGstin(gstin)) fail('VALIDATION', 'Enter the marketplace’s GSTIN. It is on its fee invoice')
      const others = L.accountsOf(d.books, entityId).filter((x) => x.id !== old?.partyId)
      if (others.some((x) => x.name.toLowerCase() === name.toLowerCase())) fail('DUPLICATE', 'A ledger with this name already exists')
      const row = old || { id: uid('ch'), entityId }
      let acc = old && d.books.accounts.find((x) => x.id === old.partyId)
      if (!acc) { acc = { id: `${entityId}:${uid('a').slice(2)}`, entityId, code: '', group: 'sundry_debtors', tags: [], partyType: 'customer', creditDays: 15 }; d.books.accounts.push(acc) }
      Object.assign(acc, { name, gstin, pan: gstin.slice(2, 12), stateCode: gstin.slice(0, 2) })
      Object.assign(row, { name, feePct, partyId: acc.id })
      if (!old) (d.books.channels ||= []).push(row)
      return done(row.id, { entityId, summary: `Marketplace ${old ? 'updated' : 'added'}: ${name} (fees ${feePct}%)` })
    }),
    // rows: [{ number, date, stateCode, lines: [{ itemId, qty, rate incl. GST }] }]. Orders already added are skipped.
    addOrders: edit('ecom.orders')((d, u, entityId, channelId, rows) => {
      const channel = mine(d.books.channels, channelId, entityId, 'Marketplace')
      const list = (d.books.ecomOrders ||= [])
      let added = 0, skipped = 0
      for (const r of rows || []) {
        const number = String(r.number || '').trim()
        if (!number) fail('VALIDATION', 'Every order needs its order number')
        if (list.some((o) => o.entityId === entityId && o.channelId === channelId && o.number === number)) { skipped++; continue }
        openDate(d, entityId, r.date)
        if (!STATES[r.stateCode]) fail('VALIDATION', `${number}: choose the buyer’s state`)
        const lines = (r.lines || []).map((l) => {
          const it = mine(d.books.items, l.itemId, entityId, `${number}: item`)
          const qty = Number(l.qty), rate = Math.round(Number(l.rate))
          if (E.isParent(d.books, it.id) || !(qty > 0) || !(rate > 0)) fail('VALIDATION', `${number}: check the item, quantity and price`)
          return { itemId: it.id, qty, rate, taxRate: it.rate }
        })
        if (!lines.length) fail('VALIDATION', `${number}: add at least one item`)
        list.push({ id: uid('eo'), entityId, channelId, number, date: r.date, stateCode: r.stateCode, lines, addedBy: u.id, addedAt: now() }); added++
      }
      return done({ added, skipped }, { entityId, summary: `${channel.name}: ${added} order(s) added${skipped ? `, ${skipped} already there` : ''}` })
    }),
    invoiceOrders: edit('ecom.invoice')((d, u, entityId, ids, { action = 'submit' } = {}) => {
      if (!ids?.length) fail('VALIDATION', 'Choose at least one order')
      L.ensureLedgers(d.books, entityId, ['round_off'])
      for (const id of ids) {
        const o = mine(d.books.ecomOrders, id, entityId, 'Order')
        if (R.orderStage(d.books, o).key !== 'new') fail('INVALID_TRANSITION', `Order ${o.number} is already invoiced or cancelled`)
        o.invoiceNo ||= serial(d, entityId, 'ecom', 'EC', o.date, 4)
        o.journalId = enterVoucher(d, u, entityId, R.buildOrderInvoice(d.books, entityId, o), { action, confirmDuplicate: true }).id
      }
      return done(ids.length, { entityId, summary: `Marketplace invoices: ${ids.length} ${action === 'draft' ? 'saved as drafts' : action === 'submit' ? 'submitted for approval' : 'posted directly'}` })
    }),
    cancelOrder: edit('ecom.cancel')((d, u, entityId, id, reason) => {
      const o = mine(d.books.ecomOrders, id, entityId, 'Order')
      if (R.orderStage(d.books, o).key !== 'new') fail('INVALID_TRANSITION', 'Only an order without an invoice can be cancelled. For a return, make a sales return note')
      if (!String(reason || '').trim()) fail('VALIDATION', 'Give the reason')
      o.cancelled = { by: u.id, at: now(), reason: reason.trim() }
      return done(true, { entityId, summary: `Marketplace order ${o.number} cancelled (${reason.trim()})` })
    }),
    settleOrders: edit('ecom.settle')((d, u, entityId, f, { action = 'submit' } = {}) => {
      L.ensureLedgers(d.books, entityId, ['gst_tcs', 'commission'])
      const bank = d.books.accounts.find((a) => a.id === f.bankId && a.entityId === entityId && L.isCashBank(a)) || fail('VALIDATION', 'Choose the bank account')
      const w = R.buildSettlement(d.books, entityId, { ...f, bankId: bank.id })
      const fee = w.fee ? enterVoucher(d, u, entityId, buildExpense(d.books, { ...w.fee, entityId }), { action, confirmDuplicate: true }) : null
      const receipt = enterVoucher(d, u, entityId, w.receipt, { action, confirmDuplicate: true })
      for (const o of w.working.orders) { o.settlementId = receipt.id; if (fee) o.feeEntryId = fee.id }
      return done({ id: receipt.id, status: receipt.status, net: w.working.net }, { target: { type: 'journal', id: receipt.id }, entityId, summary: `${w.working.channel.name} settlement of ${w.working.orders.length} order(s) ${doneWord(receipt, action)} — ${rupees(w.working.net)} received` })
    }),
  }
}
