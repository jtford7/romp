# Romp: a connected company workspace

Updated October 7, 2026 from Jacob's reference screenshots and description.

Romp remains an independent product with an otter identity. Jacob clarified that Romp needs no named business pilot. It is a provider-neutral product where customers connect their own supported tools. Digital Blind Spots is an illustrative use case, not a required customer or fixed product vocabulary. The example application's claims and numbers are inspiration, not evidence of Romp capabilities or results.

## What the references establish

The desired experience is a quiet, desktop-oriented browser workspace: light gray sidebar, white content area, small outline icons, compact rows, restrained status colors, minimal card framing, and generous space around summaries. Home provides a greeting, a few operational counts, and one chronological feed. Sales and assessments use dense tables. Selecting a person reveals details, company context, assessments, and related history. Materials use folders and resource cards. Analytics puts activity metrics and content timing together. Impact summarizes who has interacted with the company.

Navigation follows Home, Posts, Materials, Impact, Analytics, Assessments, Sales Desk, Content Desk, and supporting Tasks and Connections. Content work includes writing and planning. The references describe a broader product direction; they do not require that every integration ship together.

## What is usable now

The local prototype supports inquiry capture and identity review, people and linked history, owned and dated follow-ups, task completion, notes, lead qualification, deal creation and stage changes, a four-question prototype assessment, material catalog entries and deduplicated person requests, and content drafts with planned dates. Native changes enter the shared activity feed. All records can be exported as JSON.

Home also demonstrates emails, call recordings, meetings, website inquiries, social posts, comments, and material requests. Posts, analytics, and geographic reach use explicitly fictional records. Call recordings have no attached audio. The globe is illustrative. Content planning does not publish or schedule anything externally. The assessment rubric is a demonstration, not a validated AI maturity instrument.

## How this would help Digital Blind Spots

An inquiry could enter through the DBS site, link to a person and company, acquire an owner and follow-up, and lead to a discovery meeting. The same record could hold an assessment, relevant resources, meeting notes, and a deal. Jacob would have a place to decide and do the next step without reconstructing context across services.

A content idea could become a draft, then an approved published post through a supported integration. Romp could show the post's timing alongside website and search metrics and later inquiries. That makes patterns easier to inspect; timing alone does not establish attribution. Tracked links and campaign identifiers could provide more evidence about specific visits and conversions, while retaining limits around incomplete or missing tracking.

Usefulness should be tested by whether fewer inquiries are lost, follow-ups are clearer, the team retrieves context faster, and Jacob spends less time maintaining the system. Those are proposed benefits, not measured outcomes.

## What a real application entails

1. **One shared data model.** Company workspaces, membership, people, companies, activities, tasks, notes, resources, assessments, deals, drafts, and connections. Every source event retains a provider identifier, original occurrence time, import time, and available source link. Native actions refer to the same records.
2. **A server and durable storage.** Authentication, permissions, isolated company records, validated writes, change history, backups, exports, and secure storage of integration credentials. The current browser-only prototype does not provide these guarantees.
3. **A connector layer.** For each actual service, establish available API access, allowed scopes, webhook or polling support, source-owned fields, identity rules, reporting delays, pagination, rate limits, idempotency, retries, and disconnect behavior. Supported provider access must be checked before promising a connection.
4. **Tools for acting.** Start with tasks, notes, and lead status. Add assessment and deal workflows where they support the core workflow. Outbound email, resource distribution, social publishing, and automations need permissions and an explicit review of the concrete external action.
5. **Operational ownership.** Monitor import failures, stale sources, backups, account revocations, and provider changes. Custom software can reduce overlapping subscriptions, but hosting, provider access, storage, and maintenance still have costs. Savings are not established until the workflow and running costs are measured.

Aggregate analytics should remain separate from person-level history unless there is reliable, permitted linkage. Avoid treating an anonymous visit as a known person. Keep raw records and reporting windows clear rather than claiming to ingest literally every event from every application.

## Delivery sequence

- **Prototype:** Validate navigation, compact feed, details, and native actions with sample records. The expanded surfaces show the eventual shape while preserving the inquiry-to-follow-up workflow.
- **Production foundation and connections:** Build accounts, isolated workspaces, server storage, and native work. Customers authorize selected tools through implemented provider adapters. Sign-in and tool access are separate flows; selected resources and workspace sharing are explicit.
- **Next integrations:** Add email or calls where they remove the largest context gap. Add analytics and social sources after confirming provider access and what questions the data should answer.
- **Product qualification and customer onboarding:** Validate with controlled accounts and independent workspaces, then self-service onboarding before extending publishing, enrichment, AI/MCP, or automation.

The initial supported connector batch is selected: Google Calendar and Gmail. Additional providers use the same adapter contract. See [the Phase 1 packet](phase-1/README.md). React/Vite/TypeScript and Supabase are selected for local foundation work. No hosted deployment, paid plan, or domain has been provisioned. Budget and founder time determine how much of the broader direction belongs in each phase.

## Selected logo and color direction

Jacob supplied the floating otter and lowercase Romp wordmark on October 7, 2026. The original transparent PNG is stored unchanged at `assets/romp-logo.png` and is used on Home and in the sidebar. It replaces the earlier provisional otter mark. The software uses water blue accents, deeper blue controls, dark brown headings, cream highlights, and pale blue navigation. Status colors retain their meaning. Theme rules live in `brand.css`.
