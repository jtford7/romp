# Phase 4 — connect real sources

October 8, 2026. **Local implementation delivered; live qualification remains open.** The Google Calendar and Gmail adapters, authorization service, durable worker, connection controls and identity review are implemented. The full Phase 4 acceptance gate cannot be marked complete without configured Supabase/Google services and authorized test accounts.

## Delivered

- Separate Google tool authorization using Google's maintained OAuth library, PKCE, a one-use ten-minute state, verified Google identity and nonce, and the initiating Romp user/session/workspace binding. Administrator permissions are checked again at callback and sharing confirmation. Partial consent cannot activate a connection. The external account may differ from the Romp sign-in account.
- AES-GCM credentials remain in the private server database, bound to workspace/connection and key version. Refresh preserves an existing refresh token when Google omits a replacement. Compare-and-swap prevents a late refresh from overwriting newer credentials. Google authorization callbacks bypass Supabase's sign-in callback handling.
- Resource discovery, explicit selected calendars or one Gmail label, bounded import windows, and workspace-sharing confirmation before any job is queued. Reconnect preserves the original account and resource boundary. A different selection requires a new connection.
- Calendar pagination, expanded recurring instances, preserved all-day dates and time zones, source versions/update times, reschedules and ID-only cancellations. Descriptions, locations and attachments are excluded. Full reconciliation marks absent records only after every page succeeds.
- Gmail backfill, paginated history polling, opaque string history IDs, current-state checks for label removal/deletion, stale-history recovery, and hourly full reconciliation. The selected lookback advances with time and is frozen for each job. Metadata and 500-character preview only; no bodies, attachments, Bcc or outbound messages. A checkpoint captured before backfill prevents losing changes made during pagination.
- Durable jobs with persisted pages, checkpoints, retry schedules, leases and fencing tokens. Import writes, source history and checkpoint transitions commit atomically. Five consecutive failures on a page require attention; transient failures use exponential backoff and Google's Retry-After, bounded to one hour. Duplicate source objects and overlapping backfills reuse the original IDs.
- Administrator connection controls, saved-page progress, health, retry, reconnect, disconnect and separate imported-data deletion. Disconnect/member revocation invalidate queued and active jobs before a worker can commit. Provider revocation is attempted; a failure returns an explicit Google-account recovery action. Local encrypted credential bytes are destroyed on disconnect. Native notes and tasks survive imported-data deletion.
- Imported-context browsing and explicit, version-checked identity review with paginated person search. Unambiguous sender email extraction proposes identities but never automatically merges or assigns a person. Calendar organizer/attendee identities are also reviewable. Workspace foreign keys prevent cross-workspace person links.

## Run and configure

See [connector setup](../product/CONNECTORS.md). The process runs locally with Node and PostgreSQL; no paid service, hosted environment or public availability was provisioned. The public catalog describes implemented adapters, but authorization is disabled until each adapter is enabled in the server configuration for controlled testing. Public release still needs Google's applicable verification and security assessment.

The development-only review is at `http://127.0.0.1:5173/review.html?phase=4` after `npm run dev` in `product/`. It uses fictional records and real SQL migrations, resets on reload and is excluded from production output. Real provider actions are disabled in this review.

## Verification

`npm run check`: **135 tests pass**, strict TypeScript passes, and both browser entries build successfully. The suite includes the previous 93 tests, provider HTTP fixtures, actual unchanged migrations under PostgreSQL roles in PGlite, OAuth lifecycle tests using a mocked Google library, the real worker against synthetic Google HTTP responses, and UI tests.

Coverage includes selection bounds, minimal retained fields, pagination, duplicate IDs, all-day/DST behavior, recurring/canceled events, large Gmail history IDs, missing labels, stale checkpoints, rate limiting, retry exhaustion, refresh, different-account reconnect rejection, same-account reconnect/backfill deduplication, session/state replay, denial/partial consent, admin revocation, stale leases, audit rollback, RLS, imported-data deletion, identity correction, mandatory sharing and escaped text rendering.

Browser review exercised imported email display, paginated person search, a saved identity link, and the second member seeing the same link without administrator connection controls. Screenshot: [Phase 4 review](../product/phase4-preview.png). This is local browser/database evidence, not independent authenticated sessions or real provider consent.

The expanded runs exposed a pre-existing history-ordering issue when two revisions had identical timestamps. The new migration orders note/task revisions by timestamp and revision number before ID, so completion and correction history remains deterministic. The existing history tests pass without relaxed assertions.

## Remaining acceptance evidence

1. Configure the development backend, Google connector OAuth client, both enabled APIs, authorized test users, exact redirect URI and server vault key. Keep provider and database credentials out of chat and browser variables.
2. Complete real consent, denial, partial-scope, account selection, resource selection, refresh and reconnect exercises with controlled accounts.
3. Reconcile known Calendar/Gmail source IDs against exported Romp IDs in two isolated workspaces. Change labels, delete messages, reschedule/cancel recurring events, force a stale checkpoint and interrupt/restart the worker.
4. Test against real PostgreSQL concurrent connections and live Supabase Auth/PostgREST. PGlite tests validate transaction logic and lease fencing sequentially; they do not prove multi-process concurrency or production provider eligibility.
5. Qualify operational quotas, polling latency, backup/restore and retention before real business data. Public authorization verification and assessment remain release gates, as specified in Phase 1.

No live account credentials were available in this chat, and no real Google imports, deployment, external verification or customer-data qualification is claimed.
