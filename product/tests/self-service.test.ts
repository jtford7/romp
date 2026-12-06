import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { beforeAll, beforeEach, describe, expect, test } from 'vitest';
import type { DB } from '../server/connectors/store';
import { onboardingReport } from '../server/qualify/onboarding';

// Phase 7: independent customers onboard themselves; isolation holds for any number of workspaces.
const users=Array.from({length:9},(_,i)=>`00000000-0000-4000-8000-0000000001${String(i).padStart(2,'0')}`);
const [ownerA,adminA,memberA,ownerB,memberB,ownerC,joinerA,,outsider]=users;
let db:PGlite;
async function as<T>(user:string,sql:string,params:unknown[]=[]){await db.query("select set_config('request.jwt.claim.sub',$1,false)",[user]);await db.exec('set role authenticated');try{return await db.query<T>(sql,params);}finally{await db.exec('reset role');}}
const version=async(w:string,u:string)=>(await db.query<{version:number}>('select version from public.memberships where workspace_id=$1 and user_id=$2',[w,u])).rows[0].version;
async function workspace(owner:string,name:string,members:[string,string][]){
 const w=(await as<{id:string}>(owner,'select public.create_workspace($1) id',[name])).rows[0].id;
 for(const [user,role] of members){const code=(await as<{c:string}>(owner,'select public.create_invitation($1,$2,$3) c',[w,`${user}@example.test`,role])).rows[0].c;await as(user,'select public.accept_invitation($1)',[code]);}
 return w;
}
async function activity(w:string,actor:string){
 const inquiry=(await as<{r:{inquiry_id:string}}>(actor,'select public.capture_inquiry($1,$2,$3,$4,$5) r',[w,crypto.randomUUID(),'Pat Kim',`pat-${w.slice(0,4)}@example.test`,'Requested a quote'])).rows[0].r.inquiry_id;
 await as(actor,'select public.save_native($1,$2,$3,$4,$5,$6)',[w,crypto.randomUUID(),'task',null,null,{title:'Send quote',inquiry_id:inquiry,assignee_id:actor,due_date:'2026-10-20',status:'open'}]);
 await as(actor,'select public.save_native($1,$2,$3,$4,$5,$6)',[w,crypto.randomUUID(),'note',null,null,{inquiry_id:inquiry,body:'Budget confirmed'}]);
 const conn=(await db.query<{id:string}>("insert into public.connections(workspace_id,provider,adapter_version,connected_by,status) values($1,'google-calendar','1',$2,'connected') returning id",[w,actor])).rows[0].id;
 const so=(await db.query<{id:string}>("insert into public.source_objects(workspace_id,connection_id,object_type,source_id) values($1,$2,'event',$3) returning id",[w,conn,JSON.stringify(['cal',w])])).rows[0].id;
 await db.query("insert into public.appointments(workspace_id,source_object_id,title,status,all_day,start_at,end_at,calendar_time_zone) values($1,$2,'Meeting','confirmed',false,now(),now()+interval '1 hour','UTC')",[w,so]);
 await db.query("insert into public.external_identities(workspace_id,connection_id,provider_subject_id) values($1,$2,'pat@example.test')",[w,conn]);
}

beforeAll(async()=>{
 db=new PGlite();
 await db.exec(`create role anon;create role authenticated;create schema auth;create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,raw_user_meta_data jsonb default '{}');create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;grant usage on schema public,auth to anon,authenticated;grant execute on function auth.uid() to anon,authenticated;`);
 const dir=new URL('../supabase/migrations/',import.meta.url);for(const f of readdirSync(dir).filter(f=>f.endsWith('.sql')).sort())await db.exec(readFileSync(new URL(f,dir),'utf8'));
},60000);
beforeEach(async()=>{
 await db.exec('truncate public.workspaces,auth.users cascade');
 for(const u of users)await db.query('insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())',[u,`${u}@example.test`]);
});

