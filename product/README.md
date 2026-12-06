# Romp product

The real application lives here. The original sample application in `../` remains unchanged. No fictional business records are imported.

**Current milestone:** Phase 7 self-service and onboarding validation tooling ([Phase 7](../phase-7/README.md)). Phase 6 qualification tooling: `npm run qualify -- source|native` and the [live qualification protocol](../phase-6/README.md). Phase 5 operations tooling is implemented locally: see [Phase 5 evidence and runbook](../phase-5/README.md) for backup/restore, alerts, rollback and onboarding. Phase 4 Google Calendar/Gmail integration code is implemented locally. [Phase 4 evidence](../phase-4/README.md) records 135 passing tests and the remaining real-account gate. See [connector setup](CONNECTORS.md) for the server, Google authorization, and worker configuration. Phase 2/3 live qualification is still open.

## Run the app

Use Node 24 LTS (tested with 24.18.0) and npm:

```sh
npm ci
npm run dev
```

Open http://127.0.0.1:5173. Without environment configuration, the app shows its setup state. It does not pretend to sign in or save records locally. A separate development-only `/review.html` page exercises the Phase 3 screens and actual migrations with explicitly fictional, in-memory records; reload resets them. It is excluded from the production build. `npm run check` executes the database tests and builds the app; `npm run preview` serves the compiled build after `npm run build`.

## Connect a development backend

The browser uses Supabase Auth and the PostgreSQL Data API. Database RPCs are the server boundary: every supported write validates membership and commits data, activity and audit together. Ordinary authenticated users have read-only table privileges and cannot bypass these transactions. Phase 4 adds a separate local connector server and durable worker; see [connector setup](CONNECTORS.md).

1. Run a local Supabase stack using its official CLI and Docker: from this directory, `supabase start`, then `supabase db reset`. The checked-in configuration and migration are used automatically. Neither Docker nor the CLI was installed during this increment. Alternatively, apply the migration to an **empty development Supabase project** you already control. Do not reset an existing database with customer records.
2. Copy `.env.example` to `.env.local`; set the project URL and public publishable key (local legacy `anon` key is also supported). **Never use a service-role key or Google client secret in a `VITE_` variable.** Restart the development server.
3. Configure Google's Web application client and enable the Google provider in Supabase. For local development, set `auth.external.google.enabled = true` and supply the two named server environment variables before starting Supabase. Set the Google authorized callback to the Supabase `/auth/v1/callback` endpoint shown by the provider configuration. Keep Google secrets outside the browser and source control.
4. Allow the exact app origin in Supabase redirect URLs. The default local origin is `http://127.0.0.1:5173`; `http://localhost:5173` is also configured. Use one origin consistently during sign-in. Register separate exact callbacks for staging/production later.
5. Sign in with two authorized Google test accounts. Create a workspace, create an invitation for the second account's confirmed email, share the code manually, and join from the other browser. Revoke membership and verify denial on the next request. This live acceptance exercise is still required.

Google sign-in requests identity scopes (`openid email profile`), not Calendar or Gmail access. Invitations are one-use, expire after seven days, are bound to a confirmed email, and are stored as hashes. Romp does not send invitation emails. An existing/revoked member cannot use a new invitation to replace their role or restore access. Member/Admin role editing and explicit restoration are implemented; restoration grants Member access and leaves external connections suspended. Pending-invitation management and ownership transfer are implemented (Phase 7); self-service workspace deletion remains pending a retention decision. Owners cannot be revoked through the provided RPC, preserving the last owner.

Company SSO is also implemented as an optional sign-in flow. See [SSO setup, identity behavior and costs](SSO.md); it requires a configured SAML provider and has not been verified live.

## What works in code

- React/TypeScript application with Google/company SSO sign-in options, workspace creation/switching, team invitations/joining/revocation, role changes/restoration, inquiries and a workspace activity feed.
- Durable workspace/membership transactions, database authorization, append-only client access to history, optimistic version checks on revocation, and suspension of connections upon membership revocation.
- Inquiry capture with identity review, transactional history and retry deduplication. The inquiry list loads shared records from the database.
- Inquiry/person/company details, person-link corrections, active-owner follow-ups, completion notes, task reopening with retained revisions, note revision history, inquiry closure rules, lead status, paginated search and administrator export.
- Initial business tables with workspace-aware foreign keys; read policies cover all exposed tables. Direct business-table writes are not granted; supported writes use validated RPCs.
- Private invitation, credential, delivery, OAuth-state, and durable-job tables. Tested server-only encryption primitives are under `server/security/`; Phase 4 adds the encrypted credential store, local job runner, callback lifecycle and provider adapters. Server key configuration, deployment and real-account qualification remain pending. Never insert plaintext into the encrypted-token column.
- Automatic workspace refresh on focus and every 30 seconds. Database policies reject revoked access immediately on the next request; the refresh is only for the interface.

## Verification and limits

`tests/foundation.test.ts` runs all migrations unchanged in PGlite, a local PostgreSQL engine. It supplies a minimal Supabase identity schema and exercises real PostgreSQL roles, foreign keys, functions, rollback and RLS. It does **not** run Supabase Auth, PostgREST, Docker, Google's OAuth flow, or multi-connection concurrency. Live backend/browser checks remain necessary before real customer data.

The initial schema now includes appointments, message contexts and reviewed external identities. Inquiry capture, person-link correction, task/note mutations, search and administrator export are implemented with checked transactions. Source processing is implemented in Phase 4; backup/restore tooling is implemented in `server/ops/` (Phase 5); a drill against the real database remains. The native-work export is a business-record export, not a replacement for backup/restore. Private credentials/jobs are inaccessible to the browser; the local runtime is configured separately, and hosted permission/key operations remain qualification work. This increment has no deployment or paid infrastructure.

See [latest verification evidence](VERIFICATION-2026-10-08.md) and [earlier evidence](VERIFICATION.md) and [build backlog](../phase-1/BACKLOG.md).

## References checked during setup

- [Vite requirements](https://vite.dev/guide/): supported Node runtime; Node 24 selected.
- [Supabase Google sign-in](https://supabase.com/docs/guides/auth/social-login/auth-google) and [OAuth API](https://supabase.com/docs/reference/javascript/auth-signinwithoauth): provider setup and redirect flow.
- [Supabase row-level security](https://supabase.com/docs/guides/database/postgres/row-level-security): database access policies.

Dependency versions are pinned in `package.json` and `package-lock.json`; no hosting service has been selected or purchased.
