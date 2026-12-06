import { describe, expect, test, vi } from 'vitest';
import { AuthApiError } from '@supabase/supabase-js';
import { companySignInUrl, googleSignInUrl, normalizeCompanyDomain, signInError, type SignInClient } from '../src/auth/sign-in';

function mockAuth(url: string | undefined = 'https://identity.example.test/sso') {
  return {
    signInWithSSO: vi.fn().mockResolvedValue({ data: {url}, error: null }),
    signInWithOAuth: vi.fn().mockResolvedValue({ data: {url,provider:'google'}, error: null }),
  } as unknown as SignInClient;
}
describe('optional company SSO', () => {
  test('normalizes domains and sends no user-supplied callback or tool scopes', async () => {
    const auth = mockAuth();
    expect(await companySignInUrl(auth,' EXAMPLE.COM ','https://romp.example.test')).toBe('https://identity.example.test/sso');
    expect(auth.signInWithSSO).toHaveBeenCalledWith({ domain:'example.com',options:{redirectTo:'https://romp.example.test',skipBrowserRedirect:true} });
    expect(auth.signInWithOAuth).not.toHaveBeenCalled();
  });
  test.each(['','https://example.com','person@example.com','example.com/path','evil.com?redirect=x','127.0.0.1','a..com','-a.com','a-.com','*.example.com'])('rejects invalid company input %s before requesting sign-in', async domain => {
    const auth=mockAuth();
    await expect(companySignInUrl(auth,domain,'https://romp.example.test')).rejects.toThrow('company domain');
    expect(auth.signInWithSSO).not.toHaveBeenCalled();
  });
  test('accepts subdomains and hyphenated company names', () => {
    expect(normalizeCompanyDomain('login.example-company.co.uk')).toBe('login.example-company.co.uk');
  });
  test('Google sign-in remains identity-only and independent of company SSO', async () => {
    const auth=mockAuth();
    await googleSignInUrl(auth,'http://127.0.0.1:5173');
    expect(auth.signInWithOAuth).toHaveBeenCalledWith({provider:'google',options:{redirectTo:'http://127.0.0.1:5173',scopes:'openid email profile',skipBrowserRedirect:true}});
    expect(auth.signInWithSSO).not.toHaveBeenCalled();
  });
  test.each(['javascript:alert(1)','http://untrusted.example.test/auth','https://user:password@identity.example.test/auth'])('rejects unsafe auth destination %s', async url => {
    await expect(companySignInUrl(mockAuth(url),'example.com','https://romp.example.test')).rejects.toThrow('destination');
  });
  test('requires a returned destination and never navigates to undefined', async () => {
    const auth=mockAuth(); vi.mocked(auth.signInWithSSO).mockResolvedValue({data:{url:''},error:null});
    await expect(companySignInUrl(auth,'example.com','https://romp.example.test')).rejects.toThrow('destination');
  });
  test('unknown provider error is recoverable and hides raw provider details', async () => {
    const auth=mockAuth(); const providerError=new AuthApiError('private provider detail',400,'sso_provider_not_found');
    vi.mocked(auth.signInWithSSO).mockResolvedValue({data:null,error:providerError});
    await expect(companySignInUrl(auth,'example.com','https://romp.example.test')).rejects.toBe(providerError);
    try { await companySignInUrl(auth,'example.com','https://romp.example.test'); } catch (e) {
      expect(signInError(e)).toContain('not configured');
      expect(signInError(e)).not.toContain('private');
    }
    expect(signInError(new Error('raw token or assertion detail'))).not.toContain('assertion');
    expect(signInError({code:'saml_provider_disabled'})).toContain('not configured');
  });
  test('rejects arbitrary callback paths and nonlocal insecure app origins', async () => {
    const auth=mockAuth();
    await expect(companySignInUrl(auth,'example.com','https://romp.example.test/?return=evil')).rejects.toThrow('unavailable');
    await expect(companySignInUrl(auth,'example.com','http://romp.example.test')).rejects.toThrow('unavailable');
    expect(auth.signInWithSSO).not.toHaveBeenCalled();
  });
});
