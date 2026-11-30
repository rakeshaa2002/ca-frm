# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A frontend-only MVP of the Arquette Digital "CA Firm OS" / "CA Practice OS" blueprints (React 18 + Vite 8, HashRouter, lucide-react, hand-written SVG charts). There is no backend: an in-browser service layer mimics the planned REST API and enforces the same business rules. All data is fictional seed data generated relative to today's date. README.md documents demo personas and what is real vs simulated; docs/ARCHITECTURE.md maps blueprint sections to code.

## Commands

```bash
npm install
npm run dev            # http://localhost:5173
npm test               # all tests: node --test "tests/**/*.test.js"  (needs Node >= 22.12)
node --test tests/audit.test.js                      # one file
node --test --test-name-pattern="Voucher posting" tests/acceptance.test.js   # one suite/test
npm run build          # dist/ (base './', works from any sub-path)
npm run preview        # serve dist on :4173
```

There is no linter or type checker. CI (`.github/workflows/ci-cd.yml`) runs `npm ci`, `npm test` and `npm run build`; pushes to `main` deploy `dist/` to GitHub Pages (skips with a warning until Pages is enabled in repo settings).

## Architecture

Three layers; keep them separate:

1. **`src/domain/*` — pure business rules** (no React, no storage). Ledger posting/validation/statements (`ledger.js`, amounts in **integer paise**), GST voucher builders (`gst.js`), bank rec, compliance rule sets → obligations (`compliance.js`), task status model and review chain (`tasks.js`), RBAC and entity scoping (`rbac.js`), plus `trade.js` (invoice settlement, estimates/POs/recurring docs, TDS register), `fixedassets.js`, `controls.js` (budgets, cost centres, quality checker), `itax.js` (demo income-tax engine), `gstplus.js`, `hr.js` (payroll, QR, appraisals), `people.js` (attendance, leave, workload/capacity), `hrms.js` (work modes office / WFH / client place and the requests that approve them), `audit.js`, `practice.js` (health score, risk radar, Partner Action Centre). These run under plain Node in tests.

2. **`src/store/api/*` — the service API (future HTTP boundary).** `createApi(store)` in `api/index.js` composes groups (`leads, work, docs, clients, accounting, billing, people, audit, tax, hr, practice, admin` + `session/notifications/portal`). Every mutating method takes `actorId` first and wraps its work in `tx(actorId, action, fn)` from `store/ctx.js`, which: resolves the user, runs `fn` on the state, rolls back atomically on any thrown error (`store/core.js` snapshots with `structuredClone`), and writes an audit event via `done(result, { summary, target, entityId, before, after })`. Permission checks (`requirePerm`) and client scoping (`requireEntity`) happen inside each method. Errors are thrown with `fail(CODE, message)` (`domain/errors.js`).
   - `bindActor(api, userId)` pre-fills `actorId`; methods listed in `NO_ACTOR` (public/system ones like `createPublic`, `finishScan`, `runNudges`, `runScheduled`, `verifyOtp`) and methods whose names start with `_` are not prefixed. Add new system/no-actor methods to that set.
   - Methods are invoked with the group as `this` (e.g. `this._step`, `this.verifyOtp`).

3. **UI (`src/app`, `src/pages`, `src/components`).** `store/hooks.js`: `useDb()` (subscribes to the store), `useSession()`, `useApi()` (bound to the signed-in user), `useRun()` (calls an API fn and shows a toast on success/error). Dashboard numbers come from `src/state/selectors.js` so a KPI and its drill-down list share one function. `components/ui.jsx` is the UI kit; `Modal`/`Drawer` render through a portal to `<body>` (bento tiles create stacking contexts). Pages are lazy-loaded in `app/App.jsx`; the accounting workspace (`pages/accounting/Books.jsx`) has its own nested routes under `/accounting/:eid/*`.

**Store & seed.** `store/index.js` keeps one JSON document in `localStorage` (`caos.v1.db`), syncs across tabs via the `storage` event, and runs the reminder engine + scheduled messages every 60 s. `src/data/seed/index.js` builds the whole database deterministically from today's date; **bump `SEED_VERSION` whenever the seed shape or seed data changes** or browsers keep the old stored copy. Each seed module draws from its own named stream (`rng('people-v2')`, `rng('hrms-v1')`, …, `lib/rng.js`); put new seed data in its own module/stream (called after the existing ones) instead of drawing extra numbers from an existing stream, which would shift all data generated after it.

## Conventions and gotchas

