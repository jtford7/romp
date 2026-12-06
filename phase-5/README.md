# Phase 5 — prepare operations

October 10, 2026. **Local implementation delivered; the hosted gate remains open.** Backup/restore, monitoring and alerts, release compatibility checks, administrator onboarding and data-use disclosures are implemented and tested locally. The Phase 5 gate — restore and rollback exercised on the real environment, and Google's public authorization requirements met — still needs a configured database, a hosting choice and Jacob's decisions on the items in [OAuth readiness](OAUTH-READINESS.md).

Free-only constraint respected: no services, plans, domains or assessments were purchased or provisioned.

## Delivered

| Backlog | Result |
| --- | --- |
| O01 backup and restore | `npm run ops -- backup|verify|restore` (`product/server/ops/`). One repeatable-read snapshot of every `public`/`private` table, encrypted with AES-256-GCM using a backup key separate from the credential vault key. Per-table SHA-256 digests over canonical rows. Restore refuses a non-empty target, a different schema or missing sign-in identities, then reconciles every table against the manifest before committing. Uses the ordinary `pg` driver, so it needs no `pg_dump` or Docker. |
| O02 monitoring | Health checks every minute in the connector server and on demand (`npm run ops -- health`): overdue backups, overdue restore drills, failed/suspended/stale connections, worker backlog, abandoned leases and database size against the 500 MB free limit. Alert state persists in `private.alert_state`, so notifications fire on change only, including across restarts. Alerts contain counts and ages only. Loopback `GET /healthz` returns `ok`, `degraded`, `critical` or `down`. Optional `ROMP_ALERT_WEBHOOK_URL` posts `{"text": …}` to any endpoint you choose; alerts always print to the server log. |
| O02 rollback | Migrations stay additive, so the previous release keeps working. The server refuses to start if the database lacks the migrations it needs. A pre-migration backup restores onto the previous schema; a mismatched schema is refused. |
| O02 administrator onboarding | An administrator-only **Set up your workspace** checklist on the Activity page: invite a teammate, connect a tool, check the first import, capture an inquiry, assign a follow-up, download an export. Progress comes from the new `workspace_setup` RPC, so it's the same for every administrator, and the checklist hides once complete. Exports are now recorded in workspace history. |
| O03 disclosures | `/privacy.html` (draft) covers sign-in scopes, exact Calendar/Gmail fields kept and excluded, workspace sharing, the Google API Services User Data Policy / Limited Use statement, security, disconnect and deletion. It's linked from sign-in, the sidebar, the setup checklist and the connection-sharing confirmation. Placeholders remain for operator, contact, subprocessors and backup retention. |

New migration: `202610100008_operations.sql` (backup runs, alert state, `workspace_setup`, `record_workspace_export`). It's additive only.

## Verification

`npm run check`: **148 tests pass** (135 earlier + 13 new), strict TypeScript passes, production build succeeds.

New tests run the real migrations in PGlite and cover:

- A populated workspace (native workflow, revoked assignee, sealed credentials, Gmail context, Unicode text) backs up, encrypts, restores into a fresh database and reconciles every table. The restored workspace export equals the original. RLS still isolates members and outsiders. The restored credential opens with the separately held vault key. New writes still enforce triggers after restore.
- Wrong key, flipped ciphertext byte, non-archive input and edited row contents are all rejected.
- Non-empty target, older schema and missing identities are refused, and each failed restore rolls back fully.
- Database rollback: a backup taken at schema 1–7 restores onto a schema 1–7 target, and its fingerprint differs from the current schema.
- Each alert condition, severity escalation, notification on change only, resolution messages, and that no workspace names, emails or provider text appear in alerts.
- The release guard rejects a database missing migration 8. All 135 earlier tests pass with migration 8 applied, showing the previous code runs against the new schema.
- Setup status is limited to administrators, and the checklist UI behaves correctly.

The CLI was smoke-tested against a real encrypted archive: `verify` succeeds with the right key and fails cleanly with the wrong key. `backup` and `restore` against a live PostgreSQL server weren't run, because no PostgreSQL server is installed or configured here.

## Runbook

### Keys

