import type { SupabaseClient } from '@supabase/supabase-js';

export type SignInClient = Pick<SupabaseClient['auth'], 'signInWithOAuth' | 'signInWithSSO'>;

export function normalizeCompanyDomain(input: string): string {
  const domain = input.trim().toLowerCase();
  const labels = domain.split('.');
  if (domain.length > 253 || labels.length < 2 || !/[a-z]/.test(labels.at(-1) ?? '') ||
      labels.some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) {
    throw new Error('Enter your company domain, such as company.com.');
  }
  return domain;
}

// Never accept a return URL from user input or a query string.
function callbackOrigin(origin: string): string {
  const url = new URL(origin);
  if (url.username || url.password || url.origin !== origin ||
      (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['127.0.0.1','localhost'].includes(url.hostname)))) {
    throw new Error('Sign-in is unavailable at this address.');
  }
  return url.origin;
}
function safeProviderUrl(value: string | undefined, appOrigin: string): string {
  if (!value) throw new Error('The sign-in service did not return a destination. Try again.');
  const url = new URL(value);
  // Local development Auth is allowed only when the app itself is local.
  const localApp = new URL(appOrigin).protocol === 'http:' && ['127.0.0.1','localhost'].includes(new URL(appOrigin).hostname);
  const localAuth = url.protocol === 'http:' && ['127.0.0.1','localhost'].includes(url.hostname);
  if (url.username || url.password || (url.protocol !== 'https:' && !(localApp && localAuth))) {
    throw new Error('The sign-in destination could not be verified. Try again.');
  }
  return url.href;
}

export async function googleSignInUrl(auth: SignInClient, origin: string): Promise<string> {
  const redirectTo = callbackOrigin(origin);
  const { data, error } = await auth.signInWithOAuth({
    provider: 'google', options: { redirectTo, scopes: 'openid email profile', skipBrowserRedirect: true },
  });
  if (error) throw error;
  return safeProviderUrl(data?.url, origin);
}
export async function companySignInUrl(auth: SignInClient, input: string, origin: string): Promise<string> {
  const domain = normalizeCompanyDomain(input);
  const redirectTo = callbackOrigin(origin);
  const { data, error } = await auth.signInWithSSO({ domain, options: { redirectTo, skipBrowserRedirect: true } });
  if (error) throw error;
  return safeProviderUrl(data?.url, origin);
}

export function signInError(error: unknown): string {
  const code = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : '';
  if (['sso_provider_not_found','saml_provider_disabled','sso_disabled'].includes(code)) {
    return 'Company SSO is not configured for this domain. Ask your administrator or sign in with Google.';
  }
  if (['over_request_rate_limit','over_email_send_rate_limit'].includes(code)) return 'Too many sign-in attempts. Wait a moment and try again.';
  if (code === 'request_timeout') return 'The sign-in service took too long to respond. Please try again.';
  // Only our own validation messages are safe to show verbatim.
  if (error instanceof Error && [
    'Enter your company domain, such as company.com.',
    'Sign-in is unavailable at this address.',
    'The sign-in service did not return a destination. Try again.',
    'The sign-in destination could not be verified. Try again.',
  ].includes(error.message)) return error.message;
  return 'Sign-in could not be started. Check your connection and try again.';
}
