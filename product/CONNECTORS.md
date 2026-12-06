# Google connector setup

The Phase 4 implementation is intended for controlled development qualification. The native browser app still uses Supabase Auth/Data API. A separate **local Node 24 service** handles provider secrets, OAuth, PostgreSQL transactions and durable polling. This is a runnable development runtime, not a hosting purchase or Cloudflare deployment commitment.

## Configuration

1. Apply all checked-in migrations to an empty local development Supabase stack, or apply only the new migration to an existing development database with the earlier migrations already installed. Do not reset a database containing records you want to retain.
2. Configure browser Supabase variables using `.env.example` and the identity sign-in instructions in [README](README.md).
3. In the Google project you control, enable Calendar API and Gmail API. Register a **Web application** OAuth client for connector authorization. Register the exact redirect URI `http://127.0.0.1:5173/connect-callback.html` for the local origin. The connector callback is separate from Supabase's sign-in callback. Add authorized Google test users and the requested data scopes to the consent configuration.
4. Copy `server/.env.example` to `.env.server` in this directory. Fill in the existing development database connection, Supabase public configuration and Google client ID/secret. Supply a securely generated base64-encoded 32-byte key as `ROMP_VAULT_KEY_BASE64`. Retain this key securely with access limited to the server; losing it makes retained connection credentials unreadable. Do not paste any of these secrets in chat or commit them.
5. Enable the desired controlled-test adapters with `ROMP_ENABLED_CONNECTORS=google-calendar,gmail`. Leaving this empty disables new authorization. This switch is not evidence of public provider approval.
6. Run `npm run server` in one terminal and `npm run dev` in another. The connector server listens on loopback port 8787; Vite proxies `/api/connections` to it. The browser calls the same origin. Start with the exact origin in `ROMP_APP_ORIGIN` and keep it consistent with Supabase's allowed return URL.
7. Sign into Romp, open Connections, authorize an account, select resources and explicitly confirm workspace sharing. The account can differ from the Google account used to sign into Romp. Check the imported-context lists and last successful sync.

`DATABASE_URL` is server-only and needs the ability to read/check memberships and transact over the connection, source, context, identity, activity, audit and private connector tables. The example uses the local Supabase database owner. Before hosted operation, provision and qualify a restricted server database role and enforce encrypted database transport; do not reuse this example as a production credential policy. Browser authenticated roles retain read-only business-table grants and checked RPC access.

Google scopes:

- Calendar: `calendar.calendarlist.readonly`, `calendar.events.readonly` under `https://www.googleapis.com/auth/`.
- Gmail: `https://www.googleapis.com/auth/gmail.readonly`.
- Both authorization flows also use `openid email` to verify the selected external account. Native Romp sign-in remains identity-only.

The Google grants can read more than the selected resource boundary. The server enforces the narrower selection. Gmail's selected lookback is one to ninety days and advances with each new job. Calendar uses the exact selected date range (maximum 365 days); expired ranges do not silently expand. Reconnect preserves account/resource identity; create a separate connection for a different resource selection. Google revocation may affect other grants to the same application/account, so affected sibling connections may also require reconnection.

## Worker and recovery

The service checks for work every five seconds. Successful connections become eligible to poll after five minutes; actual import delay depends on volume and quotas. These are implementation defaults, not a latency guarantee. Gmail does a bounded full reconciliation at least hourly while successful; Calendar reconciles its selected range each run.

Each job leases one page for five minutes, with provider work bounded to four minutes. A crash leaves the lease to expire, then another run retries the page. A lease token fences late writers. Pages commit changes and continuation together. The final page alone advances the connection checkpoint and last successful sync. Worker mutations recheck active administrator membership and connection state inside the commit transaction.

Repeated transient failures reach a terminal state after five attempts. The administrator can use **Retry import** to request a full reconciliation. Authentication failures suspend importing and require **Reconnect**. Disconnect retains context by default; **Delete imported context** removes provider content and identity links while retaining source ID tombstones and native notes/tasks. There are no webhook endpoints; polling is the selected initial delivery strategy.

The Node process must remain running for polling. Its queue and credentials persist in PostgreSQL, not process memory. Graceful shutdown stops scheduling; unfinished leases recover after expiry. New OAuth state is one-use, expires after ten minutes and is cleaned up after a day. Library/provider/SQL error bodies are not returned to the browser or logged by the service.

## Qualification checklist

Use two isolated workspaces, two real Romp sessions, and controlled provider records. Compare all intended source identifiers with the administrator export. Exercise Google denial and partial consent, authorization from a different Google account, session mismatch/replay, member revocation mid-import, concurrent workers, paging interruptions, rate limits, stale Gmail history, label removal, cancellation, token expiry, reconnect and data deletion. Verify provider access for the actual account types.

Before hosting, choose a runtime, provide a same-origin `/api/connections` reverse proxy with an exact allowed origin and HTTPS, disable callback query-string logging, protect database credentials and key backups, restrict database privileges, establish retention/recovery and complete the applicable Google verification. Gmail read-only is a restricted scope; public use with server-held data may require Google's security assessment. Public availability, paid assessment work and deployment have not been performed.

## Official references reviewed October 8, 2026

- [Google web-server OAuth](https://developers.google.com/identity/protocols/oauth2/web-server): offline consent, authorization-code exchange and maintained client libraries.
- [Gmail synchronization](https://developers.google.com/workspace/gmail/api/guides/sync): history checkpoint expiry and full-sync recovery.
- [Calendar event listing](https://developers.google.com/workspace/calendar/api/v3/reference/events/list): bounded expanded-instance reads, pagination and cancellation behavior.
- [Gmail message retrieval](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/get): metadata format and message fields.

The original [import specification](../phase-1/GOOGLE-IMPORT-SPEC.md) remains the product boundary. [Phase 4 evidence](../phase-4/README.md) distinguishes local verification from the outstanding live acceptance gate.
