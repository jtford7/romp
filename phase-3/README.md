# Phase 3 — native shared workflow

Implemented and verified locally on October 8, 2026. **93 tests pass; strict TypeScript and production build pass.** Live qualification remains open until the backend and identity providers are configured.

| Milestone | Delivered locally | Remaining qualification |
| --- | --- | --- |
| N01 inquiry and identity review | Capture, duplicate/conflicting identity review, inquiry details, explicit person-link correction and history | Independent signed-in browsers, HTTP authorization and reload/retry against Supabase |
| N02 assigned work and shared context | Active owner and due date; completion note, actor and time; task editing/reassignment/reopening; retained task revisions; inquiry/person notes with revisions; inquiry closure rules; shared history | Simultaneous independent sessions, live member revocation while editing |
| N03 search, lead status and export | Paginated workspace search and lists; person/company context and lead status; administrator JSON export with relationships/history/source identifiers; secrets excluded | Live export/download, large-workspace performance and deployment checks |

## Try the local workflow

Start `npm run dev` in `product`, then open **http://127.0.0.1:5173/review.html**. This development-only page uses the actual migrations and workflow screens with an in-memory PostgreSQL database and explicitly fictional records. Switch between the two local test identities to inspect shared state. Reloading resets the review database. There are no real accounts, provider calls, or customer records. The production entry remains `/`; the review page and fixtures are excluded from `dist`.

## Behavior

- Open an inquiry to correct its person, update status, assign follow-up, or add a note. People and companies link to associated inquiries and tasks. Company association is explicit, never inferred from an email domain.
- Tasks require an active workspace member and due date. Completion requires a note and records who completed it and when. Reopening retains previous completion details in task history.
- Closing an inquiry requires an outcome. Without completed follow-up, or with outstanding work, it also requires an explanation. Closure does not silently complete tasks; reopen the inquiry before adding open work.
- Version checks reject stale writes. Failures retain draft values; explicit reload lets the user review current values. Retry receipts prevent repeated saves from creating duplicates. Business writes, revisions, activity, audit and receipts commit together.
- Search and selection lists paginate in batches of 25. Search treats special characters literally. The recent inquiry list remains limited to 50; older inquiries are reachable through search and person/company context.
- Administrator export contains business records, relationships, revision history, activity, audit and source identifiers with format version 1. All private tables, including credentials, OAuth state, jobs and mutation receipts, are excluded. Export is not a backup/restore system.

## Evidence

The automated suite loads all six unchanged migrations into PGlite with PostgreSQL roles and a minimal Supabase identity fixture. It covers the complete capture/assign/note/complete/close path, cross-workspace and revoked access, active ownership, required completion notes, explicit closure explanations, version conflicts, retry deduplication, note/task revision preservation, company links, literal search/pagination, administrator export count/link reconciliation, and audit-failure rollback. UI tests cover required fields, retained drafts, retry IDs, pending submissions, explicit conflict reload, selection pagination, original note subject preservation, and export visibility by role.

Browser review used the same workflow components and SQL migrations in the local review database. Completion saved with actor/time/note; switching to the second test identity showed it; inquiry closure and reopening saved with attributable history. A new follow-up saved at a 390-pixel viewport with its owner and due date. Browser date entry was verified using the native date control. Screenshot: [Phase 3 review](../product/phase3-preview.jpg).

This is not live Supabase Auth/PostgREST, Google/SAML, separate-browser persistence, or multi-connection concurrency evidence. Full keyboard/screen-reader accessibility and large-data performance qualification remain open. Calendar/Gmail OAuth adapters, workers, backups and deployment belong to later phases and are not activated here. No paid services were provisioned.
