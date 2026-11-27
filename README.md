# CA Firm OS: frontend MVP

[![CI/CD](https://github.com/rakeshaa2002/ca-frm/actions/workflows/ci-cd.yml/badge.svg)](https://github.com/rakeshaa2002/ca-frm/actions/workflows/ci-cd.yml) · Live demo: https://rakeshaa2002.github.io/ca-frm/

A working, clickable MVP of the **Arquette Digital CA Firm Operating System** blueprint. It runs entirely in the browser. The firm workspace, per-client double-entry books, the growth funnel (website → chatbot → CRM → client), the compliance calendar, documents and the client portal, people, billing, reports and settings are all built.

There is no backend yet. A service layer inside the app mirrors the blueprint's REST API and enforces the same rules a server would (permissions, maker-checker, balanced journals, period locks, audit). That logic can move to a real backend later without rewriting the screens. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

> All firm, client, staff and financial data is **fictional demo data**, generated relative to today's date.

## Run it

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # 58 tests: §18 acceptance + accounting documents + audit + Practice OS modules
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
| CA Rajiv Menon | Owner / Managing Partner | Executive Radar, Partner Action Centre, approvals (payroll, audit sign-off, deletion), reports, settings, licence |
| CA Sunita Iyer | Partner (CA reviewer) | Final review level, audit sign-off with UDIN, Action Centre |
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
- **Partner Action Centre** (sidebar, partners): reviews, payroll approval, audit sign-offs, support access, renewals and high-risk clients in one queue; plus a Client Service Health list.
- **Client 360°**: health score with its factors, engagement letters (draft → send → client OTP acceptance), client queries, tax records and firm memory on every client.
- **Accounting controls** (any client's books → Assets & controls / Quality check): fixed-asset schedule tied to the ledger, depreciation run (draft journal), income-tax block depreciation, asset register with physical verification, budgets vs actual, cost centres, recurring journals, and the Accounting Quality Checker.
- **Tax & compliance**: Compliance Control Centre (risk radar + matrix), GST desk (return-readiness checklist computed from data, e-invoice / e-way bill records, GSTR-9 working, notices), income-tax records with computation (old vs new regime, AIS/26AS reconciliation, prior-year comparison, advance-tax plan), Forms 16/16A, MCA meetings & resolutions with MGT-14 tracking.
- **People & HRMS**: QR attendance (optional geofence), overtime from attendance, payroll with PF/ESI/PT/TDS posting to the firm's books after maker-checker approval, payslips, appraisals (self → manager → HR) and training with knowledge checks.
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
