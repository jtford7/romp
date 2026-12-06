# Phase 6 — qualify the product

October 10, 2026. **Qualification tooling and a full local rehearsal are done. The live qualification run hasn't started.** Phase 6 is passed only by running controlled real accounts through the product: real Supabase Auth, real Google consent, two browsers, two workspaces. None of those are configured yet, and no credentials were used or requested in this session.

## Gate (from the execution plan)

All intended test records reconcile; no unresolved access or data-loss issues; reconnect and recovery work.

## Delivered

- **Source reconciliation ledger**: `npm run qualify -- source <connectionId> [ledger.csv]` (`product/server/qualify/`). It reads the connection's complete current selection from Google using the same adapter and import window as the worker, then matches every in-scope record to exactly one Romp record. Each record gets one status:
  - `reconciled`
  - `missing`: in the source, absent from Romp although it changed before the last sync
  - `outdated`: a Calendar ETag differs from what Romp stored
  - `pending`: changed after the last completed sync, so not yet expected
  - `extra`: active in Romp, gone from the source

  It also counts duplicates, including the same record imported through a second connection, and reports sync delay (p50/p95/max). The exit code is 0 only on a pass. The CSV has the spec's ledger columns and neutralizes spreadsheet formulas.
- **Native coverage ledger**: `npm run qualify -- native <workspaceId> [ledger.csv]`. For each inquiry it reports person link, follow-ups, active-owner coverage of open follow-ups, completion notes and person corrections. Nonzero exit if any open inquiry lacks a follow-up, or a follow-up's owner is no longer active.
- **Scenario rehearsal** (`tests/qualification.test.ts`) runs every step of the representative scenario against the real migrations, worker and connection service, with a scripted Google source that changes between steps:
  - Calendar authorization, selection and sharing; time zone and source ID preserved; a reschedule shows `pending`, then updates the same appointment; a cancellation keeps history.
  - A deliberately missed record produces `FAIL`, and a reconciliation recovers it.
  - An abandoned worker lease is retried to completion.
  - Repeated full reconciliations create no duplicates.
  - The native workflow, as admin and member, produces shared history and full coverage.
  - Gmail imports only the selected label and creates no inquiries.
  - Beta can't read Alpha's records by known ID, context or export, and Beta's own export has none of Alpha's data. A revoked member is denied immediately.
  - Disconnect stops jobs and keeps context. Reconnect imports a record added meanwhile without duplicating any existing record.

  A deliberate fault in the ledger (treating absent records as reconciled) makes the rehearsal fail, so the assertions are live.

`npm run check`: **150 tests pass**, strict TypeScript and the production build pass.

## What the rehearsal does not prove

PGlite is one in-process connection, so it can't show behavior under real concurrent PostgreSQL connections, Supabase Auth/PostgREST, Google's actual consent and token behavior, quotas, real timing, or browser usability. Those are exactly what the live run below covers.

## Live qualification protocol

### Prerequisites (Jacob unless noted)

1. A development Supabase project (free) with all eight migrations, Google sign-in configured, and `.env.local`/`.env.server` filled in. Setup is in `product/README.md` and `product/CONNECTORS.md`.
2. A Google Cloud project in testing mode with Calendar and Gmail APIs enabled, the connector OAuth client, and test users added.
3. Four controlled Google accounts: **Alpha admin**, **Alpha member**, **Beta admin**, and a **source account** that owns a test calendar and a test Gmail label. Use generated test content only, never real customer data.
4. `ROMP_ENABLED_CONNECTORS=google-calendar,gmail`, `npm run server` and `npm run dev` running. Engineering takes a first backup (`npm run ops -- backup …`) before starting.

### Test record plan

