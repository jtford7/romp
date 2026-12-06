# First foundation increment — October 7, 2026

Historical evidence for the first increment follows. **Current status:** Phase 1 complete, Phase 2 underway, 75 local tests pass after the SSO, membership and inquiry increments. See [October 8 evidence](VERIFICATION-2026-10-08.md) and [Phase 2 status](../phase-2/README.md). The earlier 17-test count and D02-open status below describe the prior increment, not the current state.

## Observed evidence

Environment: local macOS, Node 24.18.0, pinned npm dependencies. Generated test identities only; no customer data or live provider accounts.

| Check | Expected | Observed |
| --- | --- | --- |
| Dependency installation | Reproducible dependency graph without secrets | Lockfile generated; installation succeeded; npm reported zero vulnerabilities |
| `npm run test` | Foundation migration loads and security cases pass | 17 tests passed in PGlite |
| `npm run build` | Strict TypeScript check and optimized application build | Passed; Vite generated `dist/` |
| Browser at `http://127.0.0.1:5173` | Honest unconfigured state and selected Romp branding | Setup screen rendered; no browser warning/error logs reported |
| Original demo | Preserve existing application | Implementation confined to `product/`; existing demo files unchanged |

Database cases: atomic workspace/owner/history creation; guessed workspace identifiers; anonymous denial; direct-write and role-escalation denial; member audit restrictions; private credential/job/delivery/invitation denial; invalid creation rollback; injected audit failure rollback; email-bound one-use invitation; expiry; unverified email; owner-role protection; revoked-member read and mutation denial; stale/null version conflicts without history; connection suspension and pending-invite invalidation; rejection of invitation-based membership restoration; cross-workspace company/person relationships; source-object deduplication and connection boundaries.

The PostgreSQL migration is executed unchanged against a small Supabase identity fixture. This is meaningful database-policy evidence, **not** verification of Supabase's live Auth or HTTP configuration. Concurrency is serialized in SQL through workspace locks but has not been tested with independent simultaneous database connections.

## Backlog status

- **F01 complete locally:** React/Vite/TypeScript scaffold, pinned dependencies, environment template, setup instructions, build, browser preview.
- **F02 in progress:** foundational tables, composite workspace relationships, and transactional workspace/membership history. Remaining business schema and validated native mutations are not complete.
- **F03 in progress:** Google OAuth client flow and create/invite/join/revoke UI/RPCs implemented. Live Google sign-in, two-browser onboarding, account recovery path and hosted configuration remain unverified. Manual invitation-code sharing is the current route; no email is sent.
- **F04 in progress:** RLS and RPC checks pass the covered local cases. Live HTTP paths, future search/export endpoints, worker/callback boundaries and all required isolation cases remain open.
- **F05 started:** private credential/delivery/job storage and connection summary tables. Adapter contracts in code, encryption service, worker/lease handling and live connectors remain open.
- **D02 open:** first connector batch has not been selected.

## Next implementation slice

Complete validated inquiry capture and identity review, followed by task assignment/completion and notes, with atomic history and optimistic concurrency. Configure the development Supabase/Google application for live authentication acceptance alongside that work. Full operational recovery, deployment and production qualification remain later gates.
