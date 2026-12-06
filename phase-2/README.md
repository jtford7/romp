# Phase 2 — workspace and connector foundations

Started October 7, 2026, after Jacob selected Google Calendar and Gmail and authorized proceeding from Phase 1 without another approval pause. Phase 1's specification gate is complete; its [import specification](../phase-1/GOOGLE-IMPORT-SPEC.md) defines the first batch.

## Current implementation

| Backlog | Status | Evidence |
| --- | --- | --- |
| F01 repeatable application setup | Complete locally | Pinned React/TypeScript app builds and runs separately from original demo |
| F02 schema and history | In progress | Six migrations rebuild workspace/native/source/appointment/message/identity tables; isolation and workspace/membership history tests pass |
| F03 sign-in and membership | In progress | Google and optional SAML SSO clients, create/invite/join/revoke/change-role/restore transactions and screens; live Auth configuration/verification pending |
| F04 authorization | In progress | Local PostgreSQL read policies and checked RPCs pass covered isolation cases; live HTTP, callbacks and concurrency still need qualification |
| F05 connector foundation | In progress | Typed adapter interface, fail-closed adapter registry, public planned-tool catalog, private job/credential/OAuth-state tables and tested AES-GCM credential envelope primitives |

October 8 verification: **93 tests pass; strict type-check and production build pass.** Phase 3 adds native work, search and export; see [Phase 3 evidence](../phase-3/README.md). Tests use generated fixtures only. The two synthetic adapters exercise a common source contract; neither performs Google API calls. The production adapter registry is deliberately empty.

The credential module uses 256-bit AES-GCM with random per-encryption IVs and authenticated workspace/connection/key-version binding. Refresh responses without a new refresh token preserve the existing one. Key rotation is tested through decrypt/reseal. This is a tested primitive, not a deployed key-management system or a connected database credential store. No real keys/tokens have been created or stored.

The second migration adds read-isolated appointments, message context and reviewed external identities, including typed cross-workspace source links. Date-only all-day events preserve exclusive end dates; sparse cancellations are valid. Message tombstones cannot retain imported headers/snippets. Private OAuth-state storage is only schema: one-time consumption, session/admin revalidation and PKCE callback handling are not implemented yet.

## Remaining foundation gate

1. Wire the authentication flow to a configured development Supabase/Google/SAML application and verify separate-browser sign-in, invitation, revocation and recovery.
2. Complete runtime credential-store integration and key provisioning, durable job leasing/checkpoints, and OAuth state lifecycle with replay/expiry tests.
3. Exercise the real Supabase HTTP/database boundaries with independent workspaces and concurrent requests.
4. Select and qualify the staging/worker runtime; no external service has been provisioned.

The Phase 2 gate remains open. Native inquiry capture and identity review are now implemented in parallel, including retry deduplication. Follow-up tasks and notes come next. See [October 8 evidence](../product/VERIFICATION-2026-10-08.md) and [SSO configuration](../product/SSO.md). Live Calendar/Gmail adapters follow in Phase 4, with Google's applicable public verification and assessment gates preserved.

Run instructions are in [product/README.md](../product/README.md). The original [first-increment evidence](../product/VERIFICATION.md) remains as history; this page records the subsequent increment.
