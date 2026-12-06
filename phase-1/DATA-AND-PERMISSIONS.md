# Shared data and authorization contract

October 7, 2026. Logical schema for Phase 2. The [first migration](../product/supabase/migrations/202610080001_foundation.sql) now implements a subset of this model and read policies, plus checked workspace/membership transactions. Full native mutation and integration behavior remains pending; see [evidence](../product/VERIFICATION.md).

## Common rules

All business records carry `workspace_id`, stable ID, creation/update timestamps, and a version for concurrency checks. Relationships use workspace-aware foreign keys so a person, company, task, connection, or source object cannot be linked across workspaces. Every server operation verifies current membership; UI visibility is not authorization. Transactional writes append activity and audit records with the mutation. Service credentials bypassing database policies must use explicit workspace checks.

Authentication users may have memberships in several workspaces. Sign-in identity is separate from external tool account identity. Workspaces and connections never use business names or email domains as authorization keys.

## Records

| Record | Important fields and constraints |
| --- | --- |
| Workspace | Name, time zone, status; created with its owner membership atomically |
| Membership | Workspace, auth user, role, active/revoked status; unique workspace/user; last active owner cannot be removed |
| Company | Name, optional domain; domain alone is not proof of identity |
| Person | Name, normalized optional email/phone, optional company; email is not globally unique; ambiguous matches are reviewed |
| Inquiry | Person/company links, source object link, message, status, disposition, original time, creator |
| Task | Inquiry/person link, title, active-member assignee, due date, status, completion actor/time/note |
| Note | Subject link, author, text; edits append history |
| Appointment | Source object link, start/end, all-day, original time zone, canceled state, optional reviewed person link |
| Message context | Source object link, approved metadata/content fields, optional reviewed person link; only exists if email adapter ships |
| Activity | Event type, subject links, actor or source, occurrence and recording times; immutable business-feed entry |
| Audit entry | Action, actor/service identity, subject, safe change details, correlation ID; append-only; excludes secrets/source content unnecessary for auditing |
| Connection | Provider, adapter version, external account ID, initiating member, scopes, selected resources/import window, sharing confirmation, status, last successful sync |
| Connection secret | Connection ID, encrypted token material and expiry; server-only table, inaccessible to ordinary authenticated clients |
| External identity | Connection, provider subject ID, optional reviewed person link; unique per connection/provider subject |
| Source object | Connection, object type, source ID, version/change marker, source/import times, source link; unique connection/type/source ID |
| Delivery | Connection, delivery ID, verified receipt time, processing status, necessary payload; unique connection/delivery ID |
| Sync job | Connection, resource cursor, status, lease expiry, attempts, next run time, sanitized failure; checkpoint only after durable processing |

## Initial permission matrix

Customer accounts connected into a workspace are shared workspace resources. The administrator confirms this before ingestion. Importing personal inboxes without this disclosure is not a supported flow.

| Action | Owner | Admin | Member | Unauthenticated / revoked / other workspace |
| --- | --- | --- | --- | --- |
| View/search business records and feed | Yes | Yes | Yes | Denied |
| Capture inquiry; edit native context; add notes; manage tasks | Yes | Yes | Yes | Denied |
| Assign task to an active workspace member | Yes | Yes | Yes | Denied |
| See connection summary and sync health | Yes | Yes | Yes; sanitized | Denied |
| Authorize, configure, reconnect, disconnect external tools | Yes | Yes | No | Denied |
| Export business records | Yes | Yes | No | Denied |
| Review detailed audit history | Yes | Yes | No | Denied |
| Invite/revoke members; manage Member/Admin roles | Yes | Yes, excluding Owner accounts | No | Denied |
| Transfer ownership or delete workspace | Yes; explicit confirmation | No | No | Denied |
| Delete imported source data | Yes; explicit confirmation | Yes; explicit confirmation | No | Denied |
| Read plaintext secrets through browser/API/export | No | No | No | Denied |

An administrator cannot promote themselves to Owner or remove an Owner. Membership revocation immediately blocks new requests and suspends that member's connections; open tasks remain visible as needing reassignment. The same permission checks apply to OAuth callbacks, exports, queued jobs, and direct record lookups.

## Required foundation evidence

Create Alpha and Beta test workspaces with two users and one revoked membership. Verify server and database denial for guessed identifiers, forged workspace input, cross-workspace relationships, search, exports, secret access, role escalation, stale sessions, and callback replay. Verify last-owner protection and connecting-member removal. No real customer data until these checks and recovery arrangements pass.