| Source | Records to create | Changes during the run |
| --- | --- | --- |
| Test calendar | 3 timed events in two time zones, one weekly recurring series (4 instances in range), 1 all-day event | Reschedule one event, cancel one recurring instance, delete one event, add one event while disconnected |
| Test Gmail label | 5 incoming messages; 1 message outside the label; 1 sent message | Remove one message from the label, delete one, add one while the worker is stopped |
| Romp (manual) | 3 inquiries (one with an existing person's email, one with a conflicting name) | Assign, note, complete, close; correct one person link |

Record each source ID in the evidence log as you create it.

### Steps and evidence

| # | Action | Requirement | Pass evidence |
| --- | --- | --- | --- |
| 1 | Alpha admin signs in and creates Alpha; Beta admin creates Beta | Sign-in is identity-only | Consent screen shows name/email/profile only |
| 2 | Invite Alpha member (second browser); join | R01 | Member sees Alpha and not Beta |
| 3 | Connect Calendar using the **source account**; try denying once, then partial consent, then full consent | Connection acceptance | Denial and partial consent leave no connected state; full consent shows the selection and sharing step |
| 4 | Select the test calendar and range, confirm sharing | R07, R08 | First import completes; `qualify source` **PASS**; time zones correct in UI |
| 5 | Make the calendar changes from the table | R07 | After the next sync, `qualify source` **PASS**; rescheduled and cancelled events keep their Romp IDs (compare CSVs) |
| 6 | Connect Gmail with the test label | R06 | `qualify source` **PASS**; out-of-label and sent messages absent; no inquiries created |
| 7 | Stop `npm run server` for 15 min; add a message; restart | R06, R08 | `worker.backlog` alert raised then resolved; next `qualify source` **PASS** |
| 8 | Native workflow across both browsers; edit the same task in both | R02–R05, R10 | Conflict shown, no silent overwrite; `qualify native` exit 0; history identical in both browsers |
| 9 | Beta admin pastes Alpha record IDs into requests / searches Alpha terms | R01 | Nothing returned; export has only Beta |
| 10 | Revoke Alpha member while signed in | R01 | Next request denied; their open tasks show in coverage as needing reassignment |
| 11 | Revoke Romp access in the source account's Google permissions page | R08 | Connection shows Reconnect; no import errors leak details |
| 12 | Disconnect Calendar (keep context), add an event, reconnect with the same account and selection | Reconnect | `qualify source` **PASS** with no duplicates; original Romp IDs unchanged |
| 13 | Reconnect attempt with a different Google account | Connection acceptance | Rejected with the original-account message |
| 14 | Delete imported context on Gmail | Deletion | Context gone, native notes and tasks intact |
| 15 | Engineering: `npm run ops -- backup`, then restore drill into a scratch project | Phase 5 gate carry-over | Restore reconciles; drill recorded |
| 16 | Keyboard-only and phone-width pass over capture → assign → complete | R11 | Every control reachable and labelled; no horizontal scrolling; errors readable |

### Daily during the observation window

Run `qualify source` for each connection and `qualify native` for Alpha once a day; keep the CSVs. Each `pending` must become `reconciled` on the next run. Any `missing`, `outdated`, `extra` or duplicate row is a defect until explained and fixed. Record sync-delay p50/p95 against the provisional five-minute target, without promising it to customers. The observation window length is Jacob's call; one week of daily ledgers is the suggested minimum.

### Usability check (R11 and workflow time)

Time Jacob, and ideally one person new to Romp, on three tasks with no help: capture an inquiry and assign a follow-up; find a person's imported meeting and link the identity; complete the follow-up with a note. Note every hesitation or wrong click. These times become the baseline. No productivity claim is made without one.

### Evidence log template

For each step: date, step #, accounts and workspace used, expected result, observed result, ledger file name, pass/fail, defect link if any.

## Exit

Phase 6 passes when every step passes, every daily ledger in the window passes (or every `pending` row clears the next day), and no access or data-loss defect is open. Phase 7, independent customer onboarding, follows. Public Gmail availability still depends on the Phase 5 OAuth decisions.
