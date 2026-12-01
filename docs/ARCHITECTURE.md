# Architecture: from blueprint to MVP

This document maps the **Arquette Digital CA Firm OS Developer Blueprint** to the frontend MVP and explains how to move it onto a real backend. Read the [README](../README.md) first for how to run and demo it.

## 1. Shape of the system

```
 Screens (src/pages, src/app)          React 18 + react-router (hash routes), lucide icons, SVG charts
        │  useApi() → bound to the signed-in user
        ▼
 Service API (src/store/api/*)         one module per REST resource; every mutation goes through tx()
        │  tx(actor, action, fn)       ─ permission + entity scope checks (domain/rbac)
        │                              ─ business rules (src/domain/*), pure functions
        │                              ─ atomic: works on a snapshot, rolls back on any error
        │                              ─ appends an audit event (actor, role, tenant, client, before/after, IP, device)
        ▼
 Store (src/store/core.js)             single JSON document in localStorage (key caos.v1.db),
                                       cross-tab sync via the storage event, seed version check
```

- **The service API is the future HTTP boundary.** Each method takes `actorId` first, like an authenticated request. Screens never change data directly. Each method body is what the server handler will do.
- **Domain modules are pure** (no React, no storage). `ledger.js`, `gst.js`, `bankrec.js`, `compliance.js`, `tasks.js`, `rbac.js`, `leads.js`, `billing.js`, `people.js`, `documents.js`, `anomalies.js`, `nl.js` and `extract.js` can move to the backend as they are, and the tests already run them under plain Node.
- **Selectors (`src/state/selectors.js`)** compute every dashboard KPI. The drill-down list behind a KPI uses the same function, so a tile and its list always agree (blueprint §12).

## 2. Blueprint section → where it lives

