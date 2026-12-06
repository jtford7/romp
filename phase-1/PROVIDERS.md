# Provider inventory and connector contracts

October 7, 2026. Google Calendar and Gmail are selected for the first connector batch. See [exact import specification](GOOGLE-IMPORT-SPEC.md). Customers connect their own accounts; provider coverage is explicit. No live accounts are connected.

| Source | Provider / account plan | Needed for first release | Discovery owner | Status |
| --- | --- | --- | --- | --- |
| Website/form/intake | Generic intake contract; concrete adapter later | Manual inquiry capture initially | Engineering verifies selected adapter | Awaiting name |
| Calendar | Google Calendar | Customer-selected calendars | Engineering | Selected; implementation pending |
| Email | Gmail | Incoming context from one selected label | Engineering | Selected; implementation pending |
| Microsoft email/calendar | Future candidate | Equivalent native records through an adapter | Engineering | Deferred unless selected |
| Call/social/analytics tools | Pending | Later integration prioritization | Jacob | Inventory only |

## Discovery evidence required per first-release provider

Record official documentation links and date checked, actual account plan, API eligibility, account administrator, authentication mechanism, read scopes, sandbox/test availability, webhook signing and delivery identifiers, available events, polling alternatives, pagination, rate limits, retention/backfill window, time-zone representation, deletion/cancellation semantics, and any additional fees. Identify a source-side way to reconcile all test records. Inspect a redacted payload and map fields before implementation.

If the service has no practical API, record that limitation and evaluate manual capture or documented export import as a temporary fallback. Neither fallback satisfies the live-connector gate by itself. Do not put credentials here; use environment secrets during implementation.

## Common contract

- Connection is workspace-owned and administrator-managed. Server derives workspace from the stored connection after verifying the incoming request. Browser workspace input alone never authorizes processing.
- Persist an accepted delivery and schedule work before acknowledging success. Deduplicate deliveries using connection and stable delivery ID; deduplicate business objects using connection, object type, and source object ID. These are separate keys because one object can receive many updates.
- Store source object ID, version or change marker where available, source occurrence/update time, receipt/import times, source link, and mapping version. Store only payload fields needed for processing and recovery; set retention after actual payload review.
- Process in a transaction: object change, linked activity, audit, and job progress succeed together. Out-of-order events cannot replace newer versions; providers without ordering evidence require fetching current source state or reconciliation.
- Jobs have pending, processing, retry scheduled, succeeded, and failed states; attempts, next retry time, sanitized error, and a lease expiry. Use bounded retries and provider retry guidance. Expired processing leases can be recovered safely.
- Credentials stay server-side. Disconnect disables ingestion, revokes credentials where supported, and retains imported business history. Reconnection uses cursor/backfill to fill gaps.
- Provider owns imported request text, source identity fields, calendar event status/time, and source links. Romp owns task state, notes, native lead status, and reviewed identity links. Initial integrations read incoming data; no source write-back.
- Source identity and native person identity remain distinct. Exact email matching is a proposal with ambiguity checks, not a global unique-person guarantee.

## Intake mapping

Required source object identifier and message; occurrence time when available; optional name, email, phone, company, source URL, and supported consent fields. Missing source time must remain explicitly unknown rather than fabricated. Missing contact information enters review if the test requires a response method. A repeated import changes no native task or note. Whether to support automatic task creation is a future product decision; initial baseline is explicit staff assignment.

## Calendar mapping

Stable calendar and event identifiers; recurrence instance identifier if applicable; title, start/end, all-day flag, original time zone, status, source update marker, and only necessary attendee identifiers. Backfill range and permitted calendars must be explicit. Ambiguous attendee/person linkage requires review. Cancellations retain event history and show canceled state. Calendar events do not automatically complete tasks or prove a meeting occurred.

## Acceptance evidence

For each connector record: duplicate deliveries; multiple versions of one object; invalid or unauthenticated notification using the provider-specific verification mechanism; pagination; rate limiting; temporary failure; exhausted retries; expired credentials; disconnect/reconnect; missed-delivery reconciliation; backfill overlap; ambiguous identity; and cross-workspace rejection. For calendar add recurring instances, all-day events, daylight-saving boundaries, reschedule, and cancellation. Record expected and observed outcomes with source and Romp IDs.

## Google authorization discovery — checked October 7, 2026

[Google's server OAuth flow](https://developers.google.com/identity/protocols/oauth2/web-server) supports consent, code exchange, offline access, refresh, and revocation. Build on a maintained OAuth library. Request capabilities incrementally when the customer connects a tool; sign-in itself requires no mailbox/calendar access. Register exact callbacks separately for local, staging, and production.

[Calendar scope documentation](https://developers.google.com/workspace/calendar/api/auth) is the authority for selecting the narrowest read scopes needed for event import and calendar selection. Verify scope classification and consent-screen requirements before public release. No event-writing scope is required for incoming context.

[Gmail scope documentation](https://developers.google.com/workspace/gmail/api/auth/scopes) classifies read-only and metadata access as restricted. Restricted scopes require verification; storing or transmitting restricted data on servers can also require a security assessment. This is a material release and cost dependency, not solved by a Google sign-in button. Determine exact fields needed, applicable requirements, and assessment costs before promising public Gmail availability. Avoid requesting send/modify scopes for an incoming-only feature.

Google Cloud app configuration, authorized test accounts, consent screen, privacy/disclosure pages, and public verification must be scheduled explicitly. Customers should consent through Romp's registered application; they should not need to create their own developer application in ordinary onboarding.
