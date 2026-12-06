# Company SSO alongside Google sign-in

Implemented as an optional sign-in route following Jacob's request. Updated October 8, 2026. The SAML provider is not configured and no live SSO authentication has been performed.

## User experience

The welcome screen offers Google sign-in and company SSO. The SSO form asks for the company domain, then uses Supabase's registered SAML identity provider for that domain. The server configuration determines the destination; typing a domain neither registers a provider nor grants a workspace membership. Missing-provider and failed-request responses preserve the domain and offer a retry. Both options remain unavailable for submission when the app has no backend configuration.

SSO is optional, not enforced for a workspace in this increment. No password, assertion, provider metadata or certificate is collected by the Romp form. Return navigation uses the current app origin, never a query-string redirect. Sign-in requests no Calendar/Gmail permissions.

## Identity and access

Memberships use the authenticated user UUID. Google and SAML accounts sharing an email do not inherit each other's memberships. A new SSO identity needs its own explicit invitation or creates its own workspace. No domain-based automatic joining or email-based account merge is implemented. Invites still require possession of a one-use code and a confirmed matching email.

Owners/admins can change Member/Admin roles and explicitly restore revoked memberships. Owners cannot be edited through those controls. Restoration grants Member access; a separate promotion is required for administrator access. Suspended external-tool connections stay suspended until separately authorized. Role changes and restoration check current permissions and record actor/history in the same transaction; stale versions cannot overwrite newer changes.

Account recovery happens through the selected identity provider. Losing access to a Google or SSO account does not automatically transfer Romp ownership to another account with the same email. Ownership recovery/transfer requires a separately designed verified procedure before release. This increment adds neither SCIM provisioning nor SSO-only enforcement, automatic account migration, nor guaranteed global IdP logout. Revocation of a Romp membership blocks its next data request; external IdP deactivation and existing-session lifetime must be qualified separately.

## Configure a development provider

1. Use a development Supabase project and an authorized SAML test tenant. Confirm the selected hosted plan supports project SAML before enabling it. Do not confuse customer-app SSO with SSO into the Supabase dashboard.
2. Enable project SAML support in Supabase Auth. Obtain the project's current Entity ID/metadata and assertion-consumer URL from its configuration or `supabase sso info`.
3. Have the company identity administrator create a test SAML application with those exact values. Obtain its metadata URL/file and map the confirmed email and stable subject/name attributes as required by the actual tenant.
4. Register that trusted provider and its owned domain using Supabase's server-side SSO administration/CLI. Never accept arbitrary tenant metadata or domain claims from a public browser form. No provider administration credentials belong in the frontend environment.
5. Allow the exact Romp app origin as an Auth redirect. The current local origin is `http://127.0.0.1:5173`. Use separate exact staging/production origins and provider applications when appropriate.
6. Exercise the configured SSO flow with authorized test accounts, including invitation acceptance, same-email separate identities, provider denial, expiration, sign-out, revocation and wrong-domain recovery. Repeat access tests through the real Supabase HTTP API.

The checked-in local Supabase configuration does not enable SAML automatically. No provider tenant, subscription, or hosted project was created for this implementation.

## Cost and primary references

Official documentation checked October 7–8, 2026:

- [Supabase project SAML](https://supabase.com/docs/guides/auth/enterprise-sso/auth-sso-saml): hosted project support is available on Pro and above. It supports SAML providers such as Okta, Microsoft Entra and Google Workspace; each tenant still requires configuration and live testing. Its SSO identities are distinct from existing social/password accounts.
- [SSO usage pricing](https://supabase.com/docs/guides/platform/manage-your-usage/monthly-active-users-sso): Pro includes 50 monthly active SSO users; additional SSO MAUs are listed at $0.015 each. Pro base is listed at $25/month; compute, other usage and provider charges can change the total. This is not a purchasing commitment.
- [JavaScript SSO API](https://supabase.com/docs/reference/javascript/auth-signinwithsso): the app uses domain-based discovery and the returned provider URL. The installed SDK types were checked for `skipBrowserRedirect` support.

Local implementation/testing has not added a subscription. Any hosted plan upgrade remains a separate cost decision.