| Blueprint | Implementation |
|---|---|
| §1 Product, tenancy, white-label | `data/seed/firm.js`; Settings → Firm & brand (`admin.updateBrand`), accent colour applied app-wide; tenant id on every audit event |
| §2 Personas & RBAC | `domain/rbac.js` (roles, permissions, data scope); Settings → Users & roles (matrix + audited role changes) |
| §3 Two workspaces | Firm workspace = all modules; per-client **Accounting workspace** at `/accounting/:clientId/*`; firm's own books are client `e_firm` |
| §4 Navigation | `app/Shell.jsx` `navFor(user)`: Home, Leads, Clients, Work, Compliance, Accounting, Documents, Billing, People, Reports, Settings |
| §5 Growth: website → chatbot → CRM | `pages/site` (enquiry form with consent, honeypot, timing check; chatbot hand-off), `api/leads.js` (idempotency, dedupe, rate limit, round-robin routing, SLA), `pages/leads` |
| §6 Lead → client conversion | `leads.convert`: one transaction creates entity, contacts, engagement, compliance obligations, tasks, document requests and a portal invite; the lead and its attribution are kept |
| §7 Work & task status model | `domain/tasks.js` (statuses, review chain senior → manager → CA, maker-checker, client OTP approval, filing evidence); `pages/work` (list, Kanban, review queue, templates), Focus Mode |
| §8 Accounting engine | `domain/ledger.js` (double entry in paise, posting rules, reversal-only corrections, period lock, year-end close, TB / P&L / BS / cash flow / ageing), `gst.js`, `gst2b.js`, `bankrec.js`, `anomalies.js`, `trade.js` (FIFO invoice settlement, estimates/POs/recurring templates, item ledger, TDS register); `pages/accounting/*` incl. Sales, Purchases, Inventory, TDS |
| §9 Compliance | `domain/compliance.js` (versioned rule sets with effective dates → obligations; audited overrides); `pages/compliance` (calendar heatmap, filterable list, rule sets, ITR / TDS / ROC worklists, filings register); audit files in `domain/audit.js` + `api/audit.js` + `pages/compliance/Audit.jsx` |
| §10 Documents, portal, communication | `api/docs.js` (requests, quarantine + scan, review, versioning, nudge engine with dedupe + escalation, signed links); `pages/documents`, `pages/portal` (magic link + OTP, camera upload with SHA-256, approvals, UPI pay, messages); WhatsApp only with recorded consent |
| Tasks and Compliance pages | `workYear`, `nextActionOf`, `obligationBucket`, `complianceCounts` in `state/selectors.js` feed both the boxes and the tables; `pages/work/WorkSummary.jsx`, `pages/compliance/Obligations.jsx`, `components/CountBox.jsx`; `api/work.js` `setApplicable` |
| Documents page | `documentRows`, `inDocBox` in `state/selectors.js`; folders, categories and `docStatus` in `domain/documents.js`; `api/docs.js` `upload`, `verify`, `organise`, `addFolder`, `removeFolder`; `pages/documents/Library.jsx`, `UploadModal.jsx` |
| Communication page | `domain/comms.js` (`unanswered`, `queryWait`, `respondBy`); `domain/chat.js` (rooms, access, files, read receipts); `conversations` in `state/selectors.js`; `api/clients.js` `sendMessage`, `noReplyNeeded`; `api/practice.js` `postChat`, `createGroup`, `deleteChat`, `seenChat`; `pages/comms/Messages.jsx`; shared `components/chat.jsx`; `lib/chatFiles.js` (IndexedDB; use private storage and real scanning on a server); `lib/presence.js` |
| Audio and video calls, client chat in the portal | `domain/chat.js`; `api/practice.js` `openDm`, `startCall`, `joinCall`, `declineCall`, `leaveCall`; `api/admin.js` `portal.message`; `app/Calls.jsx` (wraps the staff app and the portal); `lib/callRoom.js` (WebRTC; replace its BroadcastChannel with a signalling server and add STUN/TURN for real use); `pages/portal/PortalChat.jsx` |
| Agreements | `domain/agreements.js` (status, periods, next actions); `api/practice.js` `generateLetter`, `sendLetter`, `saveAgreement`, `skipRenewal`, `removeAgreement`; `pages/agreements/Agreements.jsx` |
| Queries | `domain/queries.js`; `queryRows` in `state/selectors.js`; `api/practice.js` `raiseQuery`, `replyQuery`, `setQuery`; `pages/queries/Queries.jsx`; conversations in `pages/comms/Messages.jsx`; client replies in `pages/portal/Portal.jsx` |
| Client tax records | `domain/taxrecords.js`; `taxRows`, `taxStatus`, `taxDeadlines`, `keyTaxDocs`, `ackDoc` in `state/selectors.js`; `api/tax.js` `saveTaxRecord`, `removeTaxRecord`; `pages/clients/TaxRecords.jsx`; `components/RowMenu.jsx`, `components/Reveal.jsx` |
| Billing invoices and payments | `paidState`, `invoicePeriod` in `domain/billing.js`; `invoiceRows`, `paymentRows`, `billingTotals` in `state/selectors.js`; `api/billing.js` `sendReminders`; `pages/billing/Invoices.jsx` |
| §11 People | `api/people.js`, `domain/people.js` (attendance and corrections, leave, timesheets, workload model); `pages/people` (heatmap, approvals, exit handover with second-person sign-off); check-in with work mode (office / home / client place) and its requests in `domain/hrms.js`, `app/CheckInButton.jsx`, `pages/people/MyDay.jsx`, `Requests.jsx` |
| §12 Dashboards | `pages/home/*` (Partner Executive Radar, Manager desk, Staff "Today", reviewer / billing / HR / support homes); bento layout saved per user; every KPI clickable, shows "Updated" time and applied filters |
| §13 Billing & revenue leakage | `api/billing.js`, `domain/billing.js` (GST invoices, payments with client TDS, extra work → client approval → invoice → firm books); `pages/billing` |
| §14 Reports | `pages/reports` (firm overview, compliance, productivity, profitability with stated assumptions, growth, client statements); CSV export |
| §15 API | `store/api/*`, see section 3 |
| §16 Security & audit | entity isolation in `rbac.visibleEntityIds` / `requireEntity`; masked PAN/GSTIN/bank numbers with logged reveal; MFA for configured roles; append-only audit with before/after; time-limited support access |
| §17 Backups | `admin.runBackup`, `admin.restoreDrill` (restore into an isolated copy, compare counts and checksum), `admin.exportData` (JSON, vault secrets removed) |
| §18 Acceptance tests | `tests/acceptance.test.js`, see section 5 |
| §19 Demo story | `app/DemoGuide.jsx`; steps tick off from the audit trail |
| UI direction (calm, glass, bento, rings, pulse < 48 h, ⌘K, voice, zero-touch ingestion, focus mode, nudges, role-wise UX) | `styles/app.css` tokens (light and dark), `components/viz.jsx` (rings, sparklines, heatmaps), `app/CommandBar.jsx` + `domain/nl.js`, `pages/clients/Onboard.jsx` + `domain/extract.js`, `pages/work/FocusMode.jsx` |

