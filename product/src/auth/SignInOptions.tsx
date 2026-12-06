import { useRef, useState } from 'react';
import { companySignInUrl, googleSignInUrl, signInError, type SignInClient } from './sign-in';

export function SignInOptions({ auth }: { auth: SignInClient | null }) {
  const [ssoOpen, setSsoOpen] = useState(false);
  const [domain, setDomain] = useState('');
  const [pending, setPending] = useState<'google' | 'sso' | null>(null);
  const [error, setError] = useState('');
  const inFlight = useRef(false);
  async function signIn(method: 'google' | 'sso') {
    if (!auth || inFlight.current) return;
    inFlight.current = true; setPending(method); setError('');
    try {
      const url = method === 'google' ? await googleSignInUrl(auth, location.origin) : await companySignInUrl(auth, domain, location.origin);
      location.assign(url);
    } catch (e) {
      setError(signInError(e)); setPending(null); inFlight.current = false;
    }
  }
  return <section className="sign-in-options" aria-label="Sign-in options">
    {!auth && <p className="callout">Sign-in will be available after the development service is connected. You can explore the options below.</p>}
    <div role="alert">{error && <p className="error">{error}</p>}</div>
    <button className="primary full" disabled={!auth || pending !== null} onClick={() => void signIn('google')}>
      {pending === 'google' ? 'Opening Google…' : 'Continue with Google'}<span aria-hidden="true">↗</span>
    </button>
    <div className="sign-in-divider"><span>or use your company account</span></div>
    <button className="secondary full" aria-expanded={ssoOpen} aria-controls="company-sso" disabled={pending !== null}
      onClick={() => { setSsoOpen(!ssoOpen); setError(''); }}>Continue with SSO <span aria-hidden="true">{ssoOpen ? '−' : '+'}</span></button>
    {ssoOpen && <form id="company-sso" className="sso-form" onSubmit={event => { event.preventDefault(); void signIn('sso'); }}>
      <label htmlFor="company-domain">Company domain</label>
      <input id="company-domain" value={domain} onChange={event => setDomain(event.target.value)} required maxLength={253}
        placeholder="company.com" autoComplete="off" autoCapitalize="none" spellCheck={false} aria-describedby="sso-help" disabled={pending !== null} />
      <p id="sso-help" className="fine">Use the domain registered by your administrator. You’ll continue to your company’s sign-in page.</p>
      <button className="primary full" disabled={!auth || pending !== null}>{pending === 'sso' ? 'Opening company sign-in…' : 'Continue to company sign-in'}<span aria-hidden="true">↗</span></button>
    </form>}
    <p className="fine">Google or company SSO identifies you to Romp. Your workspace invitation controls access. Connecting Calendar or Gmail is a separate step.</p>
  </section>;
}
