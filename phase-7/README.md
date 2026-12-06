# Phase 7 — validate customer onboarding

October 10, 2026. **Self-service gaps closed, plus isolation, no-bespoke-logic and onboarding measurement tooling. Validation with independent customers hasn't started and can't until Phase 6 passes.** No real customer accounts, outreach or Google publishing changes were made.

## Gate

Independent customer accounts onboard without bespoke business logic; isolation and maintenance checks pass.

## Delivered

- **Pending invitations** (Team page, administrators): see each unused code's email, role, inviter and expiry, and cancel any code. Cancelled codes stop working immediately and are recorded in history. Token hashes never leave the database (`list_invitations`, `cancel_invitation`).
- **Ownership transfer** (Team page, owner only): **Make owner** hands the workspace to an active member. The previous owner becomes an administrator, so exactly one owner always exists and their connections keep running. It's version-checked and recorded in history (`transfer_ownership`). This closes the owner-transfer row of the permission matrix.
- **Isolation sweep** that discovers its targets from the database catalog: across three customer workspaces with native and imported data, every `public` table with `workspace_id` and every RPC whose first argument is a workspace is checked against members of other workspaces, an outsider and anonymous callers. New tables and functions in later migrations are covered automatically. Every RPC refuses a non-member before validating any other input.
- **No-bespoke-logic guard**: shipped code (`src`, `server`, migrations) fails the test suite if it contains a fixed UUID, a real email address, or a branch on a specific workspace, workspace name or domain.
- **Onboarding report**: `npm run qualify -- onboarding [since YYYY-MM-DD] [report.csv]`. For each workspace it shows hours from creation to each milestone (teammate joined, tool connected, first import, first inquiry, first follow-up, first export), how many workspaces reached each one, and median times. It also estimates storage per workspace and roughly how many such workspaces fit within 80% of the free 500 MB database. Output uses 8-character workspace ID prefixes, counts and durations only.
- Migration `202610100009_self_service.sql` (additive). The server's release guard now requires it.

`npm run check`: **156 tests pass**, strict TypeScript and the production build pass. The Phase 5 rollback tests now target the release before the operations migration by name rather than "the previous file".

## Blockers before real customers

1. **Phase 6 must pass first.** Onboarding strangers onto an unqualified build risks exactly the access and data-loss defects Phase 6 exists to rule out.
2. **Google testing mode limits what customers can do.** Until the app is published and verified:
   - Every customer Google account must be added by hand as a test user.
   - Connector refresh tokens expire after **7 days** ([Google OAuth docs](https://developers.google.com/identity/protocols/oauth2)), so each customer has to reconnect weekly. The `connections.suspended` alert will fire each time.

   Sign-in isn't affected, because it uses identity scopes only. Options: validate onboarding with Calendar after its sensitive-scope verification, or accept weekly reconnects during a short validation window and tell participants up front.
3. **Gmail for outside customers** depends on the paid restricted-scope assessment decision in [Phase 5 OAuth readiness](../phase-5/OAUTH-READINESS.md).
4. **Invitations still need hand-delivery.** Romp shows a code and the admin shares it themselves. That's workable for validation, but every customer will notice. Free sending options (for example a provider's free tier with the sending limits checked) are a later decision; nothing has been chosen or configured.
5. **Workspace and account deletion are not self-service.** The privacy page directs these requests to a contact address. Self-service deletion needs Jacob's retention policy (including backup expiry) first.

## Validation protocol (once the blockers are cleared)

**Participants:** at least three independent small teams that had no part in building Romp, each with its own Google accounts. Jacob recruits them and decides any incentive. Engineering gives no hands-on setup help. Every question asked counts as onboarding friction and gets logged.

| Step | Participant does | Pass evidence |
| --- | --- | --- |
| 1 | Open the hosted URL, read the homepage and privacy page, sign in | Consent shows identity scopes only |
| 2 | Create a workspace, invite a teammate (code shared their own way), teammate joins | `onboarding` report: `teammate_joined` |
| 3 | Connect Calendar (and Gmail if offered), choose resources, confirm sharing | `tool_connected`, then `first_import`; `qualify source` **PASS** for their connection |
| 4 | Capture a real-shaped test inquiry, assign and complete a follow-up | `first_inquiry`, `first_follow_up`; `qualify native` exit 0 |
| 5 | Download an export; cancel a spare invitation; transfer ownership if they want | `first_export`; history shows the actions |
| 6 | Use Romp normally for the observation window | Daily `ops health` clean or explained; ledgers pass |

**Isolation and maintenance checks during the window:**

- Re-run `npm run check`, which includes the isolation sweep and no-bespoke-logic guard, before every deploy.
- Keep daily backups and the monthly restore drill.
- Run `qualify onboarding` weekly to track storage and the capacity estimate against the free database limit.
- Record engineering time spent per customer. The target is zero customer-specific code or configuration. Any per-customer change fails the gate until it's generalized.

**Exit:** every participant reaches steps 1–4 without bespoke code. No cross-workspace access is observed. Every source ledger passes. Maintenance time and storage growth are recorded for Jacob's pricing and hosting decisions.
