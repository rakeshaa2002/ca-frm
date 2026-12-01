# CA Firm OS: frontend MVP

[![CI/CD](https://github.com/rakeshaa2002/ca-frm/actions/workflows/ci-cd.yml/badge.svg)](https://github.com/rakeshaa2002/ca-frm/actions/workflows/ci-cd.yml) · Live demo: https://rakeshaa2002.github.io/ca-frm/

A working, clickable MVP of the **Arquette Digital CA Firm Operating System** blueprint. It runs entirely in the browser. The firm workspace, per-client double-entry books, the growth funnel (website → chatbot → CRM → client), the compliance calendar, documents and the client portal, people, billing, reports and settings are all built.

There is no backend yet. A service layer inside the app mirrors the blueprint's REST API and enforces the same rules a server would (permissions, maker-checker, balanced journals, period locks, audit). That logic can move to a real backend later without rewriting the screens. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

> All firm, client, staff and financial data is **fictional demo data**, generated relative to today's date.

## Run it

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # §18 acceptance + accounting documents + audit + Practice OS modules + HRMS
npm run build      # static build in dist/ (relative paths, works from any folder)
npm run preview    # serve the build on http://localhost:4173
```

**CI/CD:** `.github/workflows/ci-cd.yml` runs `npm ci`, the tests and the build on every push and pull request; pushes to `main` deploy `dist/` to GitHub Pages (enable once: Settings → Pages → Source: GitHub Actions).

Requires Node 22 or newer (the test script uses `node --test` with a glob). Data is saved in the browser (`localStorage`) and stays in sync across open tabs. To start over, use **Settings → Backups & data → Reset demo data**, or the reset button in the persona menu.

## Signing in

The sign-in page lists every demo persona. **Partners and CA reviewers need MFA. The demo code is `246810`.**
To switch persona without signing out, click your avatar (top right). This bypasses MFA and is demo-only.

| Persona | Role | What to look at |
|---|---|---|
| CA Rajiv Menon | Owner / Managing Partner | Dashboard (briefing, actions, money, clients, team), approvals (payroll, audit sign-off, deletion), reports, settings, licence |
| CA Sunita Iyer | Partner (CA reviewer) | Final review level, audit sign-off with UDIN, action list on the dashboard |
| Arun Kumar / Deepa Krishnan | Tax Manager / Audit Manager | Kanban, capacity heatmap, drag-to-reassign, workpaper review, appraisals |
| Prakash Nair / Vikram Rao / Sandeep Joshi | Accountant / Executive | Review level 1, voucher approval (checker), ITR computation, depreciation |
| Meera Subramanian / Karthik Raman / Fatima Sheikh | Junior staff / article | Guided "Today" list, Focus Mode, SOP checklists, voucher drafts (maker), training |
| Anitha George | HR Manager | Attendance (QR), leave, timesheets, payroll, appraisals, exit handover |
| Lakshmi Venkat | Accounts Manager | Invoices, receivables, extra work, firm books, payroll view |
| Kavitha Rao | Admin Manager | Client service desk: queries, engagement letters & renewals, knowledge base, data-deletion requests (no accounting access) |
| Neha (Arquette support) | Vendor support | Sees nothing until a partner approves time-limited access |

**Client portal (no password):** open `#/portal`, or these magic links:

- `#/portal/m/demo-sharma`: Sharma Traders (bank statement pending, invoices due)
- `#/portal/m/demo-sundaram`: Sundaram Textiles
- `#/portal/m/demo-bluepeak`: Bluepeak Software (extra-work fee to approve)

Tap **Send code** and the OTP appears on screen as a "demo SMS".

**Public website:** `#/site/llp-registration`, plus other service pages, with an enquiry form and chatbot.

## The 12-minute demo (blueprint §19)

Click **Demo guide** in the top bar. Each step has a button that switches to the right persona and screen, and steps tick themselves off from the audit trail as you complete them.

1. Partner dashboard (Executive Radar)
2. Website enquiry: submit the form or chat with the bot
3. The lead appears in the CRM with source, UTM, consent and an auto-assigned owner
4. Convert the lead to a client: engagement, checklist, compliance calendar and tasks are created in one transaction
5. Enter a payment voucher in Sharma Traders' books (F5) and watch the ledger
6. Trial balance, P&L and balance sheet from posted entries
7. Request a missing bank statement, then upload it from the client portal (phone layout)
8. Review chain: junior → senior → manager → CA, then client OTP approval, then filing with evidence
9. Approve extra work and push it to a draft invoice
10. Back on the dashboard, the numbers have moved

Other things worth showing:

**Practice OS additions** (from the *Arquette CA Practice OS* product map):
- **Partner dashboard**, one screen laid out as the partner asked: date, live time and a financial-year picker on top; three boxes (active clients with added / left, total filings with filed / overdue, approvals pending with high priority); the **Action centre** of tasks (days due, who is in charge; filters All / Overdue / Due soon / Approval / Blocked); then work capacity, client risk & dependency, client & business growth, and revenue & collection. Every figure opens the matching list, for the chosen year.
- **Tasks Management**: boxes for total work, overdue, in process and completed (financial year) that filter the **All work** table (task, period, due date, assigned, status; the other dates are behind "More columns"), with work progress by service and the next actions.
- **Compliance**: boxes for total obligations, filed, due soon, overdue and **not applicable**; tabs Obligations (obligation, frequency, period, due date, status, action), Calendar, Filings, Returns & statements (GST, income tax, TDS, ROC, audit) and More (control centre, rule sets); compliance health and what is due this month alongside. A partner can mark a filing not applicable, with a reason, before work starts; it leaves every total, deadline and reminder, is audited, and can be undone.
- **Documents**: boxes for total, verified, pending review, missing / requested and expiring soon (30 days, or already expired); folders (Client onboarding, GST, TDS, Income tax, Statutory & ROC, Financials, Other, plus the firm's own via **Add folder**); search, filters and **Upload file**; and a table of name, category, period, uploaded, expiry and status. Uploads are virus-scanned (simulated), then verified by someone other than the uploader; a newer version has to be verified again. Requests with automatic reminders and the quarantine are separate tabs. The demo stores file details and the fingerprint, not the file.
- **Communication**: one full-screen chat. The chat list has search, filters by client and date, All / Clients / Team / Direct / Email, and counts for Unread, Awaiting response and Overdue. Chats have sent and read ticks, typing and online status, replies that quote a message, photos and files (up to 10 MB), voice messages (up to 2 minutes), emoji, copy, search in a chat, and new groups. Staff can delete their own staff messages for everyone; client messages can't be deleted. There is no WhatsApp option: each client has one chat, which includes their WhatsApp history. A client's message or missed call waits until someone replies, a call is completed, or it is marked "No reply needed". Replies are due within 16 business hours, or the query's own service level. PAN and Aadhaar numbers in staff messages are refused, but the contents of attached files are not checked. Emails, internal notes and queries open in the same screen. Email sending is simulated. Files, voice messages, and online and typing status work only in this browser.
- **Billing → Invoices & payments**: boxes for total billing, amount received (TDS included), outstanding, and invoices (paid / part paid / unpaid); the invoice table (All / Unpaid / Part paid / Paid) with checkboxes for one reminder per client and CSV export; and payment history (date, ref / mode, amount, applied to, status in the firm's books). Staff without billing access see only their own clients' extra work.
- **Audio and video calls** (Communication and the client portal): call a colleague, a group or a client, with mute, camera off, and a call window you can move or make smaller. Direct and client calls ring for 45 seconds on any page; a client's call rings their engagement team, or the partners if nobody on it can take calls. Group calls show "Join call". Finished and missed calls appear in the chat. Direct chats are private: in the app, not even the Managing Partner can open someone else's. Sound and video are real, but in this demo they connect **only between tabs of the same browser**: open a second tab, switch persona there (or open a portal link such as `#/portal/m/demo-sharma`), and call. Calls between computers need a server.
- **Agreements** (menu, and the client page tab for one client): All / Active / Expiring / Expired (plus Not signed or Not started when there are any); name, type, period, start date, end date, status; and upcoming actions (letters to draft, send or follow up, agreements to sign or renew). Yearly engagement letters and other agreements share the list. "Expiring" starts 45 days before the end date. Letters are drafted from the client's active services, for this year or the next. Only the Managing Partner can add or change agreements.
- **Queries** (menu, and the client page tab for one client): search, filter, All / Open / Awaiting client / Resolved, and a table of Q ID, subject, category, raised on, status and assigned to (changed in the table, limited to staff who can see the client). "Raise query" records a client's question, or sends ours to the client portal, where the client can reply.
- **Client page → Tax records**: boxes for tax profile, PAN, GSTIN (both masked; revealing is logged), ITR status and GST status for the latest period due; tax filings (All / IT / GST / TDS / Other, by the year each return is for) with form, period, due date, filed on, acknowledgement no., status and a ⋮ menu; tax summary for a year (turnover, taxable income, liability, TDS, other tax paid, net payable or refund; demo tax rules); upcoming tax deadlines (overdue and the next 60 days, including notices to answer); and key tax documents. "Add record" is for returns already filed outside the app; a return already tracked in Compliance, an ITR record or an added record is refused.
- **Client page → Overview**: client health, open work, upcoming compliance and documents pending at a glance; today's work (task, due date, who is assigned; filters All / Overdue / Due soon / Approval / Blocked); client service health; compliance snapshot (obligation, period, due date, status); fee & engagement (service, engagement period, annual fee). Identifiers, contacts, DSCs and the credential vault are under **Details**.
- **Client 360°**: health score with its factors, agreements, queries, tax records and firm memory on every client.
- **Accounting controls** (any client's books → Assets & controls / Quality check): fixed-asset schedule tied to the ledger, depreciation run (draft journal), income-tax block depreciation, asset register with physical verification, budgets vs actual, cost centres, recurring journals, and the Accounting Quality Checker.
- **Tax & compliance**: Compliance Control Centre (risk radar + matrix), GST desk (return-readiness checklist computed from data, e-invoice / e-way bill records, GSTR-9 working, notices), income-tax records with computation (old vs new regime, AIS/26AS reconciliation, prior-year comparison, advance-tax plan), Forms 16/16A, MCA meetings & resolutions with MGT-14 tracking.
- **HRMS**, kept simple: a **Check in** button in the top bar (office, work from home or at a client place, with optional location); tabs for My day, Attendance, Leave & requests (leave, work from home, client visit and attendance fix in one form and one approvals list), Pay and Team; timesheets, performance, training, workload, exit handover and office QR under **More**. Work from home or a client visit without an approved request goes to the reporting manager.
- **People operations**: QR attendance (optional geofence), overtime from attendance, payroll with PF/ESI/PT/TDS posting to the firm's books after maker-checker approval, payslips, appraisals (self → manager → HR) and training with knowledge checks.
- **Communication Centre**: team chat with @mentions, client queries with service-level timers (clients can raise them from the portal), one history across channels, templates and scheduled messages (WhatsApp only with consent).
- **Knowledge & Training Centre**: SOPs, policies and tax updates with versions and read-acknowledgement; Firm Memory notes that survive staff changes.
- **AI Practice Assistant** (top bar): ask "What needs my attention today?", "Summarise Sharma Traders", "Who has capacity this week?", "How do I reconcile GSTR-2B?" — rule-based over your permitted data, with links to the records.
- **Settings → Licence** and **Backups & data → Client data deletion** (two-person rule; personal data erased, financial records retained for the statutory period).

- **Sales & Purchases** (Accounting → a client's books): invoices and bills with paid / part-paid / overdue status from FIFO settlement, estimates and purchase orders that convert into *draft* vouchers, recurring invoices, customer/vendor master with credit terms and advances, credit and debit notes. "Record receipt" opens a prefilled voucher.
- **Inventory** (Sharma Traders): item master, stock summary, item movement ledger and physical-count adjustments valued at weighted average.
- **TDS** tab: deductions by section, monthly challan tracker against the 7th-of-next-month due date, TDS deducted by customers.
- **Compliance worklists:** ITR by assessment year, TDS/TCS across clients, ROC/MCA with SRN evidence and DSC expiry, and a filings register (CSV).
- **Audit files:** Compliance → Audit. Programme by area, workpapers with preparer/reviewer, sampling, findings with management responses, and senior → manager → partner sign-off with UDIN that locks the file.
- **Client engagements:** add or end a service on a client profile; obligations and tasks follow.

- **⌘K / Ctrl+K command bar:** try *"Show me all GST clients in Karnataka with pending GSTR-3B filings"* or *"Draft a polite reminder to Sharma Traders for bank statements"*. The mic button uses the browser's speech recognition where available.
- **Zero-touch onboarding:** Clients → Onboard client. Drop a PAN, certificate of incorporation or 26AS (or use the samples). Fields are extracted with confidence scores, then the entity and its compliance calendar are created.
- **Focus Mode** on any task: communication on the left, checklist in the centre, AI summary on the right.
- **Malware scan:** upload a file named `eicar-test.pdf` in the portal. It is quarantined and never becomes downloadable.
- **Dark mode:** the moon icon in the top bar. Dashboards are resizable bento grids; drag to rearrange.

## What is real and what is simulated

**Real logic (enforced in the service layer and covered by tests):**

- Double-entry ledger in integer paise
- Every voucher must balance
- Posted entries can't be edited; corrections are made by reversal
- Maker-checker approvals
- Period lock and year-end close with opening balances carried forward
- GST computation and 2B matching
- Bank reconciliation
- Invoice-level settlement, estimates/POs/recurring invoices (drafts only), stock adjustments and reversals in the stock register
- TDS register and challan due dates
- Audit sign-off rules (programme complete, workpapers reviewed, no open high findings, UDIN, maker-checker)
- Depreciation (WDV, pro-rata, income-tax half rate), budgets, cost-centre P&L, recurring journals, quality checks
- Income-tax computation (demo FY 2025-26 rule set: slabs, 87A rebate, special rates, surcharge, cess, company and firm rates)
- Payroll statutory deductions (demo PF/ESI/PT values) and the payroll journal; QR token validation; appraisal and training rules
- Query SLAs, engagement-letter OTP acceptance, data-deletion two-person rule, licence seat limits
- Role-based access with per-client data isolation
- Review chain with maker-checker
- Versioned compliance rules generating obligations
- Deduplicated reminder engine with escalation
- Lead idempotency, spam and rate-limit checks
- Extra-work → invoice → posting to the firm's own books
- Staff-exit handover
- Backup and restore drill
- Append-only audit trail with before/after values

**Simulated (no external services are called):**

- WhatsApp, email and SMS delivery
- The UPI payment gateway
- Malware scanning (a filename/signature check)
- OCR and document extraction (rule-based on sample text)
- The "AI" summaries and command parser (deterministic templates and rules, no LLM call)
- Signed download links
- Off-site backups
- Government portal filing. The app records the acknowledgement and evidence; it does not file returns itself.

**Not in this MVP:**

- A real backend or multi-user database
- Real authentication
- Encryption at rest
- Biometric attendance (blueprint §20)
- GSP or MCA API integrations
- Tally or Zoho importers (listed as "available" in Integrations)

Compliance due dates come from a demo rule set and **must be verified against current government notifications** before anyone relies on them.

## Project layout

```
src/
  app/          shell, routing, sign-in, ⌘K command bar, demo guide, error boundary
  pages/        one folder per module (home, leads, clients, work, compliance, accounting,
                documents, billing, people, reports, settings, portal, site)
  components/   UI kit (ui.jsx), charts (viz.jsx), task widgets (work.jsx)
  domain/       pure business rules: ledger, gst, bankrec, compliance, tasks, rbac, leads, ...
  store/        in-browser store + service API (store/api/*): the future REST boundary
  state/        selectors that every dashboard KPI and its drill-down list share
  data/         seed data (fictional) and templates
tests/          acceptance tests mapped to blueprint §18
docs/           ARCHITECTURE.md: blueprint → implementation map and backend path
```