## 3. Service API → REST

Method names map one-to-one to endpoints. The calling user becomes the authenticated principal, not a parameter.

| Module | Methods (proposed route) |
|---|---|
| leads | `createPublic` (POST /public/leads, domain-verified, idempotency key), `create`, `setStage`, `assign`, `addNote`, `sendProposal`, `acceptProposal`, `markLost`, `convert` (POST /leads/:id/convert) |
| clients | `create`, `update`, `addGstin`, `revealId` / `revealSecret` (POST, logged), `sendMagicLink`, `sendMessage`, `setConsent`, `addEngagement` (POST /clients/:id/engagements), `endEngagement` |
| work | `create`, `transition` (POST /tasks/:id/transitions), `toggleChecklist`, `comment`, `checkAssignment`, `reassign`, `recordClientApproval`, `overrideDue` |
| accounting | `createVoucher`, `updateDraft`, `submit`, `approve`, `post`, `approveAndPost`, `reject`, `reverse`, `deleteDraft`, `createAccount`, `lock`, `reopen`, `closeYear`, `autoMatch`, `match`, `unmatch`, `previewImport`, `importStatement`, `voucherFromStatement`, `markReconciled`, `createParty`, `setCreditDays`, `saveDoc`, `setDocStatus`, `convertDoc`, `runRecurring` (scheduled job), `createItem`, `stockAdjust` (all under /clients/:id/books/...) |
| audit | `create`, `setPlanning`, `toggleStep`, `addWorkpaper`, `reviewWorkpaper`, `resubmitWorkpaper`, `addSample`, `raiseFinding`, `updateFinding`, `signoff` (all under /audit-files/:id/...) |
| docs | `request`, `upload` (→ quarantine), `finishScan` (scanner callback), `review`, `runNudges` (scheduled job), `setExpiry`, `downloadLink` |
| billing | `createInvoice`, `updateDraft`, `approveInvoice`, `recordPayment`, `voidInvoice`, `sendReminder`, `logExtra`, `reviewExtra`, `recordClientApprovalExtra`, `extraToInvoice` |
| people | `checkIn`, `checkOut`, `requestCorrection`, `decideCorrection`, `requestLeave`, `decideLeave`, `logTime`, `deleteTime`, `submitWeek`, `approveTime`, `handover`, `updateHandoverChecklist`, `signoffHandover` |
| admin | `updateBrand`, `updateUser`, `updateSetting`, `updateSitePage`, `requestSupport`, `decideSupport`, `revokeSupport`, `runBackup`, `restoreDrill`, `exportData`, `addBranch`, `setUserBranch` |
| portal | `openLink`, `sendOtp`, `verifyOtp` (rate-limited, 5 attempts), `approveFiling`, `message` |
| session | `login` (MFA for configured roles), `switchTo` (demo only, remove in production) |

Error codes thrown by `domain/errors.js` map to HTTP statuses:

| Error code | HTTP status |
|---|---|
| `VALIDATION` | 422 |
| `UNBALANCED`, `CROSS_ENTITY`, `CONSENT`, `NOT_BILLABLE` | 422. Ledger errors carry the full list of rule failures in `details`. |
| `LOCKED_PERIOD` | 423 |
| `UNAUTHENTICATED`, `MFA_REQUIRED` | 401 |
| `FORBIDDEN`, `MAKER_CHECKER`, `BLOCKED`, `UNKNOWN_DOMAIN` | 403 |
| `NOT_FOUND` | 404 |
| `CONFLICT`, `DUPLICATE`, `INVALID_TRANSITION`, `IMMUTABLE` | 409 |
| `EXPIRED` | 410 |
| `RATE_LIMITED` | 429 |

