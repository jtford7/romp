> Latest: Phase 3 now has **93 passing tests** and a successful build. Correction UI, tasks, notes, search and export are delivered locally. See [Phase 3 evidence](../phase-3/README.md). The earlier snapshot below is retained as historical evidence.

# October 8, 2026 — SSO, membership controls, and inquiry capture

**75 tests pass; strict TypeScript and production build pass.** Four migration files are replayed without modification in a local PostgreSQL engine with a minimal Supabase identity fixture. Auth and browser form tests use mocks, not a live provider. Dependency installation reported zero vulnerabilities.

## Delivered

- Optional company SSO form alongside Google identity sign-in, with domain validation, fixed-origin callbacks, safe destination checks, pending/error recovery and double-submit prevention. Unknown provider errors preserve entered values. Unconfigured preview exposes the form without submitting authentication.
- Member/Admin role changes and explicit restoration with transactional activity/audit, current access checks and optimistic versions. Owner accounts remain protected. Restoration does not reactivate external connections.
- Native inquiry capture and list UI, with validated name/email/message, exact email matching, explicit ambiguity/conflicting-name review, and deliberate separate-person creation. No name-only merging, no inferred companies, and no external message sending.
- An atomic database command saves inquiry, person link, activity, audit and a retry receipt. A repeated command returns the same IDs; replay cannot bypass revocation. The browser retains only a draft hash/random command ID in tab storage, scoped to user/workspace, so identical retries can survive a reload without storing contact contents there. If storage is unavailable, only in-memory retry continuity is available.
- Database person-link correction records old/new links and rejects stale versions or cross-workspace targets. Its correction interface remains pending.

## Meaningful checks

New database cases cover separate same-email user identities, role escalation/owner protection, stale changes, invitation invalidation after demotion, explicit restoration, source-connection suspension, inquiry retry deduplication, invalid-input rollback, identity review with no partial writes, same-name distinct people without email, revoked receipt replay, foreign-workspace person choices, failure during audit insertion, and audited person-link correction.

Browser component checks cover disabled unconfigured sign-in, expanded company SSO form, missing provider recovery, one pending SSO request on a double click, inquiry field validation, retained drafts on network error, identical command IDs on retry, explicit review decisions and clearing successfully saved drafts. Separate tests verify the tab-storage record contains neither contact details nor inquiry text.

The production preview's sign-in choices and SSO expansion were checked in the browser; no browser warning/error logs were reported. A [preview screenshot](sso-preview.jpg) records the unconfigured SSO form. Authenticated inquiry/team screens were tested as components with mocked data access; they have not been exercised against a configured live backend.

## Open gates

Phase 2 remains in progress: configured Google/SAML test accounts, real HTTP access checks, independent concurrent database sessions, live two-browser onboarding/revocation, ownership recovery, staging and worker/secret-store deployment remain outstanding. [SSO.md](SSO.md) records provider setup and the hosted-plan requirement.

Native work has begun in parallel. N01 is in progress: its capture and identity-review slice is implemented, but correction UI and live cross-browser qualification are pending. N02 tasks/notes and N03 search/export are not delivered. Lists show the 50 most recent inquiries and clearly identify that limit. Calendar and Gmail remain selected but unavailable live. No customer records, provider tokens, paid services, or deployment were created.
