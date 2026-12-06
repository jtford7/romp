# Romp provider-neutral product specification

Draft, October 7, 2026. Source: [execution plan](../EXECUTION-PLAN.md), [product direction](../PRODUCT-DIRECTION.md), and the existing prototype. Jacob clarified that no business will pilot the product. Customer workspaces connect their own supported tools.

## Problem

Romp is intended to let a business capture an inquiry, retrieve the customer's context, assign follow-up, and see what happened. The prototype demonstrates this workflow in one browser; it cannot yet support shared daily work. Product validation will test whether shared records prevent missed follow-ups and reduce the effort of reconstructing context; these benefits have not yet been measured.

## Goals

1. Account for every inquiry in the selected test source during end-to-end qualification, with source and Romp identifiers reconciled daily.
2. Give every inquiry requiring follow-up an active staff owner and due date, or an explicit disposition explaining why no follow-up is needed.
3. Let two authorized users see the same saved context and attributable history across separate browsers.
4. Finish the release qualification with no unresolved lost records or unauthorized access.
5. Measure workflow time and founder maintenance time against the measured baseline; set improvement targets after measuring that baseline.

## Product model

Any customer creates a Romp workspace, invites members, and connects supported tools through the provider's authorization flow. No named business, industry, or customer tool account is built into application logic. Each connection identifies the workspace, connecting member, provider account, granted capabilities, selected resources, and sync state.

Provider-neutral means a shared connector interface and common records across supported providers. It does not mean every tool is automatically compatible; each provider needs an implemented adapter and verified access.

Default workspace visibility is shared with active members. Only administrators can enable an account's data for the shared workspace. The connection screen explains who can see imported information before authorization. Private member inboxes and per-record permissions are outside the initial release.

Google sign-in is the initial authentication direction. Google Calendar and Gmail are selected as the first data connectors. Exact fields, scopes and selection limits are specified in [GOOGLE-IMPORT-SPEC.md](GOOGLE-IMPORT-SPEC.md); Microsoft support can follow through the same adapter contract.

## Scope

First release: sign-in, workspace membership, manual inquiry capture, a connector catalog, customer-authorized connections, and the first selected provider adapters, people/company context, notes, activity feed, tasks, lead status, search, connection health, workspace administration, and administrator export.

Later work: deal pipelines and assessments until usage evidence justifies them; email sending, call recordings, social publishing, and AI until access and cost are established; anonymous person attribution until reliable linkage exists; large file hosting and customer portals until a concrete need emerges. Unsupported demo surfaces stay outside production navigation.

## User stories

- As a staff member, I want an inquiry linked to the right person and company so I can understand the request before following up.
- As a staff member, I want to assign a dated next step so responsibility is clear.
- As a staff member, I want to record notes and completion so colleagues can see work already performed.
- As an administrator, I want to see delayed or failed imports so I can recover missed inquiries.
- As an administrator, I want to manage access and export workspace records so the business can control its data.

## End-to-end workflow

1. Receive a manual inquiry or a verified source delivery. Persist its source identifier, occurrence time, receipt time, and available source link.
2. Resolve identity within the workspace. Reuse one normalized email match only when there is no conflicting identity information. Multiple matches or conflicts require review; absent email does not justify merging by name alone.
3. Link a company when known. A person may exist without a company; company association must not be guessed from a consumer email domain.
4. Show the inquiry and its linked context in the feed and person details.
5. Assign follow-up to an active member with a due date. Proposed inquiry statuses: new, in progress, closed. Task statuses: open, completed. Inquiry closure requires a disposition and either completed follow-up or an explicit explanation.
6. Staff perform the work outside Romp, add a completion note, and mark the task complete. Completion records actor and time; it does not send a message.
7. A second authorized user sees the saved state and history. Later changes append history rather than erasing earlier events.

## Representative qualification scenario

Use generated test records in two isolated workspaces, Alpha and Beta. These names are test fixtures only.

1. Alpha's administrator signs into Romp with Google and creates a workspace. No Calendar or Gmail permission is requested during sign-in.
2. The administrator selects a supported calendar adapter, authorizes an external account, chooses a test calendar and import range, and explicitly confirms workspace-wide sharing.
3. One event appears with its source ID, original time zone, and import time. Rescheduling updates that record; cancellation preserves its history.
4. A member captures a test inquiry, links a person, assigns a dated follow-up, adds a note, and completes the task. Another member sees the same durable history.
5. Beta's members cannot see Alpha's imported or native data, even with known record identifiers. Alpha's revoked member loses access on the next request.
6. The administrator disconnects the tool. Future jobs stop; the chosen retention/deletion action is honored. Reconnection safely restores missing data without duplicates.
7. For the selected Gmail adapter, a deliberately selected test message enters the shared context feed. Email import does not automatically classify every message as an inquiry.

