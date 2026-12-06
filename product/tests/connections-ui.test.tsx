// @vitest-environment jsdom
import { afterEach,beforeEach,expect,test,vi } from 'vitest';
import { cleanup,render,screen,waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SupabaseClient } from '@supabase/supabase-js';
import { ConnectionsPanel } from '../src/connectors/ConnectionsPanel';
import { connectionRequest } from '../src/connectors/api';
vi.mock('../src/connectors/api',()=>({connectionRequest:vi.fn()}));
const request=vi.mocked(connectionRequest);
const connection={id:'c',provider:'gmail',status:'pending',account_label:'selected@example.test',last_successful_sync:null,last_error:null,sharing_confirmed_at:null};
function api(rows:unknown[]=[connection],contexts:unknown[]=[],identities:unknown[]=[]){const rpc=vi.fn().mockResolvedValue({data:null,error:null});return {rpc,from:vi.fn((table:string)=>{const result={data:table==='connections'?rows:table==='external_identities'?identities:contexts,error:null};const chain={select:()=>chain,eq:()=>chain,order:()=>chain,range:()=>chain,then:(done:(v:unknown)=>unknown)=>Promise.resolve(result).then(done)};return chain;})} as unknown as SupabaseClient;}
beforeEach(()=>{request.mockReset();request.mockImplementation(async action=>action==='catalog'?{enabled:['gmail']}:action==='resources'?{connector:'gmail',account:'selected@example.test',selection:null,resources:[{id:'INBOX',name:'Inbox'},{id:'label',name:'Team'}]}:{ok:true});});afterEach(cleanup);
test('member sees imported context but cannot authorize or manage connections',async()=>{
 render(<ConnectionsPanel api={api()} workspaceId="w" admin={false}/>);await screen.findByText(/selected@example.test/);expect(screen.queryByText('Authorize Gmail')).toBeNull();expect(screen.queryByText('Select resources & sharing')).toBeNull();expect(screen.getByText(/workspace administrator can authorize/)).toBeTruthy();
});
test('resource selection and explicit sharing are required before import; failure retains the selection',async()=>{
 const user=userEvent.setup();render(<ConnectionsPanel api={api()} workspaceId="w" admin/>);await user.click(await screen.findByText('Select resources & sharing'));const confirm=await screen.findByText('Confirm sharing & start import');expect(confirm.hasAttribute('disabled')).toBe(true);
 await user.click(screen.getByLabelText('Inbox'));await user.click(confirm);expect(request.mock.calls.filter(c=>c[0]==='confirm')).toHaveLength(0);
 await user.click(screen.getByLabelText(/I confirm/));request.mockImplementationOnce(async()=>{throw new Error('Sharing could not be saved.');});await user.click(confirm);await screen.findByText('Sharing could not be saved.');expect((screen.getByLabelText('Inbox') as HTMLInputElement).checked).toBe(true);
 await user.click(confirm);await waitFor(()=>expect(request).toHaveBeenCalledWith('confirm',expect.objectContaining({workspaceId:'w',connectionId:'c',shared:true,selection:expect.objectContaining({connector:'gmail',labelId:'INBOX'})})));
 await screen.findByText('Sharing confirmed. The initial import is queued.');
});
test('imported HTML-looking content is rendered only as text',async()=>{
 const user=userEvent.setup();render(<ConnectionsPanel api={api([], [{id:'m',state:'active',subject:'<img src=x onerror=alert(1)>',snippet:'<script>attack</script>'}])} workspaceId="w" admin={false}/>);await user.selectOptions(screen.getByLabelText('Show'),'message_contexts');await screen.findByText('<script>attack</script>');expect(document.querySelector('script')).toBeNull();expect(document.querySelector('img')).toBeNull();
});
test('failed Google revocation is reported while the interface confirms imports stopped',async()=>{
 const user=userEvent.setup();vi.spyOn(window,'confirm').mockReturnValue(true);request.mockImplementation(async action=>action==='catalog'?{enabled:['gmail']}:{revoked:false});render(<ConnectionsPanel api={api([{...connection,status:'connected'}])} workspaceId="w" admin/>);await user.click(await screen.findByText('Disconnect'));await screen.findByText('Import stopped. Google revocation failed; remove Romp access in your Google account.');expect(request).toHaveBeenCalledWith('disconnect',{workspaceId:'w',connectionId:'c',erase:false});vi.restoreAllMocks();
});

test('durable page progress is visible without exposing worker checkpoints',async()=>{
 const client=api();vi.mocked(client.rpc).mockResolvedValue({data:[{connection_id:'c',status:'processing',processed_pages:3,next_run_at:null}],error:null,status:200,statusText:'OK',count:null,success:true});
 render(<ConnectionsPanel api={client} workspaceId="w" admin={false}/>);await screen.findByText('Importing · 3 pages saved');
});
