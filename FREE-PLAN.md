# Free-only build constraint

Recorded October 8, 2026 at Jacob's request: use free options for the Romp build. Do not purchase services, enable paid plans or metered billing, or incur assessment costs without a new explicit spending authorization. Prefer ongoing free tiers rather than expiring credits or trials.

## Development path

- Keep the existing Node 24 browser and connector runtime. Run the interface and connector service locally for initial live qualification; syncing stops when the computer sleeps or the service stops.
- Use a Supabase Free development project for Auth and PostgreSQL, or the documented local Supabase stack with its CLI and a free compatible container runtime. Apply the existing migrations; retain Supabase's workspace authorization model.
- Configure Google sign-in, Calendar API and Gmail API using controlled test accounts. Keep tool consent separate from sign-in. Google API quotas still apply.
- For an online interface, use Cloudflare Workers Static Assets on the Free plan and its supplied subdomain. A purchased domain is optional.
- The existing long-running connector server is not yet a Cloudflare Worker. Free hosted, unattended syncing needs a runtime adaptation and live qualification within the chosen provider's free limits; hosting the interface does not provide that capability.
- Keep optional company SSO, paid AI APIs, paid mail delivery, paid monitoring and paid backup services outside this build. Local backups and restore verification remain required work.

## Limits and release gates

Supabase Free currently includes a 500 MB database and may pause low-activity projects after seven days. Cloudflare Workers Free currently allows 100,000 dynamic requests per day and 10 ms CPU per invocation; static asset requests are free and unlimited. These limits must be rechecked before deployment.

Gmail read-only is a restricted scope. Controlled testing is separate from public authorization approval. A public application that stores or transmits restricted data may require an external security assessment; zero-cost public Gmail availability cannot be promised. If the release requires a paid assessment, defer public Gmail access or design and evaluate another workflow rather than incur a charge.

No provider accounts, deployment, credentials or paid services were configured by recording this decision.

## References checked

- https://supabase.com/docs/guides/platform/billing-on-supabase
- https://supabase.com/docs/guides/platform/free-project-pausing
- https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/
- https://developers.cloudflare.com/workers/platform/pricing/
- https://developers.google.com/workspace/gmail/api/auth/scopes
- https://developers.google.com/workspace/gmail/api/reference/quota
- https://developers.google.com/workspace/calendar/api/guides/quota
