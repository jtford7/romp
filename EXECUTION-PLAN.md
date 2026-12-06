# Romp: production build execution plan

**October 10, Phase 7:** self-service invitation management and ownership transfer, a catalog-driven isolation sweep, a no-bespoke-logic guard and an onboarding/capacity report are implemented; validation with independent customers waits on Phase 6 and Google publishing. See [Phase 7](phase-7/README.md).

**October 10, Phase 6:** qualification ledgers (`npm run qualify`) and a full local rehearsal of the representative scenario are implemented; the live run with controlled accounts has not started. See [Phase 6 protocol](phase-6/README.md).

**October 10 implementation update:** Phase 5 operations tooling (backup/restore, monitoring, rollback guard, administrator onboarding, data-use disclosures) is implemented and verified locally. Its gate remains open for a real-database restore drill, a hosted rollback and Google's public verification; see [Phase 5 evidence](phase-5/README.md).

**October 8 implementation update:** Phases 3 and 4 are implemented and verified locally. The Phase 4 gate remains open for configured-backend and real-Google-account qualification; see [Phase 4 evidence](phase-4/README.md). Historical status text below records earlier planning checkpoints.

October 7, 2026. Phase 1 specification complete; Phase 2 underway. Updated for Jacob's provider-neutral product direction; no stack, subscription, deployment, or launch date is approved by this document. See [the Phase 1 execution packet](phase-1/README.md).

## Outcome

Build a browser application that customers can set up themselves: create a workspace, connect their existing supported tools, bring relevant activity into one place, and assign and track work around shared customer records. The product serves different businesses without custom code for each customer. Preserve the demo's visual direction and grow the wider sales, assessment, materials, content, and analytics tools around the same shared records.

The existing prototype demonstrates local workflows. It stores sample records in browser storage and has no authentication, durable shared database, live integrations, or workspace isolation. Its recorded checks establish prototype behavior, not production readiness.

## First release

The first complete customer setup workflow is:

**Sign in → create a workspace → invite teammates → choose a supported tool → authorize an account → select resources and confirm sharing → import activity → see sync health.**

The first complete native work workflow is:

**Real inquiry → linked person and company → activity feed → assigned, dated follow-up → completion and attributable history.**

Also include customer-authorized tool connections, a supported-provider catalog, search, notes, lead status, workspace administration, connection health, and data export. The selected initial provider batch is Google Calendar and Gmail; exact incoming-only boundaries are in phase-1/GOOGLE-IMPORT-SPEC.md. Task completion means the user records work they performed; it does not imply Romp sent a message.

Any customer creates an isolated workspace and connects their own supported tools through provider authorization. Sign-in identifies the Romp user; a separate connection flow grants the selected tool permissions. Provider-neutral contracts allow additional adapters without business-specific logic. Validate with controlled test accounts and separate workspaces, then self-service onboarding. Each supported tool requires an implemented adapter and verified provider access. A named business pilot is not a dependency.

Imported meetings and messages provide context; they do not automatically become inquiries or completed tasks. Inquiry capture remains available without any connected tool. Initial integrations read incoming data; source write-back and sending remain separate future capabilities.

### Customer connection experience

1. Sign in to Romp, initially through Google identity, without requesting Gmail or Calendar data permissions.
2. Open Connections and choose an available adapter. Show what it imports, the permissions needed, and who in the workspace can see the information.
3. Authorize the external account through its provider. The connected account may differ from the account used to sign into Romp.
4. Choose supported resources, such as calendars, and the import window. An administrator confirms workspace-wide sharing before import begins.
5. Show initial import progress, last successful sync, stale or failed state, and reconnect/disconnect controls. Consent denial or missing scopes must never appear as a successful connection.

Customers authorize Romp's registered application; ordinary onboarding must not require them to create a developer app or paste developer credentials. Providers may use different authorization mechanisms, which each adapter must support explicitly. The catalog lists only implemented tools as available.

Later releases: deals and assessments; materials and requests; call context and additional email providers; content drafting and publishing; analytics; AI and MCP; customer portals. Move a capability forward according to product priorities and observed usage. Keep unsupported demo screens out of production navigation until their behavior works.

