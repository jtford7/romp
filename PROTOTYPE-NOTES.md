# Romp

Your company, together in one place. (Proposed copy.)

Independent Romp prototype, created October 7, 2026. Founder: Jacob. Product name and otter direction are selected. Romp is separate from Digital Blind Spots.

**Build budget:** use free options only, per Jacob's October 8 instruction. See [free-only build constraint](FREE-PLAN.md) for the setup path, limits and public Gmail release gate.

## Run

**New product foundation:** implementation has started in [product/](product/README.md). Run `npm ci` then `npm run dev` from that directory. It has a separate setup/sign-in experience, workspace and membership transactions, and 156 passing local workflow, authorization, isolation, integration, operations, qualification and form tests. Google and company SSO sign-in flows await backend/provider configuration; inquiry capture and identity review are implemented. Phase 4 connector code is implemented; real-account qualification remains open. See [Phase 4 evidence](phase-4/README.md). Phase 5 adds encrypted backup/restore (`npm run ops`), health alerts, a release compatibility guard, an administrator setup checklist and a draft privacy page; 148 local tests pass. See [Phase 5 evidence](phase-5/README.md). Phase 6 adds reconciliation ledgers (`npm run qualify`) and the live qualification protocol; see [Phase 6](phase-6/README.md). Phase 7 adds invitation management, ownership transfer, isolation/no-bespoke-logic checks and an onboarding report; see [Phase 7](phase-7/README.md).

**Original prototype:**

From this directory, run `python3 -m http.server 4173 --bind 127.0.0.1`, then open http://127.0.0.1:4173.

## Prototype scope

This browser application uses explicitly labeled sample records stored locally in the browser. Capture an inquiry, open its person, assign a dated follow-up, add notes, and complete the task. Home, Sales Desk, Tasks, Assessments, Materials, and Content Desk share records and history. Lead qualification, deal stages, questionnaire responses, resource requests, content drafts and plans, search, feed filters, JSON export, and sample reset are included. Posts, Analytics, and Impact demonstrate the broader direction with fictional data. See [PRODUCT-DIRECTION.md](PRODUCT-DIRECTION.md) for the reference-based design and implementation plan.

No live integrations, accounts, server storage, company isolation, or email sending are implemented. Do not enter confidential or real customer information. Calendar records and connection status are demonstrations. Browser storage is tied to this browser and origin; export before clearing it.

## Working assumptions

- Browser delivery is a reversible prototype choice, not a final packaging decision.
- Plain HTML, CSS, and JavaScript avoid infrastructure or subscription commitments during workflow testing. The production stack remains open. Customers will connect their own supported tools; no named business pilot is required.
- The demo workspace and staff are fictional. Sample records are never presented as live data.
- Completing a follow-up means the user marks their work complete; no external action is performed.
- Exact normalized email matches reuse a person. Duplicate matches or a conflicting name require explicit selection or creation of a separate person. Users can correct an inquiry's person link.
- Event occurrence time and import time are stored separately. Native actions create attributable history using the demo user, Jacob.

## Next gates

1. Test whether Jacob can find an inquiry, understand its context, assign work, and complete it. Record completion time and friction before setting targets.
2. Implement the provider-neutral workflow and select the first supported customer-authorized tool adapters; see [Phase 1](phase-1/README.md).
3. Build authenticated workspace boundaries and verify both UI and API isolation before storing company information.
4. Implement provider identifiers, import idempotency, pagination, retries, stale/failure reporting, credential protection, field ownership, identity review, and export.
5. Qualify the product with controlled accounts and isolated workspaces, then validate self-service customer onboarding.

First supported tools: Google Calendar and Gmail. Open decisions: OAuth app configuration and verification, staff permissions, budget/time, hosting, final visual identity, domain, pricing, and launch timing. The wider sales/content/analytics surfaces are local prototypes; production versions require usage evidence and implementation. AI/MCP, delivery tools, and customer portals remain later possibilities. Romp CRM naming is an acknowledged founder decision; do not reopen naming without a request.
