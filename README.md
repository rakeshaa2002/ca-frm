# CA Firm OS: frontend MVP

A working, clickable MVP of the **Arquette Digital CA Firm Operating System** blueprint. It runs entirely in the browser. The firm workspace, per-client double-entry books, the growth funnel (website → chatbot → CRM → client), the compliance calendar, documents and the client portal, people, billing, reports and settings are all built.

There is no backend yet. A service layer inside the app mirrors the blueprint's REST API and enforces the same rules a server would (permissions, maker-checker, balanced journals, period locks, audit). That logic can move to a real backend later without rewriting the screens. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

> All firm, client, staff and financial data is **fictional demo data**, generated relative to today's date.

## Run it

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # 25 acceptance tests from blueprint §18
npm run build      # static build in dist/ (relative paths, works from any folder)
npm run preview    # serve the build on http://localhost:4173
```

Requires Node 22 or newer (the test script uses `node --test` with a glob). Data is saved in the browser (`localStorage`) and stays in sync across open tabs. To start over, use **Settings → Backups & data → Reset demo data**, or the reset button in the persona menu.

## Signing in

The sign-in page lists every demo persona. **Partners and CA reviewers need MFA. The demo code is `246810`.**
To switch persona without signing out, click your avatar (top right). This bypasses MFA and is demo-only.

| Persona | Role | What to look at |
|---|---|---|
| CA Rajiv Menon | Partner / owner | Executive Radar, approvals, revenue leakage, reports, settings, audit |
| CA Sunita Iyer | CA reviewer | Final review level, audit work |
| Arun Kumar / Deepa Krishnan | Manager | Kanban, capacity heatmap, drag-to-reassign, voucher anomalies |
| Prakash Nair / Vikram Rao / Sandeep Joshi | Senior | Review level 1, voucher approval (checker) |
| Meera Subramanian / Karthik Raman / Fatima Sheikh | Article / junior | Guided "Today" list, Focus Mode, SOP checklists, voucher drafts (maker) |
| Anitha George | HR | Attendance, leave, timesheets, exit handover |
| Lakshmi Venkat | Billing | Invoices, receivables, extra work, firm books |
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