## Architecture recommendation

Use one application codebase with clear modules, a relational database, and background integration jobs. This gives us shared records without introducing separate services for each tool.

Updated constraint: Jacob wants the most cost-efficient practical approach. Target $0 in new infrastructure subscriptions during development and a small initial release, within verified service limits. Keep maintenance effort in the cost calculation. This target excludes existing development-tool subscriptions, labor, and any connected-provider charges.

Recommended starting candidate, revised for cost:

- TypeScript with React/Vite for the browser interface, hosted as static assets on Cloudflare, with small server functions for integrations. Evaluate runtime limits against actual connector work. Next.js remains an alternative if its server rendering or application features justify the additional runtime complexity; it is not necessary for the initial workspace.
- Managed PostgreSQL and authentication, with Supabase as the initial candidate. Supabase supports [database access policies tied to authentication](https://supabase.com/docs/guides/database/postgres/row-level-security).
- Durable integration jobs with stored attempts, cursors, and retry schedules. Pick the worker runtime after verifying provider needs and hosting constraints; webhook receipt must not depend on completing a full import in the incoming request.
- Separate local development, staging, and production environments. Select hosting and service tiers after documenting costs and limitations; verify backup coverage for the selected plan using the [backup documentation](https://supabase.com/docs/guides/platform/backups).

This is a recommendation, not a provider commitment. Verify compatibility, recurring costs, deployment requirements, and integration access during the foundation phase. Pin supported dependency versions then.

### Integration architecture

Keep provider-specific authentication, field mapping, pagination, change detection, and error handling inside adapters. Each adapter declares its capabilities and maps supported source records into common Romp records. Google, Microsoft, and future providers can use the same workspace, people, activity, task, and connection model without embedding customer-specific conditions in the application.

Store each connection's workspace, connecting member, provider account identifier, granted scopes, selected resources, adapter version, cursor and health state. Keep encrypted token material in a server-only secret store. Separate source-object deduplication from delivery deduplication so updates to an existing record are not discarded as repeated notifications. Persist jobs and checkpoints in the database; use provider notifications or scheduled reconciliation according to the actual API.

Use a maintained authorization library. Bind authorization callbacks to the initiating session, workspace and adapter with one-time expiring state; recheck administrator access before completing the connection. Token refresh, partial consent, expired credentials, revoked access and callback replay are required implementation cases.

### Cost controls

- Open-source application libraries and local development require no software license fee. Existing development-tool usage and human time remain separate costs.
- [Cloudflare Workers](https://developers.cloudflare.com/workers/platform/pricing/) offers free static asset serving and a limited free server-function allowance; its paid Workers plan starts at $5/month, with usage charges possible. Build jobs to fit runtime limits and measure before committing.
- [Supabase Free](https://supabase.com/pricing) includes a 500 MB database, 1 GB file storage, and limited transfer. Free projects may pause after low activity; automatic backups are not included. Establish scheduled off-site database exports and a tested restore procedure. Pro starts at $25/month, with additional resources potentially costing more.
- Do not assume free Vercel hosting for the business application: [Hobby is restricted to personal, non-commercial use](https://vercel.com/docs/plans/hobby).
- Use a provider subdomain during development and qualification; a custom domain is optional spending.
- Verify authentication email delivery separately: Supabase's default sender is restricted and unsuitable for production. Choose supported OAuth or an appropriate SMTP service; invitations and recovery must be complete before customer use.
- Start with text records and links to existing files. Delay large uploads, recordings, AI calls, SMS, and outbound publishing until needed and costed.
- Implement supported provider adapters for customer-owned accounts. Verify whether their API access requires paid plans before promising zero-cost integration.
- Account for public OAuth verification and any required security assessment separately from hosting. [Gmail's scope documentation](https://developers.google.com/workspace/gmail/api/auth/scopes) classifies read-only and metadata scopes as restricted and describes assessment requirements for server-stored or transmitted restricted data. Establish exact applicability and costs before committing to public Gmail imports.
- Develop locally rather than maintaining multiple paid hosted environments. Keep staging and production data separate even when using free allowances.
- Report resource usage at milestone reviews. Before any paid upgrade, document the specific limit or reliability requirement, monthly estimate, and alternatives for Jacob's decision. Never weaken workspace permissions or recovery checks to save money.

Illustrative infrastructure budget: $0/month while within free allowances; around $30/month base if one Supabase Pro project and Cloudflare Workers Paid become necessary. These are not total operating-cost guarantees and exclude tax, domains, email, provider fees, security assessments, and overages.

Preserve the current demo as a reference. Build the production application in `Romp/product/`, with database migrations and a repeatable setup. Reuse the logo, design tokens, layouts, wording, and validated workflow behavior. Replace the global browser state and patched rendering functions with components, server validation, and database transactions. Do not import fictional demo records into production.

## Shared data and permissions

Core records: workspaces, users, memberships, companies, people, inquiries, tasks, notes, activities, appointments, external identities, source objects, deliveries, connections, connection secrets, sync jobs, and audit entries. Add message context if an email adapter ships. See the [logical schema and permission matrix](phase-1/DATA-AND-PERMISSIONS.md).

Every business record belongs to a workspace. Related records must belong to the same workspace. Start with Owner/Admin and Member roles: administrators manage membership, integrations, and exports; members work with permitted business records. Initial connected data is shared workspace-wide, disclosed before import; private-inbox or record-level access is later scope.

Enforce authorization on server operations and database policies, including search, exports, background jobs, and linked records. Never trust a workspace identifier supplied by the browser by itself. A two-workspace test must prove that users cannot access the other workspace even when they know record identifiers. Test membership revocation as well as ordinary sign-in.

Keep source identifiers, original event time, import time, and available source links. Distinguish the business activity feed from detailed audit history. Persist a business mutation and its history atomically. Use version checks to avoid silently overwriting another user's changes.

Disconnect stops new ingestion immediately and attempts provider revocation where supported. Retaining or deleting imported information is a separate explicit action; native notes and tasks remain intact. Removing the member who authorized a connection suspends that connection until an administrator reauthorizes it. Tokens never appear in browser storage, exports, or logs.

## Build sequence and completion gates

Effort ranges below are planning estimates for one focused developer with Jacob available for workflow decisions. They are not delivery promises and exclude unknown provider approval delays.

| Phase | Estimated effort | Deliverable | Gate to proceed |
| --- | --- | --- | --- |
| 1. Define the product | 2–3 working days | Provider-neutral workflow, OAuth/adapter contracts, permission matrix, backlog, cost assumptions | Representative scenario documented; first connector batch and import capabilities selected |
| 2. Establish foundations | 4–6 days | Application scaffold, migrations, Google sign-in, workspace creation, invitations, policies, secret storage, adapter interface, staging | Two isolated workspaces pass access tests; unauthorized and revoked users are denied; sign-in requests identity access only |
| 3. Complete native work | 7–10 days | Manual inquiry capture, people/company details, feed, notes, assignment, completion, search, exports | Two users on different browsers can complete the workflow and see durable, consistent history |
| 4. Connect real sources | 7–12 days initial estimate; re-estimate by selected adapter, excluding external review | Catalog, customer authorization, resource selection, sharing confirmation, selected adapters, identity review, jobs, health | Consent and scope handling, duplicate delivery, reconciliation, updates, applicable cancellation, refresh, reconnection, and backfill pass |
| 5. Prepare operations | 4–6 days engineering estimate; external verification has a separate schedule | Alerts, backup/restore, rollback, administration, onboarding, disclosures and provider verification | Restore and rollback exercised; public authorization requirements satisfied for every offered adapter |
| 6. Qualify the product | Observation window set after adapters work | Controlled multi-account workflows, reconciliation, usability checks | All intended test records reconcile; no unresolved access or data-loss issues; reconnect and recovery work |
| 7. Validate customer onboarding | After qualification | Self-service workspace creation and supported-tool connections | Independent customer accounts onboard without bespoke business logic; isolation and maintenance checks pass |

The work overlaps where practical: integration access discovery starts in phase 1, and operational checks begin during foundations. Reserve capacity for defects before adding modules. Re-estimate after the first connector and before naming a launch date.

Phase 1 status: complete. Workflow, permissions, schema, connector contracts, backlog and cost assumptions are prepared; Jacob selected Google Calendar and Gmail and exact import capabilities are specified in phase-1/GOOGLE-IMPORT-SPEC.md. Phase 2 is active. Both connectors remain unimplemented for live accounts; selection is not a launch-readiness claim.

## Connector acceptance requirements

1. Confirm real provider API access, account requirements, scopes, and supported events before promising functionality.
2. Keep credentials on the server; verify incoming webhook authenticity and restrict requested permissions.
3. Persist accepted deliveries before processing. Deduplicate using workspace, connection, and source identifiers; preserve event versions where providers supply them.
4. Handle pagination, backfill, rate limits, timeouts, bounded retries, and failed jobs that require review. Reconcile against the source to recover missed deliveries.
5. Show last successful sync, stale data, failed attempts, and a safe recovery action. A connected account is not proof that the latest data arrived.
6. Define which service owns each field. Start with incoming data; edits to native notes and tasks do not overwrite provider records.
7. Require review for ambiguous identity matches and support correcting links. Do not infer a known person from anonymous website activity.
8. Calendar updates and cancellations change the original linked appointment rather than creating unrelated duplicates. Preserve time zones and restrict imported calendar scope to customer-selected resources.
9. Separate sign-in consent from tool permissions. Test external account selection, denied and partial consent, expiring state, replay protection, and administrative access changes during authorization.
10. Test disconnect during active processing, token refresh, connecting-member removal, and imported-data deletion. Reconnection must restore missing records without duplicating existing ones.
11. Verify each provider's public application requirements, supported account types, exact scopes, and required disclosures before marking an adapter available to customers.

## Verification and product qualification

Automate the critical workflow in a browser against the real server. Add focused tests for authorization, cross-workspace links, duplicate imports, retry recovery, identity ambiguity, calendar changes, concurrent edits, and export completeness. Check keyboard use, form labels, empty/error states, and ordinary narrow-screen use.

Before real data: pass workspace isolation checks and verify recovery arrangements. Before customer availability: restore a backup, exercise deployment rollback, reconcile imported records with their sources, and resolve defects that block work or corrupt records.

During qualification, reconcile controlled source records against Romp identifiers. Measure delivery delay, duplicates, manual corrections, owner/date coverage, workflow time, and maintenance time. Every intended test record must be accounted for, and no unresolved lost records or unauthorized access may remain. Validate consent denial, partial scopes, revoked access, account selection, workspace sharing disclosure, reconnect, and source-data deletion. Confirm exact OAuth scope classifications and any provider verification/security-assessment requirements before public availability. Do not promise productivity gains without a baseline.

## How we work

Jacob owns product priorities, initial tool selection, developer-account ownership, spending decisions, and acceptance of each usable milestone. Customers authorize their own connected accounts. Engineering owns provider discovery, adapter implementation, migrations, validation, integration behavior, and operating documentation.

Work in small changes that finish an observable behavior. Each task records expected behavior, dependencies, verification, and completion evidence. Demonstrate a working milestone to Jacob at least weekly. Keep a decision log and a separate future-feature backlog. A new requirement either displaces existing scope or changes the estimate.

## First execution batch

1. Define the provider-neutral product and select the first supported connector batch.
2. Specify sign-in, customer authorization, resource selection, sharing disclosure, disconnect and recovery flows.
3. Write the logical schema, permission matrix, adapter contract, acceptance cases and cost assumptions.
4. Scaffold the application and migrations in `Romp/product/`; preserve the demo.
5. Implement Google sign-in and two-workspace isolation checks.
6. Deliver the first server-backed slice: create an inquiry, link a person, assign a task, complete it, and view shared history.

Registered OAuth apps and authorized test accounts are needed for live connector qualification. Provider verification and any required assessment gate public availability. These dependencies do not block the native workflow build. Paid hosting and external assessment costs require a cost decision before provisioning. Deadline and development capacity remain open.

Detailed work items and completion evidence are tracked in the [Phase 1 backlog](phase-1/BACKLOG.md); unresolved choices are recorded in the [decision log](phase-1/DECISIONS.md).
