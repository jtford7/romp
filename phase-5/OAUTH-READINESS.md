# Google OAuth public-availability readiness (O03)

Status, October 10, 2026: **not submitted.** The in-product pieces are ready for review. The remaining items need Jacob's decisions, account ownership or external review. Both connectors stay limited to controlled testing (`ROMP_ENABLED_CONNECTORS`) until this checklist is complete.

Requirements were checked against Google's [OAuth app verification help](https://support.google.com/cloud/answer/13464321) and the [API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy) on October 10, 2026. Recheck both when submitting.

## Scopes requested

| Flow | Scopes | Google classification | Justification for the submission |
| --- | --- | --- | --- |
| Romp sign-in | `openid email profile` | Non-sensitive | Identify the Romp user. No data access. |
| Calendar connection | `calendar.calendarlist.readonly`, `calendar.events.readonly`, `openid email` | Sensitive | List calendars so the administrator can choose one, then read events in the chosen range to show meetings alongside shared records. |
| Gmail connection | `gmail.readonly`, `openid email` | **Restricted** | Read metadata and a 500-character preview of incoming messages in one chosen label to show conversation context. `gmail.metadata` was rejected earlier (see GOOGLE-IMPORT-SPEC) because it can't provide the preview snippet or the date-bounded search. |

Sensitive scopes need verification. Restricted scopes also need an **annual security assessment by a Google-empanelled assessor** when restricted data is stored on or transmitted through Romp's server, which the Gmail connector does. That's a paid third-party service, so it falls outside the free-only constraint until Jacob explicitly authorizes the spend.

## Checklist

| Requirement | Status | Owner |
| --- | --- | --- |
| Privacy policy explaining access, use, storage and sharing of Google data, with Limited Use statement | **Drafted** at `/privacy.html`; placeholders for operator, contact, subprocessors and backup retention | Jacob to fill placeholders and approve; legal review advised |
| In-app disclosure before consent | **Done**: the catalog card lists fields and scope; the sharing-confirmation step names the fields kept and excluded, links to the privacy page, and requires explicit workspace-sharing consent | Engineering |
| Data use limited to user-facing features; no ads, sale, AI training or unconsented human reading | **Done in code and stated in the policy**: no analytics, advertising or AI paths exist | Engineering; keep true |
| Homepage describing the app, on a verified domain, linking the privacy policy | **Open**: the sign-in page describes Romp but isn't a public homepage; no domain is owned | Jacob: a domain is optional spending; check whether a provider subdomain is acceptable to Google before buying one |
| Privacy policy on the same domain as the homepage | **Open**: depends on hosting/domain | Jacob + engineering |
| Authorized-domain ownership verified in Google Search Console | **Open** | Jacob (project owner) |
| OAuth consent screen: app name "Romp", logo, support email, homepage, privacy link, scopes | **Open** | Jacob owns the Google Cloud project |
| Demo video (English consent screen with exact scopes, full flow, features using each scope) | **Open**: script below | Engineering records once hosted |
| Calendar (sensitive) verification submission | **Open** | Jacob submits |
| Gmail (restricted) security assessment | **Open — paid; decision needed** | Jacob: authorize the cost, defer public Gmail, or keep Gmail to controlled test users |
| Remove `review.html` and keep provider errors out of logs in production | **Done**: review is excluded from the production build; the server never logs provider bodies | Engineering |

## Recommended path under the free-only constraint

1. Submit **Calendar first.** Sensitive-scope verification has no assessment fee. Its remaining needs are a homepage and a privacy page on a verified domain.
2. Keep **Gmail in testing mode**, limited to explicitly added test users, until Jacob decides on the assessment. The product, catalog and privacy page already treat Gmail as separately enabled.
3. Before any submission, settle the hosting/domain question, since Google requires a domain you can verify.

## Demo video script

1. Show the Romp homepage, then the privacy link.
2. Sign in to Romp with Google. Show the identity-only consent.
3. As an administrator, open Connections, choose Google Calendar, and read the disclosure.
4. On Google's consent screen, show the app name and both Calendar scopes in English. Choose an account and allow.
5. Select one calendar and a date range, read the sharing statement, and confirm.
6. Show the import progress, last sync, imported meetings beside a person, and identity review.
7. Disconnect, then use Delete imported context. Show the context removed and native notes kept.
8. For a later Gmail submission, repeat with one label and show sender, subject and preview without body or attachments.