Generate the backup key separately from the vault key: `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`. Put it in `.env.server` as `ROMP_BACKUP_KEY_BASE64` and keep a second copy in a password manager, away from the backups. Without the backup key, backups can't be read. Without the vault key, restored connections need reauthorizing, but business records are unaffected.

### Daily backup (free)

From `product/`, schedule the backup with cron or launchd on the machine running the server:

```sh
npm run ops -- backup "$HOME/RompBackups/romp-$(date +%Y%m%d-%H%M).rompbk"
```

In crontab, escape `%` as `\%`. Each run writes an encrypted archive with `0600` permissions, verifies it can be read back, and records the run in the database (the health check alerts after 26 hours without one). Copy the archives off the machine to storage you already have. They're encrypted, so a personal cloud drive is acceptable. Pick and record a retention period, then update the matching placeholder in the privacy page.

### Monthly restore drill

1. Create an **empty** database with the same migrations applied: a scratch local Supabase stack, or a second free Supabase project. Never use the live database.
2. Set `ROMP_RESTORE_DATABASE_URL` to it. If the target has no Supabase Auth users (typical for a drill), set `ROMP_RESTORE_IDENTITY_STUBS=1`.
3. `npm run ops -- restore <archive>`. It succeeds only if every table reconciles, and records the drill on both databases (the health check warns after 35 days without one).
4. Sign into the drill environment, open a workspace and compare a few records with production. Then delete the scratch database.

**Limitation:** Supabase Auth (`auth.*`) belongs to Supabase and isn't copied. The backup records which user IDs the application references. For real disaster recovery into a new project, restore Auth first: with the free Supabase CLI, `supabase db dump` covers the `auth` schema. Then restore Romp's data. Otherwise Google sign-in creates new user IDs and members won't match their workspaces.

### Releasing and rolling back

1. Take a backup immediately before applying any migration.
2. Migrations must be additive (new tables, columns, functions). Remove or rename in a later release, once no running version uses the old shape.
3. Apply migrations first, then start the new server and publish the new browser build. The server checks `REQUIRED_OBJECTS` in `server/ops/health.ts` at startup and stops if a migration is missing. Add each new dependency there.
4. **Code rollback:** redeploy the previous build. Because migrations are additive, it runs against the newer schema. For Cloudflare-hosted static assets, `wrangler rollback` returns to a previous Worker version ([docs](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/)). This hasn't been exercised because nothing is deployed. Locally, it means running the previous checkout. **Romp isn't under version control yet. Put it in git before the first real release so a previous version can be restored exactly.**
5. **Data rollback** (only when a migration damaged data): restore the pre-migration backup into a fresh database at the previous schema, verify, then point `DATABASE_URL` and the browser configuration at it. Changes made after that backup are lost, so prefer a forward-fix migration whenever possible.

### Alerts

Run the connector server continuously, or schedule `npm run ops -- health`, which prints the status and sends any changes. To get notifications on your phone at no cost, set `ROMP_ALERT_WEBHOOK_URL` to an endpoint you control, such as a self-chosen ntfy topic or a chat incoming webhook. Alert text contains only counts and ages.

| Alert | Meaning | Action |
| --- | --- | --- |
| `backup.overdue` | No successful backup in 26 h (critical at 72 h or never) | Check the schedule and run a backup |
| `restore.drill_overdue` | No restore drill in 35 days | Run the monthly drill |
| `connections.failed` / `.suspended` / `.stale` | Imports need a retry, a reconnect, or haven't synced in 2 h | Open Connections in the workspace |
| `worker.backlog` (critical) | Due import jobs waiting > 15 min | Check that `npm run server` is running |
| `worker.abandoned_leases` | Leases expired without recovery | Restart the server; check logs |
| `database.size` | Above 400 MB of the 500 MB free limit | Review retention or export before deciding on any upgrade |

## Remaining gate evidence

1. Run backup, verify and a restore drill against the real development database (requires the Phase 2/4 backend configuration).
2. Choose hosting, put the code under version control, then exercise a real code rollback.
3. Complete the decisions and external steps in [OAuth readiness](OAUTH-READINESS.md). Gmail public availability depends on the restricted-scope assessment, which may cost money and therefore needs Jacob's explicit decision.
4. Phase 6 qualification follows once live accounts are configured.