- Journal lines are stored compactly (zero sides omitted): always read `(l.dr || 0)` / `(l.cr || 0)`.
- Posted vouchers are immutable; corrections go through `reverse` (reversal journals store **negated** item qty/amount — stock code normalises with `Math.abs` and a `reversal` flag). Drafts created by documents/recurring runs/depreciation must still pass maker-checker.
- Maker-checker is a recurring rule: the preparer of a voucher, task, workpaper, payroll run, handover, ITR computation or deletion request cannot approve it.
- After a year-end close, opening balances live in an `opening` journal of the new FY — don't also sum prior-year postings (see `carried` in `fixedassets.js`, `balances()` in `ledger.js`).
- PAN/GSTIN/bank numbers are masked in lists and blocked in chat, notes and templates; reveal is logged.
- Tax, GST, payroll and compliance values are demo rule sets (`IT-DEMO-FY2025-26`, `PAYROLL_RULES`, rule versions in `compliance.js`) and must stay labelled as such in the UI; IRN/e-way numbers are sandbox records.
- Tests (`tests/*.test.js`) build the seed once per file, `structuredClone` it into a new store in `beforeEach`, and exercise the real service layer via `createStore` + `createApi` + `bindActor`; prefer adding tests there rather than mocking. The seed depends on the clock (today's attendance only exists once the check-in time has passed), so tests that check in/out normalise that state first (see `tests/hrms.test.js`).
- `conversations(db, user)` feeds the Communication boxes, channel counts, list and sidebar badge. Only a non-automatic, non-failed outgoing message answers a client, so pass `auto: true` to `comm()` for every system message, including client events such as uploads. Query replies (`template: 'query_reply'`) belong to their query, not the portal conversation.
- Agreements: `domain/agreements.js` lists engagement letters (`db.engagementLetters`, one live version per client and FY) and other agreements (`db.agreements`) together. Status comes from the dates and signature and is never stored; renewals link back with `renewsId`. `agreementActions()` feeds the page, the admin home and the Partner Action Centre.
- Queries: stored statuses are `open` (waiting for us), `answered` (shown as "Awaiting client") and `closed` (shown as "Resolved"); `fromFirm` marks a question we asked the client. Check lateness with `queryWait(q)`, not `slaDueAt`. Use `queryRows()` for lists and counts, and `queryAssignees()` for who can be assigned. Link to a query with `/comms?c=query:<id>`.
- Client tax records: `taxRows()` lists each return once, joining Compliance filings, ITR records (`db.itrRecords`; `estimate` ones are projections, not returns) and `db.taxRecords` (already filed outside the app; open work belongs in `db.obligations`). It groups by the year a return is *for* (`fyOfKey(period.key)`), while the Compliance page groups by due date. New ways to record a filing must check `alreadyRecorded()`.
- Row actions behind ⋮ use `components/RowMenu.jsx` (rendered into `<body>` so a scrolling table can't cut it off). Masked PAN/GSTIN/bank numbers use `components/Reveal.jsx`. Link to a notice with `/compliance?view=gst&desk=notices`.
- `pages/agreements` and `pages/queries` export a list that takes an optional `entity`: the menu screen and the client page tab are the same component.
- Load pages with `lazyPage` (`app/lazyPage.js`), not `React.lazy`, which never retries a failed load.
- Billing: `paidState()` is paid / part / unpaid whatever the due date (overdue is separate); `invoiceState()` is the older mixed state. TDS counts as received, so billed − received = outstanding. `pages/billing/Billing.jsx` checks `billing.view` itself because routes are not guarded by role.
- A document's status comes from `docStatus(doc, request)`; `doc.verified = { v, by, at }` applies to that version only. Set it through `docs.review` (files for a request) or `docs.verify` (all others), never directly. Use `folderList(db)` for folders (standard + `db.docFolders`) and `homeFor(docType)` for a requested type's folder and category; every new `DOC_TYPES` key needs a `TYPE_HOME` entry. `documentRows()` + `inDocBox()` feed the boxes, folder counts and table.
- Obligations can be `status: 'na'` (not applicable, set by `api.work.setApplicable`). `obligationRows()` leaves them out unless called with `{ withNa: true }`; code reading `db.obligations` directly must skip them.
- The store mutates state in place. `useDb()` returns a fresh top-level view of `db` per revision so `useMemo(…, [db])` recalculates, but nested objects keep their identity: depend on `db`, not on a nested record, and never write to `db` in the UI. Effects that fill editable fields must depend on values (ids, strings), not on derived arrays or objects, or a store change will overwrite what the user is typing.
- Notifications and seed data store in-app links (e.g. `/people/leave`, `/people/payroll`); when moving a route, keep the old path working (redirect) rather than breaking stored links.
- `main.jsx` imports `App` before `styles/app.css`, so a feature stylesheet imported by a component (e.g. `styles/hrms.css`) loads *earlier* and needs higher specificity to override `app.css` rules.
- Demo access: MFA code `246810`; portal magic links `#/portal/m/demo-sharma`, `demo-sundaram`, `demo-bluepeak` (OTP is shown on screen).
