// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SignInOptions } from '../src/auth/SignInOptions';
import type { SignInClient } from '../src/auth/sign-in';
import { InquiriesPanel } from '../src/inquiries/InquiriesPanel';
import { captureRequestKey } from '../src/inquiries/request-key';

beforeEach(()=>{vi.stubGlobal('crypto',webcrypto);sessionStorage.clear();});
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
function inquiryApi() {
  const query={select:vi.fn(),eq:vi.fn(),order:vi.fn(),limit:vi.fn().mockResolvedValue({data:[],error:null}),in:vi.fn().mockResolvedValue({data:[],error:null})};
  query.select.mockReturnValue(query); query.eq.mockReturnValue(query); query.order.mockReturnValue(query);
  return {from:vi.fn().mockReturnValue(query),rpc:vi.fn()} as unknown as SupabaseClient;
}
async function fillInquiry(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText('Person’s name'),'Alex Rivera');
  await user.type(screen.getByLabelText(/Email/),'alex@example.test');
  await user.type(screen.getByLabelText('What do they need?'),'Help with a project');
}
describe('sign-in form behavior',()=>{
  test('unconfigured preview exposes both options but cannot submit authentication',async()=>{
    const user=userEvent.setup(); render(<SignInOptions auth={null}/>);
    expect(screen.getByRole('button',{name:/Continue with Google/}).hasAttribute('disabled')).toBe(true);
    await user.click(screen.getByRole('button',{name:/Continue with SSO/}));
    expect(screen.getByLabelText('Company domain')).toBeTruthy();
    expect(screen.getByRole('button',{name:/Continue to company sign-in/}).hasAttribute('disabled')).toBe(true);
  });
  test('unknown provider preserves domain, shows a recovery message, and allows retry',async()=>{
    const user=userEvent.setup(); const auth={signInWithSSO:vi.fn().mockResolvedValue({data:null,error:{code:'sso_provider_not_found'}}),signInWithOAuth:vi.fn()} as unknown as SignInClient;
    render(<SignInOptions auth={auth}/>);
    await user.click(screen.getByRole('button',{name:/Continue with SSO/}));
    await user.type(screen.getByLabelText('Company domain'),'company.test');
    await user.click(screen.getByRole('button',{name:/Continue to company sign-in/}));
    await screen.findByText(/SSO is not configured/);
    expect((screen.getByLabelText('Company domain') as HTMLInputElement).value).toBe('company.test');
    expect(screen.getByRole('button',{name:/Continue to company sign-in/}).hasAttribute('disabled')).toBe(false);
  });
  test('double click launches only one pending SSO request',async()=>{
    const user=userEvent.setup();const auth={signInWithSSO:vi.fn().mockReturnValue(new Promise(()=>{})),signInWithOAuth:vi.fn()} as unknown as SignInClient;
    render(<SignInOptions auth={auth}/>);
    await user.click(screen.getByRole('button',{name:/Continue with SSO/}));
    await user.type(screen.getByLabelText('Company domain'),'company.test');
    await user.dblClick(screen.getByRole('button',{name:/Continue to company sign-in/}));
    expect(auth.signInWithSSO).toHaveBeenCalledTimes(1);
  });
});
describe('inquiry form behavior',()=>{
  test('invalid capture shows field errors without calling the server',async()=>{
    const user=userEvent.setup();const api=inquiryApi();render(<InquiriesPanel api={api} actorId="member" workspaceId="alpha" onSaved={()=>{}}/>);
    await user.click(screen.getByRole('button',{name:'Save inquiry'}));
    expect(screen.getByText('Enter the person’s name.')).toBeTruthy();expect(screen.getByText('Enter the inquiry.')).toBeTruthy();expect(api.rpc).not.toHaveBeenCalled();
  });
  test('network failure preserves the draft and retries with the same request ID',async()=>{
    const user=userEvent.setup();const api=inquiryApi();vi.mocked(api.rpc).mockResolvedValue({data:null,error:{message:'Failed to fetch'}} as never);
    render(<InquiriesPanel api={api} actorId="member" workspaceId="alpha" onSaved={()=>{}}/>);await fillInquiry(user);
    await user.click(screen.getByRole('button',{name:'Save inquiry'}));await screen.findByText(/could not reach/);
    expect((screen.getByLabelText('What do they need?') as HTMLTextAreaElement).value).toBe('Help with a project');
    await user.click(screen.getByRole('button',{name:'Save inquiry'}));await waitFor(()=>expect(api.rpc).toHaveBeenCalledTimes(2));
    expect(vi.mocked(api.rpc).mock.calls[0][1]?.request_id).toBe(vi.mocked(api.rpc).mock.calls[1][1]?.request_id);
  });
  test('requires an explicit identity choice, then clears the saved draft',async()=>{
    const user=userEvent.setup();const api=inquiryApi();const onSaved=vi.fn();
    vi.mocked(api.rpc).mockResolvedValueOnce({data:{status:'review_required',match_count:1,candidates:[{id:'person-1',name:'Alex R',email:'alex@example.test'}]},error:null} as never)
      .mockResolvedValueOnce({data:{status:'saved',inquiry_id:'inquiry-1',person_id:'person-2'},error:null} as never);
    render(<InquiriesPanel api={api} actorId="member" workspaceId="alpha" onSaved={onSaved}/>);await fillInquiry(user);
    await user.click(screen.getByRole('button',{name:'Save inquiry'}));await screen.findByText('Review the person match');
    await user.click(screen.getByRole('button',{name:'Confirm person and save'}));expect(api.rpc).toHaveBeenCalledTimes(1);
    await user.click(screen.getByLabelText('Create a separate person'));await user.click(screen.getByRole('button',{name:'Confirm person and save'}));
    await screen.findByText(/Inquiry saved/);expect(onSaved).toHaveBeenCalledTimes(1);
    expect(vi.mocked(api.rpc).mock.calls[1][1]?.identity_choice).toBe('new');
    expect((screen.getByLabelText('Person’s name') as HTMLInputElement).value).toBe('');
  });
  test('retry key survives a tab reload without storing contact contents',async()=>{
    const signature=JSON.stringify({name:'Private Test Person',email:'private@example.test',message:'Confidential test request'});
    const first=await captureRequestKey(sessionStorage,'actor:workspace',signature);
    const saved=sessionStorage.getItem('actor:workspace')!;
    expect(saved).not.toContain('Private');expect(saved).not.toContain('example.test');expect(saved).not.toContain('Confidential');
    expect(await captureRequestKey(sessionStorage,'actor:workspace',signature)).toBe(first);
    expect(await captureRequestKey(sessionStorage,'other-actor:workspace',signature)).not.toBe(first);
    expect(await captureRequestKey(sessionStorage,'actor:workspace',signature+'changed')).not.toBe(first);
  });
});
