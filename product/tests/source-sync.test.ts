import { readFileSync,readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { beforeAll,beforeEach,afterAll,describe,test,expect,vi } from 'vitest';
import { OAuth2Client } from 'google-auth-library';
import { claimJob,commitPage,enqueue,removeImported,type Transaction,type DB } from '../server/connectors/store';
import { ConnectionsService } from '../server/connectors/service';
import { importVaultKey,sealTokens,openTokens } from '../server/security/token-vault';
import type { SourceChange } from '../server/connectors/contract';
import { runOne,schedule } from '../server/connectors/worker';
import { createHash } from 'node:crypto';
const owner='00000000-0000-4000-8000-000000000001',outsider='00000000-0000-4000-8000-000000000002',member='00000000-0000-4000-8000-000000000003';
const actor={userId:owner,sessionId:'00000000-0000-4000-8000-000000000099'};
let db:PGlite,workspace:string,connection:string,tx:Transaction,service:ConnectionsService;
const selection={connector:'gmail' as const,labelId:'INBOX',from:'2026-09-08T00:00:00Z',until:'2026-10-08T00:00:00Z'};
const change:SourceChange={operation:'upsert',objectType:'message',source:{resourceId:'google-sub',objectId:'m1',version:'12345678901234567890',occurredAt:'2026-10-07T12:00:00Z',sourceUrl:null},context:{threadId:'thread',labelIds:['INBOX'],subject:'Hello',from:'Person <person@example.test>',to:[],cc:[],dateHeader:null,messageIdHeader:null,snippet:'Private snippet'}};
async function queryAs(user:string,sql:string,params:unknown[]=[]){await db.query<Record<string,unknown>>("select set_config('request.jwt.claim.sub',$1,false)",[user]);await db.exec('set role authenticated');try{return await db.query<Record<string,unknown>>(sql,params);}finally{await db.exec('reset role');}}
beforeAll(async()=>{
 db=new PGlite();await db.exec(`create role anon;create role authenticated;create schema auth;create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,raw_user_meta_data jsonb default '{}');create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;grant usage on schema public,auth to anon,authenticated;grant execute on function auth.uid() to anon,authenticated;`);
 const dir=new URL('../supabase/migrations/',import.meta.url);for(const file of readdirSync(dir).filter(f=>f.endsWith('.sql')).sort())await db.exec(readFileSync(new URL(file,dir),'utf8'));
 tx=work=>db.transaction(transaction=>work(transaction as DB));
 service=new ConnectionsService(tx,{clientId:'client',clientSecret:'secret',redirectUri:'http://127.0.0.1:5173/connect-callback.html',keyVersion:'v1',keys:new Map([['v1',await importVaultKey(crypto.getRandomValues(new Uint8Array(32)))]]),enabled:['gmail','google-calendar']});
},30000);
beforeEach(async()=>{
 vi.restoreAllMocks();vi.unstubAllGlobals();await db.exec('truncate public.workspaces,auth.users cascade');
 for(const id of [owner,outsider,member])await db.query<Record<string,unknown>>('insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())',[id,`${id}@example.test`]);
 workspace=(await queryAs(owner,"select public.create_workspace('Test') id")).rows[0].id as string;
 await db.query<Record<string,unknown>>("insert into public.memberships(workspace_id,user_id,display_name,role) values($1,$2,'Member','member')",[workspace,member]);
 connection=(await db.query<{id:string}>("insert into public.connections(workspace_id,provider,adapter_version,connected_by,status) values($1,'gmail','1',$2,'connected') returning id",[workspace,owner])).rows[0].id;
 const sealed=await sealTokens({accessToken:'fake-access',refreshToken:'fake-refresh',expiresAt:new Date(Date.now()+3600000).toISOString()},{workspaceId:workspace,connectionId:connection},'v1',service.config.keys);
 await db.query<Record<string,unknown>>('insert into private.connection_credentials(connection_id,encrypted_tokens,key_version,external_account_id,granted_scopes,selection,sharing_confirmed_at) values($1,$2,$3,$4,$5,$6,now())',[connection,Buffer.from(sealed.sealed),'v1','google-sub',['https://www.googleapis.com/auth/gmail.readonly'],JSON.stringify(selection)]);
 await db.query<Record<string,unknown>>("select set_config('request.jwt.claim.sub','',false)");
});
afterAll(async()=>{await db.close();});
async function job(){await tx(d=>enqueue(d,connection,true));return (await claimJob(tx))!;}
describe('durable import transactions',()=>{
 test('duplicate import updates one source and one context without repeated history',async()=>{
  const j=await job();await commitPage(tx,j,[change,change],'next',null);expect((await db.query<Record<string,unknown>>('select * from public.source_objects')).rows).toHaveLength(1);expect((await db.query<Record<string,unknown>>("select * from public.activities where event_type='source_imported'")).rows).toHaveLength(1);
  const next=(await claimJob(tx))!;await commitPage(tx,next,[change],null,'999');expect((await db.query<Record<string,unknown>>('select * from public.message_contexts')).rows).toHaveLength(1);expect((await db.query<Record<string,unknown>>('select checkpoint from private.connection_credentials')).rows[0].checkpoint).toBe('999');
  await expect(commitPage(tx,j,[change],null,'wrong')).rejects.toThrow('stopped');
 });
 test('checkpoints remain unchanged during pagination and missing records are cleared only at full completion',async()=>{
  const j=await job();await commitPage(tx,j,[change],null,'100');const next=await job();await commitPage(tx,next,[],'page2',null);
  expect((await db.query<Record<string,unknown>>('select state from public.message_contexts')).rows[0].state).toBe('active');expect((await db.query<Record<string,unknown>>('select checkpoint from private.connection_credentials')).rows[0].checkpoint).toBe('100');
  await commitPage(tx,(await claimJob(tx))!,[],null,'101');const row=(await db.query<Record<string,unknown>>('select * from public.message_contexts')).rows[0];expect(row.state).toBe('removed');expect(row.snippet).toBeNull();expect(row.subject).toBeNull();expect(row.thread_id).toBeNull();
 });
 test('disconnect and membership revocation fence workers already holding provider results',async()=>{
  const j=await job();await db.query<Record<string,unknown>>("update public.connections set status='disconnected' where id=$1",[connection]);await expect(commitPage(tx,j,[change],null,'x')).rejects.toThrow('stopped');
  await db.query<Record<string,unknown>>("update public.connections set status='connected' where id=$1",[connection]);await db.query<Record<string,unknown>>("update public.memberships set status='revoked' where workspace_id=$1 and user_id=$2",[workspace,owner]);await expect(commitPage(tx,j,[change],null,'x')).rejects.toThrow('access_denied');expect((await db.query<Record<string,unknown>>('select * from public.source_objects')).rows).toHaveLength(0);
 });
 test('an expired lease cannot overwrite a newer worker',async()=>{
  const old=await job();await db.query<Record<string,unknown>>("update private.sync_jobs set lease_expires_at=now()-interval '1 second' where id=$1",[old.id]);const current=(await claimJob(tx))!;expect(current.lease_token).not.toBe(old.lease_token);await expect(commitPage(tx,old,[change],null,'bad')).rejects.toThrow('stopped');await commitPage(tx,current,[change],null,'good');
 });
 test('audit failure rolls back imported content and cursor together',async()=>{
  const j=await job();await db.exec("create function private.reject_import() returns trigger language plpgsql as $$begin raise exception 'injected';end$$;create trigger reject_import before insert on public.audit_entries for each row execute function private.reject_import();");
  try{await expect(commitPage(tx,j,[change],null,'x')).rejects.toThrow('injected');expect((await db.query<Record<string,unknown>>('select * from public.source_objects')).rows).toHaveLength(0);expect((await db.query<Record<string,unknown>>('select status from private.sync_jobs')).rows[0].status).toBe('processing');}finally{await db.exec('drop trigger reject_import on public.audit_entries;drop function private.reject_import()');}
 });
 test('calendar reschedule and ID-only cancellation update the original appointment',async()=>{
  const event:SourceChange={operation:'upsert',objectType:'event',source:{...change.source,resourceId:'calendar'},context:{title:'Meeting',start:{kind:'all-day',date:'2026-10-07'},end:{kind:'all-day',date:'2026-10-08'},calendarTimeZone:'America/New_York',status:'confirmed',recurringEventId:null,originalStart:null,organizerEmail:'organizer@example.test',attendeeEmails:[]}};
  await commitPage(tx,await job(),[event],null,null);const before=(await db.query<Record<string,unknown>>('select id from public.appointments')).rows[0].id;
  await commitPage(tx,await job(),[{...event,source:{...event.source,version:'new'},context:{...event.context,start:{kind:'all-day',date:'2026-10-09'},end:{kind:'all-day',date:'2026-10-10'}}}],null,null);
  await commitPage(tx,await job(),[{operation:'remove',objectType:'event',source:event.source,reason:'cancelled'}],null,null);
  const row=(await db.query<Record<string,unknown>>('select * from public.appointments')).rows[0];expect(row.id).toBe(before);expect(row.status).toBe('cancelled');expect(row.title).toBe('Meeting');expect((row.start_date as Date).toISOString()).toContain('2026-10-09');
 });
 test('imported records obey RLS and private jobs and OAuth state cannot be read by users',async()=>{
  await commitPage(tx,await job(),[change],null,'100');expect((await queryAs(outsider,'select * from public.message_contexts')).rows).toEqual([]);expect((await queryAs(member,'select * from public.message_contexts')).rows).toHaveLength(1);
  await expect(queryAs(outsider,'select public.connection_sync_health($1)',[workspace])).rejects.toThrow('access_denied');const health=(await queryAs(member,'select public.connection_sync_health($1) health',[workspace])).rows[0].health;expect(JSON.stringify(health)).not.toMatch(/token|checkpoint|encrypted/);
  await expect(queryAs(owner,'select * from private.connector_oauth')).rejects.toThrow('permission denied');await expect(queryAs(member,"update public.message_contexts set subject='forged'")).rejects.toThrow('permission denied');
 });
 test('deleting imported context retains native work and ID tombstones',async()=>{
  await commitPage(tx,await job(),[change],null,'100');await db.query<Record<string,unknown>>("insert into public.people(workspace_id,name) values($1,'Native person')",[workspace]);await tx(d=>removeImported(d,connection));expect((await db.query<Record<string,unknown>>('select * from public.people')).rows).toHaveLength(1);expect((await db.query<Record<string,unknown>>('select * from public.message_contexts')).rows).toHaveLength(0);expect((await db.query<Record<string,unknown>>('select removed from public.source_objects')).rows[0].removed).toBe(true);
 });
});
describe('OAuth and connection authorization',()=>{
 test('only administrators start OAuth; state expires and contains encrypted PKCE; URL requests no write scopes',async()=>{
  await expect(service.begin(workspace,{...actor,userId:member},'gmail')).rejects.toThrow('access_denied');await expect(service.begin(workspace,{...actor,userId:outsider},'gmail')).rejects.toThrow('access_denied');
  const {url}=await service.begin(workspace,actor,'gmail');const params=new URL(url).searchParams;expect(params.get('scope')).toContain('gmail.readonly');expect(params.get('scope')).not.toContain('gmail.modify');expect(params.get('code_challenge_method')).toBe('S256');
  const row=(await db.query<Record<string,unknown>>('select * from private.connector_oauth')).rows[0];expect(row.state_hash).not.toBe(params.get('state'));expect(JSON.stringify(row.verifier)).not.toContain('codeVerifier');
  await db.query<Record<string,unknown>>("update private.connector_oauth set expires_at=now()-interval '1 second'");await expect(service.callback(actor,params.get('state')!,undefined,true)).rejects.toThrow('expired');
 });
 test('callback rejects a different session; denial consumes state and replay is rejected',async()=>{
  const state=new URL((await service.begin(workspace,actor,'gmail')).url).searchParams.get('state')!;
  await expect(service.callback({...actor,sessionId:outsider},state,undefined,true)).rejects.toThrow('expired');await expect(service.callback(actor,state,undefined,true)).rejects.toThrow('not completed');await expect(service.callback(actor,state,'code')).rejects.toThrow('already used');
 });
 test('admin access is rechecked at callback, including role downgrade',async()=>{
  const state=new URL((await service.begin(workspace,actor,'gmail')).url).searchParams.get('state')!;await db.query<Record<string,unknown>>("update public.memberships set role='member' where user_id=$1",[owner]);await expect(service.callback(actor,state,'code')).rejects.toThrow('access_denied');
 });
 test('partial scopes never produce a connected account',async()=>{
  const state=new URL((await service.begin(workspace,actor,'gmail')).url).searchParams.get('state')!;
  vi.spyOn(service,'oauth').mockReturnValue({getToken:async()=>({tokens:{scope:'openid email',access_token:'access',id_token:'id',expiry_date:Date.now()+3600000}})} as unknown as OAuth2Client);
  await expect(service.callback(actor,state,'code')).rejects.toThrow('all required permissions');expect((await db.query<Record<string,unknown>>('select * from public.connections')).rows).toHaveLength(1);
 });
 test('valid OAuth stores encrypted credentials in pending state without scheduling imports',async()=>{
  const state=new URL((await service.begin(workspace,actor,'gmail')).url).searchParams.get('state')!;
  vi.spyOn(service,'oauth').mockReturnValue({getToken:async()=>({tokens:{scope:'openid email https://www.googleapis.com/auth/gmail.readonly',access_token:'access',refresh_token:'refresh',id_token:'id',expiry_date:Date.now()+3600000}}),verifyIdToken:async()=>({getPayload:()=>({sub:'new-account',email:'other-google@example.test',email_verified:true,nonce:createHash('sha256').update(state).digest('hex')})})} as unknown as OAuth2Client);
  const result=await service.callback(actor,state,'code');expect((await db.query<Record<string,unknown>>('select status from public.connections where id=$1',[result.connectionId])).rows[0].status).toBe('pending');expect((await db.query<Record<string,unknown>>('select * from private.sync_jobs')).rows).toHaveLength(0);
  const credentials=(await db.query<Record<string,unknown>>('select encrypted_tokens from private.connection_credentials where connection_id=$1',[result.connectionId])).rows[0];expect(Buffer.from(credentials.encrypted_tokens as Uint8Array).toString()).not.toContain('refresh');
 });
 test('resource selection requires sharing and rejects resources from other accounts',async()=>{
  await db.query<Record<string,unknown>>("update public.connections set status='pending' where id=$1",[connection]);vi.stubGlobal('fetch',async()=>new Response(JSON.stringify({labels:[{id:'INBOX',name:'Inbox'}]}),{status:200}));
  await expect(service.confirm(workspace,actor,connection,selection,false)).rejects.toThrow('sharing');await expect(service.confirm(workspace,actor,connection,{...selection,labelId:'Other'},true)).rejects.toThrow('authorized account');await service.confirm(workspace,actor,connection,selection,true);expect((await db.query<Record<string,unknown>>('select * from private.sync_jobs')).rows).toHaveLength(1);
 });
 test('refresh preserves refresh token when Google omits a replacement',async()=>{
  const sealed=await sealTokens({accessToken:'expired',refreshToken:'retained',expiresAt:'2020-01-01T00:00:00Z'},{workspaceId:workspace,connectionId:connection},'v1',service.config.keys);await db.query<Record<string,unknown>>('update private.connection_credentials set encrypted_tokens=$2 where connection_id=$1',[connection,Buffer.from(sealed.sealed)]);
  vi.spyOn(service,'oauth').mockReturnValue({setCredentials:()=>{},refreshAccessToken:async()=>({credentials:{access_token:'fresh',expiry_date:Date.now()+3600000}})} as unknown as OAuth2Client);
  const row=await tx(d=>service.load(d,workspace,actor,connection));expect(await service.token(row)).toBe('fresh');const saved=(await db.query<Record<string,unknown>>('select encrypted_tokens from private.connection_credentials')).rows[0];expect((await openTokens({keyVersion:'v1',sealed:new Uint8Array(saved.encrypted_tokens as Uint8Array)},{workspaceId:workspace,connectionId:connection},service.config.keys)).refreshToken).toBe('retained');
 });
 test('disconnect fences jobs and destroys credentials even if provider revocation fails',async()=>{
  const j=await job();vi.spyOn(service,'oauth').mockReturnValue({revokeToken:async()=>{throw new Error('provider secret');}} as unknown as OAuth2Client);expect(await service.disconnect(workspace,actor,connection,false)).toEqual({revoked:false});await expect(commitPage(tx,j,[change],null,'x')).rejects.toThrow('stopped');expect((await db.query<Record<string,unknown>>('select octet_length(encrypted_tokens) length from private.connection_credentials')).rows[0].length).toBe(0);
 });
});
describe('worker recovery',()=>{
 test('stale Gmail history restarts a full reconciliation without deleting current context',async()=>{
  await commitPage(tx,await job(),[change],null,'expired');await tx(d=>enqueue(d,connection));vi.stubGlobal('fetch',async()=>new Response('{}',{status:404}));await runOne(service);const row=(await db.query<Record<string,unknown>>("select * from private.sync_jobs where status='pending'")).rows[0];expect(row.checkpoint).toBeNull();expect(row.reconciliation).toBe(true);expect((await db.query<Record<string,unknown>>('select state from public.message_contexts')).rows[0].state).toBe('active');
 });
 test('rate limits schedule bounded retries and never save provider response payloads',async()=>{
  await tx(d=>enqueue(d,connection,true));vi.stubGlobal('fetch',async()=>new Response('SECRET_ERROR',{status:429,headers:{'Retry-After':'120'}}));await runOne(service);const row=(await db.query<Record<string,unknown>>('select * from private.sync_jobs')).rows[0];expect(row.status).toBe('retry_scheduled');expect(String(row.sanitized_failure)).not.toContain('SECRET');expect((await db.query<Record<string,unknown>>('select status from public.connections')).rows[0].status).toBe('stale');
 });
 test('fifth failed attempt stops automatic retries and shows actionable health',async()=>{
  await tx(d=>enqueue(d,connection,true));await db.query<Record<string,unknown>>('update private.sync_jobs set attempts=4');vi.stubGlobal('fetch',async()=>new Response('{}',{status:503}));await runOne(service);expect((await db.query<Record<string,unknown>>('select status from private.sync_jobs')).rows[0].status).toBe('failed');expect((await db.query<Record<string,unknown>>('select status from public.connections')).rows[0].status).toBe('failed');await schedule(tx);expect((await db.query<Record<string,unknown>>('select * from private.sync_jobs')).rows).toHaveLength(1);
 });
});

describe('complete source workflows',()=>{
 test('worker backfill imports Google responses and later history removes ineligible messages',async()=>{
  let removed=false;const internalDate=String(Date.now()-60000);
  vi.stubGlobal('fetch',async(input:URL)=>{const url=new URL(String(input));const data=url.pathname.endsWith('/profile')?{historyId:'90071992547409930'}:url.pathname.endsWith('/history')?{historyId:'90071992547409931',history:[{labelsRemoved:[{message:{id:'m'}}]}]}:url.pathname.endsWith('/messages')?{messages:[{id:'m'}]}:{id:'m',threadId:'t',historyId:'90071992547409931',internalDate,labelIds:removed?[]:['INBOX'],snippet:'A short preview',payload:{headers:[{name:'From',value:'Alex <alex@example.test>'},{name:'Subject',value:'Source message'}]}};return new Response(JSON.stringify(data),{status:200});});
  await tx(d=>enqueue(d,connection,true));await runOne(service);
  expect((await db.query<Record<string,unknown>>('select subject from public.message_contexts')).rows[0].subject).toBe('Source message');expect((await db.query<Record<string,unknown>>('select provider_subject_id from public.external_identities')).rows[0].provider_subject_id).toBe('alex@example.test');
  removed=true;await tx(d=>enqueue(d,connection));await runOne(service);const row=(await db.query<Record<string,unknown>>('select * from public.message_contexts')).rows[0];expect(row.state).toBe('removed');expect(row.snippet).toBeNull();expect((await db.query<Record<string,unknown>>('select checkpoint from private.connection_credentials')).rows[0].checkpoint).toBe('90071992547409931');
 });
 test('identity review enforces workspace boundaries, version checks and attributable corrections',async()=>{
  await commitPage(tx,await job(),[change],null,'100');
  const identity=(await db.query<{id:string}>('select id from public.external_identities')).rows[0].id;
  const person=(await db.query<{id:string}>("insert into public.people(workspace_id,name) values($1,'Alex') returning id",[workspace])).rows[0].id;
  const other=(await queryAs(outsider,"select public.create_workspace('Other') id")).rows[0].id;
  const foreign=(await db.query<{id:string}>("insert into public.people(workspace_id,name) values($1,'Other') returning id",[other])).rows[0].id;
  await expect(queryAs(member,'select public.review_external_identity($1,$2,$3,1)',[workspace,identity,foreign])).rejects.toThrow('access_denied');
  await expect(queryAs(member,'select public.review_external_identity($1,$2,$3,null)',[workspace,identity,person])).rejects.toThrow('version_conflict');
  await queryAs(member,'select public.review_external_identity($1,$2,$3,1)',[workspace,identity,person]);
  await expect(queryAs(member,'select public.review_external_identity($1,$2,null,1)',[workspace,identity])).rejects.toThrow('version_conflict');
  await queryAs(member,'select public.review_external_identity($1,$2,null,2)',[workspace,identity]);
  expect((await db.query<Record<string,unknown>>('select person_id from public.external_identities')).rows[0].person_id).toBeNull();expect((await db.query("select * from public.audit_entries where action='external_identity_reviewed'")).rows).toHaveLength(2);
 });
 test('reconnection rejects a different Google account without replacing the existing grant',async()=>{
  const state=new URL((await service.begin(workspace,actor,'gmail',connection)).url).searchParams.get('state')!;
  vi.spyOn(service,'oauth').mockReturnValue({getToken:async()=>({tokens:{scope:'openid email https://www.googleapis.com/auth/gmail.readonly',access_token:'new-access',refresh_token:'new-refresh',id_token:'id',expiry_date:Date.now()+3600000}}),verifyIdToken:async()=>({getPayload:()=>({sub:'wrong-account',email:'wrong@example.test',email_verified:true,nonce:createHash('sha256').update(state).digest('hex')})})} as unknown as OAuth2Client);
  await expect(service.callback(actor,state,'code')).rejects.toThrow('original Google account');expect((await db.query<Record<string,unknown>>('select external_account_id from private.connection_credentials')).rows[0].external_account_id).toBe('google-sub');
 });
 test('reconnect and overlapping backfill reuse original source IDs',async()=>{
  await commitPage(tx,await job(),[change],null,'100');
  const state=new URL((await service.begin(workspace,actor,'gmail',connection)).url).searchParams.get('state')!;
  vi.spyOn(service,'oauth').mockReturnValue({getToken:async()=>({tokens:{scope:'openid email https://www.googleapis.com/auth/gmail.readonly',access_token:'new-access',refresh_token:'new-refresh',id_token:'id',expiry_date:Date.now()+3600000}}),verifyIdToken:async()=>({getPayload:()=>({sub:'google-sub',email:'same@example.test',email_verified:true,nonce:createHash('sha256').update(state).digest('hex')})})} as unknown as OAuth2Client);
  await service.callback(actor,state,'code');vi.stubGlobal('fetch',async()=>new Response(JSON.stringify({labels:[{id:'INBOX',name:'Inbox'}]}),{status:200}));await service.confirm(workspace,actor,connection,selection,true);
  await commitPage(tx,(await claimJob(tx))!,[change,change],null,'101');expect((await db.query('select * from public.source_objects')).rows).toHaveLength(1);expect((await db.query('select * from public.message_contexts')).rows).toHaveLength(1);
 });
});
