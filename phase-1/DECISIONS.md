# Decisions and cost assumptions

October 7, 2026. No paid service or hosted account was provisioned.

## Product decisions

| ID | Decision | Authority / status |
| --- | --- | --- |
| P01 | Romp is independent and serves general customer workspaces | Established product direction |
| P02 | No named business pilot is required; customers connect their own tools | Jacob's clarification in this chat |
| P03 | Use Google-style account authorization for supported customer tools | Jacob's direction; Google Calendar and Gmail now selected |
| P04 | Sign-in and tool connection are separate permission flows | Engineering contract; identity access alone does not grant tool access |
| P05 | Preserve the demo and build production under `Romp/product/` | Existing build plan |
| P06 | Aim for $0 new infrastructure subscriptions during development | Jacob's cost preference; usage and provider requirements constrain this |
| P07 | Initial workspace data is shared with members; admins authorize connections | Proposed baseline specified in permission matrix |
| P08 | Initial integrations import context; native tasks/notes remain owned by Romp | Existing direction, made explicit in connector contract |
| P09 | First batch is Google Calendar and Gmail | Jacob's explicit selection, October 7, 2026 |
| P10 | Finish Phase 1 and proceed directly into Phase 2 | Jacob's explicit sequencing instruction; Phase 1 specification gate now complete |
| P11 | Calendar events and selected-label Gmail metadata/snippets use the incoming-only bounds in GOOGLE-IMPORT-SPEC | Engineering baseline; public OAuth and real-data retention qualification remain gates |

## Stack direction

Evaluate React/Vite with TypeScript, PostgreSQL/Supabase authentication, and Cloudflare static hosting/server functions during foundations. This is a reversible engineering starting point, not a subscription commitment. Pin current supported versions and verify server OAuth/library/runtime compatibility before scaffolding. Keep a single modular application and durable database jobs. Select the actual scheduling/worker mechanism after measuring adapter requirements; no in-memory-only webhook processing.

## Verified cost facts and implications

Official sources checked October 7, 2026:

- [Supabase pricing](https://supabase.com/pricing): Free has 500 MB database storage, 1 GB file storage, 5 GB egress, two active projects, inactivity pausing after one week, and no automatic backups. Pro starts at $25/month. Implication: keep development local, use distinct staging/production data, and test off-site exports/restores before real customer data.
- [Cloudflare Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/): static asset requests are free; server workloads have plan limits and Workers Paid starts at $5/month. Implication: meter sync requests/CPU and retention; upgrade only after identifying a concrete need.
- [Supabase SMTP documentation](https://supabase.com/docs/guides/auth/auth-smtp): default email delivery is restricted. Implication: Google sign-in can cover identity, but invitations and recovery still need a complete, tested path; do not assume unrestricted free email.
- [Gmail scope documentation](https://developers.google.com/workspace/gmail/api/auth/scopes): restricted scopes have verification requirements, with security assessment requirements when applicable to server-stored/transmitted data. Implication: Gmail may add release effort and external cost beyond hosting; establish applicability and a quote before committing to a public mailbox import feature.

These are a few service limits, not a complete operating budget. Existing development tools, labor, domains, email delivery, provider charges, security assessments and usage overages are separate. Rough paid hosting/database base remains around $30/month if both candidate paid services are needed, excluding extras. No estimate for a Gmail assessment has been established.

## Remaining decisions

Implementation update, October 7: selected React 19.3.0, Vite 8.3.3, TypeScript 7.0.2 and Supabase JS 2.117.3 for the reversible local foundation, on Node 24 LTS. Versions are pinned in `product/package-lock.json`. PostgreSQL RPCs provide the first server-side transactions; browser tables are read-only under RLS. Local database verification uses PGlite 0.5.8 with a minimal Supabase identity fixture. Invitations use manually shared, email-bound, one-use codes; no email provider is required for this increment. Hosting, Google app setup, live auth validation and recovery remain open. Connector selection is resolved by P09. No service was provisioned or purchased.

| Question | Owner | Blocks |
| --- | --- | --- |
| First connector batch | Resolved: Jacob selected Google Calendar and Gmail | Phase 1 complete; Phase 2 authorized |
| Gmail fields and scope | Specified in GOOGLE-IMPORT-SPEC; assessment applicability/cost remains to qualify | Public Gmail launch |
| OAuth client setup and authorized development accounts | Jacob provides account ownership; engineering configures | Live authorization tests |
| Authentication invite/recovery route | Engineering | Complete onboarding |
| Runtime, versions and backup schedule | Engineering during foundations | Deployment and real-data operation |
| Retention windows and source-data deletion behavior | Engineering proposes defaults; Jacob reviews product policy | Real source ingestion |
| Release date and development capacity | Jacob | Delivery estimate only |

## October 8 implementation update

Jacob requested optional SSO while continuing the build. Romp now includes a company-domain SAML sign-in flow alongside Google, with UUID-based workspace membership and no domain-based joining or automatic same-email identity merging. Hosted Supabase project SAML requires Pro or above; setup and cost references are recorded in [product/SSO.md](../product/SSO.md). No upgrade or provider account was provisioned. Membership role management/restoration and the native inquiry capture/review slice are implemented, with [75 passing local checks](../product/VERIFICATION-2026-10-08.md). Phase 2 live qualification remains open.
