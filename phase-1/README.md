# Phase 1 — define the provider-neutral product

Started October 7, 2026. Status: **complete; Phase 2 underway**.

Jacob clarified that no business will pilot Romp. Customers create their own workspaces and connect supported tools through provider authorization. This packet supersedes the business-specific Phase 1 assumptions in the earlier plan.

## Deliverables

| Deliverable | Location | Status |
| --- | --- | --- |
| Product workflow and acceptance criteria | [PRODUCT-SPEC.md](PRODUCT-SPEC.md) | Prepared |
| Provider inventory, OAuth discovery and connector contracts | [PROVIDERS.md](PROVIDERS.md) | Google Calendar + Gmail selected; exact import scope specified |
| Permission matrix and shared logical schema | [DATA-AND-PERMISSIONS.md](DATA-AND-PERMISSIONS.md) | Proposed baseline prepared |
| Ordered implementation backlog | [BACKLOG.md](BACKLOG.md) | Prepared with dependencies and evidence |
| Cost assumptions and decision log | [DECISIONS.md](DECISIONS.md) | Constraints recorded; official sources checked |

## Completion gate

- [x] General customer-workspace model replaces named-business assumptions.
- [x] Sign-in is distinguished from permission to access external tools.
- [x] Representative cross-workspace test workflow documented.
- [x] Logical schema, permissions, adapter contract and acceptance cases documented.
- [x] Backlog dependencies and verified cost caveats documented.
- [x] First connector batch selected: Google Calendar and Gmail. Exact fields, scopes and resource boundaries are in [GOOGLE-IMPORT-SPEC.md](GOOGLE-IMPORT-SPEC.md).

The first coding increment is now implemented under [product/](../product/README.md): repeatable application setup, foundational workspace records, Google sign-in client flow, memberships and access checks. Local database tests and the application build pass. Tool selection does not block native foundation work. Live OAuth tests require a registered developer app and test accounts; no business pilot is required.

This packet is the specification baseline. The new scaffold and database policies have [local implementation evidence](../product/VERIFICATION.md). No live connector, hosted backend, deployment or purchased service is in place. Phase 1's specification gate is complete. Phase 2 is active; see [the foundation status](../phase-2/README.md).
