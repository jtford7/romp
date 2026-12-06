// @vitest-environment jsdom
import { afterEach,expect,test,vi } from 'vitest';
import { cleanup,render,screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SetupChecklist, setupSteps, type SetupStatus } from '../src/onboarding/SetupChecklist';
afterEach(cleanup);
const fresh:SetupStatus={active_members:1,pending_invitations:0,connections:0,synced_connections:0,attention_connections:0,inquiries:0,tasks:0,exported:false};
const api=(data:unknown,error:unknown=null)=>({rpc:vi.fn().mockResolvedValue({data,error})}) as unknown as SupabaseClient;

test('a fresh workspace shows every setup step and opens the right area',async()=>{
 const onOpen=vi.fn();const client=api({...fresh,pending_invitations:1});
 render(<SetupChecklist api={client} workspaceId="w" refreshKey={1} onOpen={onOpen}/>);
 expect(await screen.findByRole('heading',{name:'Set up your workspace'})).toBeTruthy();
 expect(client.rpc).toHaveBeenCalledWith('workspace_setup',{workspace:'w'});
 expect(screen.getByText('0 of 6 done')).toBeTruthy();
 expect(screen.getByText('Invitation created. Waiting for them to join.')).toBeTruthy();
 await userEvent.click(screen.getByRole('button',{name:'Open Connect a tool'}));expect(onOpen).toHaveBeenCalledWith('connections');
 await userEvent.click(screen.getByRole('button',{name:'Open Download a workspace export'}));expect(onOpen).toHaveBeenLastCalledWith('work');
 expect(screen.getByRole('link',{name:'How Romp handles your data'}).getAttribute('href')).toBe('/privacy.html');
});
test('a connection needing attention keeps the import step open',()=>{
 const steps=setupSteps({...fresh,active_members:2,connections:1,synced_connections:1,attention_connections:1});
 expect(steps.find(s=>s.id==='invite')?.done).toBe(true);expect(steps.find(s=>s.id==='connect')?.done).toBe(true);
 expect(steps.find(s=>s.id==='import')).toMatchObject({done:false,detail:'A connection needs attention.'});
});
test('completed setup and unavailable status render nothing',async()=>{
 const done={active_members:2,pending_invitations:0,connections:1,synced_connections:1,attention_connections:0,inquiries:1,tasks:1,exported:true};
 const complete=api(done);const {container}=render(<SetupChecklist api={complete} workspaceId="w" refreshKey={1} onOpen={()=>{}}/>);
 await vi.waitFor(()=>expect(complete.rpc).toHaveBeenCalled());expect(container.innerHTML).toBe('');cleanup();
 const denied=api(null,{message:'access_denied'});const second=render(<SetupChecklist api={denied} workspaceId="w" refreshKey={1} onOpen={()=>{}}/>);
 await vi.waitFor(()=>expect(denied.rpc).toHaveBeenCalled());expect(second.container.innerHTML).toBe('');
});
test('pending invitations list and cancel after confirmation',async()=>{
 const { PendingInvitations }=await import('../src/team/PendingInvitations');
 const items=[{id:'i1',email:'new@example.test',role:'member',expires_at:'2026-10-17T00:00:00Z',created_by:'Jacob'}];
 const rpc=vi.fn(async(name:string)=>name==='list_invitations'?{data:rpc.mock.calls.some(c=>c[0]==='cancel_invitation')?[]:items,error:null}:{data:null,error:null});
 const onChanged=vi.fn();const confirm=vi.spyOn(window,'confirm');
 render(<PendingInvitations api={{rpc} as unknown as SupabaseClient} workspaceId="w" refreshKey="" onChanged={onChanged}/>);
 expect(await screen.findByText('new@example.test')).toBeTruthy();expect(screen.getByText(/Member · invited by Jacob/)).toBeTruthy();
 confirm.mockReturnValueOnce(false);await userEvent.click(screen.getByRole('button',{name:'Cancel invitation for new@example.test'}));
 expect(rpc).not.toHaveBeenCalledWith('cancel_invitation',expect.anything());
 confirm.mockReturnValueOnce(true);await userEvent.click(screen.getByRole('button',{name:'Cancel invitation for new@example.test'}));
 expect(rpc).toHaveBeenCalledWith('cancel_invitation',{workspace:'w',invitation:'i1'});
 expect(await screen.findByText('No unused invitation codes.')).toBeTruthy();expect(onChanged).toHaveBeenCalled();
 confirm.mockRestore();
});