describe('pending invitations',()=>{
 test('administrators list and cancel pending codes; cancelled codes cannot be used',async()=>{
  const a=await workspace(ownerA,'A',[[adminA,'admin']]);const b=await workspace(ownerB,'B',[]);
  const code=(await as<{c:string}>(adminA,"select public.create_invitation($1,$2,'member') c",[a,`${joinerA}@example.test`])).rows[0].c;
  const list=(await as<{r:{id:string;email:string;role:string;created_by:string}[]}>(ownerA,'select public.list_invitations($1) r',[a])).rows[0].r;
  expect(list).toHaveLength(1);expect(list[0]).toMatchObject({email:`${joinerA}@example.test`,role:'member'});
  expect(JSON.stringify(list)).not.toMatch(/token|hash/i);
  // Another workspace's administrator can neither see nor cancel it.
  await expect(as(ownerB,'select public.list_invitations($1)',[a])).rejects.toThrow(/access_denied/);
  await expect(as(ownerB,'select public.cancel_invitation($1,$2)',[b,list[0].id])).rejects.toThrow(/conflict/);
  await expect(as(memberA,'select public.list_invitations($1)',[a])).rejects.toThrow(/access_denied/);
  await as(ownerA,'select public.cancel_invitation($1,$2)',[a,list[0].id]);
  await expect(as(ownerA,'select public.cancel_invitation($1,$2)',[a,list[0].id])).rejects.toThrow(/conflict/);
  expect((await as<{r:unknown[]}>(ownerA,'select public.list_invitations($1) r',[a])).rows[0].r).toEqual([]);
  await expect(as(joinerA,'select public.accept_invitation($1)',[code])).rejects.toThrow(/invalid invitation/);
  expect((await db.query("select * from public.audit_entries where action='invitation_cancelled'")).rows).toHaveLength(1);
 });
});

describe('ownership transfer',()=>{
 test('the owner hands over to an active member; exactly one owner remains and connections keep running',async()=>{
  const a=await workspace(ownerA,'A',[[adminA,'admin'],[memberA,'member']]);
  const conn=(await db.query<{id:string}>("insert into public.connections(workspace_id,provider,adapter_version,connected_by,status) values($1,'gmail','1',$2,'connected') returning id",[a,ownerA])).rows[0].id;
  await expect(as(adminA,'select public.transfer_ownership($1,$2,$3)',[a,memberA,await version(a,memberA)])).rejects.toThrow(/access_denied/);
  await expect(as(ownerA,'select public.transfer_ownership($1,$2,$3)',[a,memberA,99])).rejects.toThrow(/conflict/);
  await expect(as(ownerA,'select public.transfer_ownership($1,$2,$3)',[a,outsider,1])).rejects.toThrow(/conflict/);
  await as(ownerA,'select public.transfer_ownership($1,$2,$3)',[a,memberA,await version(a,memberA)]);
  expect((await db.query<{user_id:string;role:string}>("select user_id,role from public.memberships where workspace_id=$1 and role in ('owner','admin') order by role,user_id",[a])).rows).toEqual([{user_id:adminA,role:'admin'},{user_id:ownerA,role:'admin'},{user_id:memberA,role:'owner'}].sort((x,y)=>x.role.localeCompare(y.role)||x.user_id.localeCompare(y.user_id)));
  expect((await db.query<{status:string}>('select status from public.connections where id=$1',[conn])).rows[0].status).toBe('connected');
  // The former owner can no longer transfer; the new owner can revoke them like any administrator.
  await expect(as(ownerA,'select public.transfer_ownership($1,$2,$3)',[a,adminA,await version(a,adminA)])).rejects.toThrow(/access_denied/);
  await as(memberA,'select public.revoke_member($1,$2,$3)',[a,ownerA,await version(a,ownerA)]);
  expect((await db.query<{status:string}>('select status from public.connections where id=$1',[conn])).rows[0].status).toBe('suspended');
  // A revoked member cannot receive ownership.
  await expect(as(memberA,'select public.transfer_ownership($1,$2,$3)',[a,ownerA,await version(a,ownerA)])).rejects.toThrow(/conflict/);
  expect((await db.query("select * from public.activities where event_type='ownership_transferred'")).rows).toHaveLength(1);
 });
});

