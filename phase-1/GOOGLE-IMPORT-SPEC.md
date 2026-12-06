# First connector batch: Google Calendar and Gmail

Selected by Jacob on October 7, 2026. This completes the Phase 1 scope decision; it does not mean either connector is live. Phase 2 foundation work proceeds without another approval pause.

## Separate permissions

Google sign-in remains identity only. Calendar and Gmail have separate administrator-initiated connection flows, may use different Google accounts, and require explicit account/resource selection and workspace-wide sharing confirmation before any import. An administrator sees the selected external account, imported fields and active-member visibility at that confirmation.

| Connector | Requested data scopes | Initial resource boundary |
| --- | --- | --- |
| Google Calendar | `https://www.googleapis.com/auth/calendar.calendarlist.readonly`, `https://www.googleapis.com/auth/calendar.events.readonly` | Only calendars explicitly selected from that account's readable calendar list; no default all-calendar selection |
| Gmail | `https://www.googleapis.com/auth/gmail.readonly` | Exactly one administrator-selected label per connection; suggest INBOX but require explicit confirmation; exclude drafts, sent-only, trash and spam messages |

These OAuth grants are broader than the selected calendars/label. Romp must enforce the narrower resource boundary on the server, including after refresh/reconnection. No send, compose, modify or calendar-write scopes. Gmail read-only is required for a preview snippet and a date-bounded search; `gmail.metadata` does not provide that complete capability. Bodies and attachments remain excluded from the first import.

## Calendar fields and behavior

Source identity: connection + calendar ID + event ID, with recurrence parent ID and original instance start retained when supplied. Import title, status, start/end (date-only or timestamp), original time-zone values, calendar default zone, provider update time/ETag, source `htmlLink`, organizer email and attendee emails only. Do not import event descriptions, locations, conferencing links, attachments or private extended properties initially. Missing data remains unknown, not fabricated.

Default range is 30 days before connection and 90 days ahead. Administrators may narrow it, with a maximum 365-day selected range. Expand recurring instances within that range. Preserve all-day dates with an exclusive end date; do not convert them into UTC midnight appointments. Reschedules update the same source object; cancellations mark it canceled and retain history. Google may return a cancellation with only an ID, so a tombstone must work without a title/start/end. Attendee matching is a review proposal, not an automatic merge.

Initial delivery strategy: durable scheduled polling and reconciliation. For the bounded recurring-instance view, use paginated bounded reads and compare IDs/current versions; absence is not a cancellation until a complete successful reconciliation. Do not incorrectly mix Calendar sync tokens with incompatible filters. Later notification support is optional and requires its own verification tests. A polling frequency is a measured engineering target, not a promised customer latency.

## Gmail fields and behavior

Import message ID, thread ID, provider `historyId`, `internalDate` (source time), selected/current label IDs, subject, From, To, Cc, Date and Message-ID headers when present, and the provider's plain-text preview snippet capped at 500 characters. Header values must be parsed as data, escaped on output and size-limited; never render message HTML. Store no raw MIME, full body, attachment bytes, Bcc, tracking pixels or arbitrary headers. No email is sent or marked read. Link to the original message only after verifying account-aware navigation; until then source URL may be null rather than inventing a guaranteed deep link.

Default initial lookback is 30 days, configurable down to one day or up to 90 days. After this backfill, import new matching messages and update/remove context when labels or deletion change eligibility. Use one selected label ID plus a bounded date query, exclude `SENT`, `DRAFT`, `TRASH`, and `SPAM` message labels, and recheck the returned message against the selected label before saving. This intentionally excludes sent messages that also carry the selected label. Scope is incoming context, not a full mailbox client. Retain Gmail history IDs as strings; do not coerce them to JavaScript numbers or treat them as contiguous sequence numbers.

Use paginated `messages.list` and restricted-field `messages.get` for the initial backfill; poll `history.list` from the durable checkpoint and fetch current state before applying changes. A stale history ID requires a bounded full reconciliation. Save the final history checkpoint only when every page/change is committed. Duplicate deliveries and overlapping backfills cannot create duplicate source objects. Messages do not automatically become inquiries or complete tasks.

## Disconnect, retention and removal

Disconnect prevents new imports and attempts provider revocation; retain already imported context by default, with an explicit administrator option to delete it. Source deletion or removal from the selected Gmail label clears the imported message metadata/snippet and leaves an ID-only tombstone. Native notes/tasks and non-content audit history survive. Calendar cancellation retains its prior scheduling context. Workspace retention windows and backup retention remain a policy decision before real ingestion; these are engineering defaults for controlled tests only. No live source payloads are stored during Phase 2.

## Qualification and release dependencies

Test pagination, repeated IDs, reschedule/cancellation, all-day and daylight-saving times, recurring instances, Gmail label removal/deletion, large history IDs, stale checkpoints, retries, revocation while processing, denied/partial scopes and cross-workspace source/person links. Independently reconcile source IDs and Romp IDs with authorized test accounts. Synthetic fixtures do not satisfy that gate.

Gmail's chosen scope is restricted. Public release requires Google's applicable verification and, for server-held restricted data, the applicable security assessment. Determine applicability, external cost and approval before committing to public release. No assessment fee, subscription, hosted account or deployment has been authorized by the connector selection. Google OAuth client setup, authorized test accounts, actual account eligibility/admin restrictions and provider quotas remain live qualification dependencies.

## Official references checked October 7, 2026

- [Calendar scopes](https://developers.google.com/workspace/calendar/api/auth) — requested event/list permissions.
- [Calendar event resource](https://developers.google.com/workspace/calendar/api/v3/reference/events) — event identity, date/time and cancellation fields.
- [Calendar synchronization](https://developers.google.com/workspace/calendar/api/guides/sync) — pagination and incremental-sync limitations.
- [Gmail scopes](https://developers.google.com/workspace/gmail/api/auth/scopes) — read-only permissions and restricted-scope obligations.
- [Gmail message resource](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages) — message metadata, snippet and IDs.
- [Gmail message listing](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/list) — label filtering, pagination and date-query scope compatibility.
- [Gmail synchronization](https://developers.google.com/workspace/gmail/api/guides/sync) — history checkpoint and full-sync recovery.

Import boundaries, retention defaults and polling choices above are Romp engineering decisions, not provider guarantees.