The test inquiry and calendar event may remain separate; linking them requires explicit selection or reliable, reviewed identity evidence. Meeting cancellation does not complete a follow-up.

## Requirements and acceptance

| ID | Priority | Expected behavior and acceptance evidence |
| --- | --- | --- |
| R01 | P0 | Unauthenticated, revoked, and other-workspace users cannot read or mutate any record, search result, or export. Verify UI, server, and database paths with two workspaces. |
| R02 | P0 | Valid manual capture saves inquiry, person linkage, activity, and audit atomically. A failed write leaves no partial history. Invalid input shows field errors and preserves entered values. |
| R03 | P0 | Identity conflicts require a visible review decision. Correcting a person link preserves the inquiry and records the actor, old link, and new link. |
| R04 | P0 | Only active members can own tasks. Save requires owner and due date; completion records actor/time and note. Another browser sees the resulting task and history. |
| R05 | P0 | Search returns only accessible workspace people, companies, inquiries, and tasks. Notes and lead-status updates persist with history. |
| R06 | P0 for selected adapters | Accepted source deliveries persist before processing; repeated deliveries produce one native source object. Reconciliation recovers an omitted delivery. Incoming notifications use the provider's documented verification mechanism. Intake-specific mapping applies when a form adapter ships. |
| R07 | P0 | Calendar backfill, update, and cancellation affect the same linked appointment. Original time zone and source ID survive import. |
| R08 | P0 | Connections show last successful sync, freshness, failure, and recovery state. Expired credentials stop imports visibly; reconnection resumes from stored progress. |
| R09 | P0 | Administrator export includes workspace business records, relationships, history, source identifiers, and a format version; excludes secrets and other workspaces. Verify counts and links against the database. |
| R10 | P0 | Concurrent edits cannot silently overwrite each other. A conflict offers reload/review; rejected changes create no misleading success history. |
| R11 | P0 | Core workflow works with keyboard navigation, labeled fields, clear empty/error states, and a narrow viewport. Evidence covers capture, assignment, and completion. |
| R12 | P1 | Saved feed filters improve repeated review if usability testing demonstrates a need. Validate that filters preserve workspace boundaries. |

Additional failure scenarios: browser reload during save; repeat submission; unknown identity; disconnected calendar; provider rate limit; member revoked while signed in; assignee deactivated with open tasks; service outage during import; company link from another workspace. Each must preserve existing records and give a recoverable, accurate state.

## Connection acceptance requirements

- Sign-in requests identity scopes only. Tool authorization is an explicit separate action that can target a different external account.
- A denied or partially granted authorization creates no false connected state. Missing capabilities are shown before import.
- OAuth initiation and callback verify the current member's administrative rights. One-time state binds the initiating session, workspace, connector, expiry, and intended resource flow; callback replay or workspace switching is rejected.
- Tokens and client secrets stay on the server, encrypted at rest and excluded from logs, exports, and browser storage. Background refresh uses the retained refresh token; a response without a new refresh token must not erase the existing one.
- Resource selection and sharing confirmation precede import. Sign-in email alone does not authorize copying a mailbox into a company workspace.
- Expiry, revocation, provider denial, and workspace-member revocation have tested recovery behavior. Removing the connecting member suspends their connection until an administrator reauthorizes it.
- Disconnect immediately prevents new processing and makes a supported provider revocation attempt. Imported-data retention and deletion are separate explicit operations; deleting imported data preserves native notes/tasks and records the action without retaining deleted source content.

## Measurement and timing

Qualification uses a reconciliation ledger: source ID, Romp ID, source time, receipt time, owner/date, disposition, duplicate/correction count, and observed sync delay. Deliberately inject duplicates and missed deliveries; every intended source record must reconcile. Provisional engineering freshness target is five minutes after a detected source change in normal test conditions; verify feasibility per provider before promising it to customers. Workflow and maintenance time are measured, with no productivity claim until there is evidence.

There is no business-pilot dependency and no release date. Phase 1 defines the product and connector contracts. Phase 2 implements foundations; Phase 3 completes native work; Phase 4 implements selected adapters. Public OAuth setup and verification are release dependencies. The first connector batch is selected and Phase 1 is complete. Credentials are needed for live adapter tests, not for writing the core contracts.