describe('isolation across independent workspaces',()=>{
 test('every workspace table and every workspace function denies other customers',async()=>{
  const ws={A:await workspace(ownerA,'Acme',[[adminA,'admin'],[memberA,'member']]),B:await workspace(ownerB,'Birch',[[memberB,'member']]),C:await workspace(ownerC,'Cedar',[])};
  await activity(ws.A,memberA);await activity(ws.B,ownerB);await activity(ws.C,ownerC);
  const access:Record<string,string[]>={[ownerA]:[ws.A],[adminA]:[ws.A],[memberA]:[ws.A],[ownerB]:[ws.B],[memberB]:[ws.B],[ownerC]:[ws.C],[outsider]:[]};
  // Discovered from the catalog, so tables added by later migrations are covered automatically.
  const tables=(await db.query<{t:string}>("select table_name as t from information_schema.columns where table_schema='public' and column_name='workspace_id' and table_name in (select table_name from information_schema.tables where table_schema='public' and table_type='BASE TABLE') order by 1")).rows.map(r=>r.t);
  expect(tables.length).toBeGreaterThanOrEqual(15);
  for(const [user,allowed] of Object.entries(access))for(const t of tables){
   const seen=(await as<{workspace_id:string}>(user,`select distinct workspace_id from public.${t}`)).rows.map(r=>r.workspace_id);
   expect(seen.every(w=>allowed.includes(w)),`${user} read ${t} from another workspace`).toBe(true);
  }
  // Every RPC whose first argument is a workspace must refuse a non-member before doing anything else.
  const fns=(await db.query<{name:string;args:number}>("select p.proname as name,p.pronargs as args from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proargnames[1]='workspace' order by 1")).rows;
  expect(fns.map(f=>f.name)).toEqual(expect.arrayContaining(['export_workspace','search_workspace','save_native','workspace_setup','list_invitations','transfer_ownership','connection_sync_health']));
  for(const f of fns)for(const user of [ownerB,memberB,outsider]){
   const args=Array.from({length:f.args},(_,i)=>i===0?'$1':'null').join(',');
   await expect(as(user,`select public.${f.name}(${args})`,[ws.A]),`${f.name} for ${user}`).rejects.toThrow(/access_denied/);
  }
  // Anonymous callers cannot execute any of them.
  for(const f of fns){await db.query("select set_config('request.jwt.claim.sub','',false)");await db.exec('set role anon');try{await expect(db.query(`select public.${f.name}(${Array.from({length:f.args},(_,i)=>i===0?'$1':'null').join(',')})`,[ws.A])).rejects.toThrow(/permission denied/);}finally{await db.exec('reset role');}}
 },60000);
});

describe('no bespoke customer logic',()=>{
 const files=(dir:string):string[]=>readdirSync(dir).flatMap(f=>{const p=join(dir,f);return statSync(p).isDirectory()?files(p):[p];});
 const root=new URL('..',import.meta.url).pathname;
 const shipped=[...files(join(root,'src')),...files(join(root,'server')),...files(join(root,'supabase/migrations'))].filter(f=>/\.(ts|tsx|sql)$/.test(f));
 test('product code has no hard-coded workspace, user, customer domain or email conditions',()=>{
  expect(shipped.length).toBeGreaterThan(20);
  for(const file of shipped){
   const text=readFileSync(file,'utf8');
   expect(text.match(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi),`${file} contains a fixed UUID`).toBeNull();
   // Only provider endpoints may appear as domains; no customer emails or tenant-specific domains.
   expect(text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi)?.filter(e=>!/@example\.(test|com)$/i.test(e))??null,`${file} contains an email address`).toBeNull();
   expect(text.match(/(workspace(_id|Id|_name|Name)?|\bdomain|\bworkspaces?\.name|\bw\.name)\s*(===?|<>|!==?|=)\s*['"][A-Za-z]/g),`${file} branches on a specific workspace or domain`).toBeNull();
  }
 });
});

describe('onboarding report',()=>{
 test('measures each workspace reaching each milestone and estimates hosting capacity without names',async()=>{
  const a=await workspace(ownerA,'Acme Secret Co',[[memberA,'member']]);await activity(a,memberA);
  await as(ownerA,'select public.record_workspace_export($1)',[a]);
  await workspace(ownerB,'Birch',[]);
  const report=await onboardingReport(db as unknown as DB);
  expect(report.summary.workspaces).toBe(2);
  expect(report.summary.reached).toMatchObject({teammate_joined:1,first_inquiry:1,first_follow_up:1,first_export:1,tool_connected:0,first_import:0});
  expect(report.summary.estimatedWorkspaceCapacity).toBeGreaterThan(2);
  expect(report.rows[0].workspace).toHaveLength(8);
  expect(JSON.stringify(report)).not.toMatch(/Acme|Birch|example\.test|Pat Kim/);
 });
});