## 4. Rules worth knowing

- **Money** is stored as integer paise in the ledger, so totals never drift. Journal lines are stored compactly (zero sides omitted), so always read `(line.dr || 0)`.
- **Corrections:** a posted voucher is never edited. `reverse` creates a linked, balanced reversal.
- **Maker-checker:** for tasks, vouchers, extra work, leave, timesheets, attendance corrections and handover sign-off, the person who made something cannot approve it.
- **Entity isolation:** books, documents and tasks are scoped to the client. A journal cannot mix accounts from two clients. Staff see only clients they are assigned to (managers see their team's clients, partners see all). HR has no client access.
- **Reminders** are idempotent per request, channel and day. Escalation to a person happens once, when the request is overdue, or when the deadline is three days away and the client has had two days to respond.
- **Audit** events are written inside the same transaction as the change. The in-browser log keeps the latest 1,500 events; the server version must be unbounded and append-only.

## 5. Acceptance tests (blueprint §18)

`npm test` runs 36 tests against the real service layer with a fresh seed. The 25 blueprint §18 tests:

- **Lead from website page:** UTM, page and consent saved; idempotency; duplicate merge; consent required; honeypot quarantined; tenant from verified domain; rate limit
- **Lead conversion:** client created once; attribution kept; engagement, checklist and tasks generated
- **Voucher posting:** debit = credit; imbalanced journal rejected atomically; permissions and maker-checker; immutability and reversal; locked period
- **P&L / balance sheet:** a hand-built ledger matches an independent calculation; seeded books balance in both financial years; opening = previous closing
- **Entity isolation:** no cross-client lines; staff and clients see only their scope
- **Approval workflow:** no self-approval; rejection returns with comments; full chain → client OTP → filing with evidence
- **Document portal:** infected file blocked; clean upload moves the request forward; reminders deduplicated
- **Bank reconciliation:** matches marked, exceptions visible, totals validated
- **Extra work:** unapproved work can't be invoiced; the invoice posts to the firm's books, not the client's
- **Staff exit:** tasks reassigned, access revoked, history kept
- **Deadline rules:** calendar built from versioned rules with effective dates; overrides audited
- **Backup restore:** the drill reproduces counts and checksum

Added with the sales/purchase, inventory and audit modules (`tests/accounting-docs.test.js`, `tests/audit.test.js`):

- Invoice-level settlement reconciles to the ageing report and party ledgers; a receipt settles the oldest invoice first
- Estimates never post; conversion creates a draft that still needs maker-checker; POs need the vendor bill number; recurring runs are idempotent
- Stock adjustments revalue closing stock at weighted average with the balance sheet still balanced; reversing a purchase removes its stock
- TDS deductions equal credits to TDS payable; due-date rule (7th, 30 April for March)
- Audit: preparer cannot review own workpaper; sign-off order and blockers; UDIN; file locks after partner sign-off; HR has no access

The UI was also checked in Chrome:
- every route as each of the 8 staff personas (600 page visits, no runtime errors);
- the demo story driven through the real screens, including portal OTP, a clean upload, a blocked EICAR upload, the review chain, the handover sign-off rule and the audit entries;
- phone width (390 px) with no horizontal page scroll;
- light and dark themes.

## 6. Moving to a real backend

1. **Stand up the API.** Port `store/api/*` to route handlers (Node/NestJS or similar) and move `src/domain` as-is. Replace `tx()` with a database transaction plus an audit insert in the same transaction.
2. **Choose a database.** Use Postgres with a `tenant_id` on every table and row-level security for tenant and client isolation. Give ledger tables an immutable posted state and money columns as `bigint` paise.
3. **Swap the client.** Replace `createApi(store)` with a thin fetch client exposing the same method names. Screens keep calling `useApi().module.method(...)`. Swap the `useDb()` reads for query hooks per screen (React Query or similar).
4. **Add real infrastructure:**
   - authentication (OIDC + TOTP MFA)
   - S3-compatible storage with a real virus-scan queue (ClamAV or a vendor)
   - signed URLs
   - a WhatsApp Business provider with templates
   - SMS OTP
   - a UPI gateway with webhooks
   - a scheduler for the nudge engine and backups
5. **Keep the tests.** The acceptance tests call the service methods, so point them at the HTTP client and they become API contract tests.

## 6b. Practice OS product map → implementation

| Practice OS module / feature | Where it lives |
|---|---|
| Roles (Owner, Partner, Admin / Accounts / Tax / Audit Manager, Executive, Junior, HR, Client, Support) | `domain/rbac.js` (new `admin` role; relabelled roles; permissions for comms, knowledge, payroll, appraisals, ITR, licence, deletion) |
| 01 Dashboard — Partner Action Centre | `domain/practice.js` `partnerActions`; `pages/home/ActionCentre.jsx` (+ tile on the Executive Radar) |
| 02 Client 360°, engagement letters & renewals, client service health, queries | `domain/practice.js` `clientHealth`, `letterBody`; `domain/agreements.js`; `api/practice.js`; `pages/clients/Client360.jsx`; portal OTP acceptance in `api/admin.js` `portal.acceptLetter` |
| 03 Fixed assets, depreciation, budgets, cost centres, recurring entries, Accounting Quality Checker | `domain/fixedassets.js`, `domain/controls.js`, recurring journals in `domain/trade.js`; `api/accounting.js`; `pages/accounting/Controls.jsx` |
| 04 GST readiness, e-invoice / e-way records, GSTR-9, notices; ITR records & tax engine; Forms 16/16A; MCA meetings & resolutions; Compliance Control Centre / Risk Radar | `domain/gstplus.js`, `domain/itax.js`, `domain/practice.js` `riskRadar`; `api/tax.js`; `pages/compliance/Tax.jsx`; Forms 16/16A in `pages/accounting/Tds.jsx` |
| 05 Knowledge base, SOPs, training, Firm Memory | `api/practice.js`, `api/hr.js` `completeCourse`; `pages/knowledge/Knowledge.jsx` |
| 06 Payroll, payslips, overtime, QR / geofenced attendance, appraisals, training, capacity planner | `domain/hr.js`, `api/hr.js`; `pages/people/Hr.jsx`; capacity heatmap in `pages/people/People.jsx` |
| 07 Communication Centre (team chat, queries with SLA, central history, templates, scheduled messages) | `api/practice.js`; `pages/comms/Comms.jsx`; scheduled sends run with the reminder engine in `store/index.js` |
| 08 Licence controls, data export / deletion | `api/practice.js` `updateLicence`, `requestDeletion`, `decideDeletion`; `pages/settings/Admin2.jsx` |
| AI Practice Assistant | `app/Assistant.jsx` — intent rules over permission-filtered data; replace `answer()` with an LLM + retrieval call on the server later |

New API groups: `tax` (ITR, notices, IRN/EWB records, meetings, TDS certificates), `hr` (salary, payroll, QR check-in, appraisals, training), `practice` (chat, queries, templates, scheduling, knowledge, memory, engagement letters, deletion, licence), `audit`. Tests: `tests/practice-os.test.js` (22 tests).

## 7. Known limitations of the MVP

- Single browser, single user at a time. There is no concurrency control beyond last-write-wins across tabs.
- The seed is regenerated relative to today. Bumping `SEED_VERSION` (`data/seed/index.js`) resets stored data.
- The command bar and "AI" summaries are rule-based (`domain/nl.js`). An LLM can replace them behind the same functions.
- Document extraction reads text from built-in samples. Real OCR is a backend job.
- Compliance rules are a demo set and must be checked against current notifications by the firm.
- Account lockout after failed MFA attempts is configurable in Settings but not enforced in this demo (a failed sign-in is rolled back with the transaction); a server would count failures outside the transaction.
- Tax, payroll and GST values are demo rule sets (FY 2025-26). Marginal relief, full payroll compliance (returns, Form 24Q generation), and biometric devices are out of scope; IRN / e-way bill numbers are sandbox records.
- The AI Practice Assistant is rule-based; no language model is called and no client data leaves the browser.
