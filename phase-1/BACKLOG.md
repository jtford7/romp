# Ordered build backlog

Updated October 7, 2026. Phase 1 specification work is complete, including D02: Google Calendar and Gmail are selected with exact import boundaries. **F01 is complete locally; F02–F05 are in progress.** N01–N03 native workflows are implemented locally; live cross-browser, HTTP and concurrency qualification remains open. Integration and operations milestones remain open. **O01–O03 are implemented locally (October 10)**; real-database drills, hosted rollback and Google verification remain. See [Phase 5 evidence](../phase-5/README.md). **V01 tooling and local rehearsal are done; the live run is pending** ([Phase 6](../phase-6/README.md)). **V02 self-service gaps and validation tooling are done; customer validation is pending** ([Phase 7](../phase-7/README.md)). See [Phase 3 evidence](../phase-3/README.md). See [implementation evidence and limitations](../product/VERIFICATION-2026-10-08.md). Engineering owns implementation/evidence; Jacob owns product priorities and spending.

| ID | Phase / priority | Observable result | Depends on | Completion evidence |
| --- | --- | --- | --- | --- |
| D01 | 1 / P0 | Provider-neutral workflow, connector contract, and permissions documented | Product direction | PRODUCT-SPEC, PROVIDERS, DATA-AND-PERMISSIONS prepared |
| D02 | 1 / P0 | First connector batch selected; exact imported fields and resource scope specified | Jacob's tool preference | Complete: Google Calendar + Gmail; GOOGLE-IMPORT-SPEC specifies fields, scopes and resource limits |
| F01 | 2 / P0 | Repeatable TypeScript app setup in `product/`; demo preserved | D01 | Fresh setup runs; separate environment template contains no secrets |
| F02 | 2 / P0 | Workspace-aware database schema and transactional history | F01 | Migrations rebuild a clean database; cross-workspace relationships fail |
| F03 | 2 / P0 | Google and optional company SSO sign-in, workspace creation, invitations, role management and revocation | F02 | Two users sign in; invite path works; revoked user denied; sign-in requests no tool scopes |
| F04 | 2 / P0 | Permissions enforced in server and database | F03 | All isolation cases in DATA-AND-PERMISSIONS pass |
| F05 | 2 / P0 | Adapter interface, connection registry, secret store and durable job tables | F02 | Two synthetic adapters map to the same native contract; tokens inaccessible to clients |
| N01 | 3 / P0 | Inquiry and identity review persist across browsers | F04 | R02/R03, reload/repeat submission and failure rollback pass |
| N02 | 3 / P0 | Assign/complete tasks, notes and shared feed | N01 | R04/R10 pass with two users and conflicting edits |
| N03 | 3 / P0 | Search, lead status and administrator export | N02 | R05/R09 pass; export links/counts reconcile |
| C01 | 4 / P0 | Connect catalog and OAuth consent/callback/resource selection | D02, F04, F05 | Denial, partial scopes, account mismatch, state expiry/replay and sharing confirmation pass |
| C02 | 4 / P0 | First selected adapter imports, updates and reconciles | C01 | Source/Romp counts reconcile, duplicates collapse, backfill and missed delivery recover |
| C03 | 4 / P0 | Connection health, retries, refresh, disconnect/reconnect | C02 | Expiry, rate limits, lease recovery, revocation and disconnect during a job pass |
| C04 | 4 / P0 | Gmail incoming context from selected label | D02, C01; exact scope/cost review | Restricted-scope requirements recorded; test imports validated; public verification gate tracked |
| O01 | 5 / P0 | Scheduled backup and tested restore in an isolated environment | F02 | Recovered records and history reconcile; restoration instructions exercised |
| O02 | 5 / P0 | Release rollback, monitoring and administrator onboarding | N03, C03 | Fault injection, rollback and fresh-workspace onboarding exercised |
| O03 | 5 / P0 | Public OAuth readiness for supported tools | C02 | Consent configuration, disclosures, exact scope verification and any required assessment completed |
| V01 | 6 / P0 | Provider-neutral qualification with separate accounts/workspaces | O01–O03 | Representative scenario passes; no lost records/access defects; sync delay measured |
| V02 | 7 / P1 | Self-service onboarding works for independent customer accounts | V01 | New customer creates workspace and connects supported tool without bespoke configuration |

## Deferred scope

Microsoft adapters unless selected, additional form/CRM providers, deal/assessment modules, social publishing, outbound email, AI, large uploads, and private-inbox/per-record permissions. Add these through explicit requirements and the same connector interface. Do not imply catalog availability until an adapter is implemented and verified.

## Evidence record per task

Record task ID, behavior delivered, changed artifacts, environment, test accounts/resources, expected versus observed outcomes, remaining limitations, date, and status. A scaffold or simulated adapter is not evidence of live integration. No deadline is promised; re-estimate after the first real adapter.
