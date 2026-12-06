import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';

const owner = '00000000-0000-4000-8000-000000000001';
const outsider = '00000000-0000-4000-8000-000000000002';
const member = '00000000-0000-4000-8000-000000000003';
const admin = '00000000-0000-4000-8000-000000000004';
const newcomer = '00000000-0000-4000-8000-000000000005';
let db: PGlite;
let alpha: string;
let beta: string;
async function userQuery<T>(user: string | null, sql: string, params: unknown[] = []) {
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user ?? '']);
  await db.exec(`set role ${user ? 'authenticated' : 'anon'}`);
  try { return await db.query<T>(sql, params); } finally { await db.exec('reset role'); }
}
async function invite(role = 'member', by = owner, email = 'new@example.test') {
  const result = await userQuery<{code: string}>(by, 'select public.create_invitation($1,$2,$3) code', [alpha,email,role]);
  return result.rows[0].code;
}

beforeAll(async () => {
  db = new PGlite();
  // Minimal Supabase identity surface; the actual migration is run without edits.
  await db.exec(`create role anon; create role authenticated;
    create schema auth;
    create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,raw_user_meta_data jsonb default '{}');
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    grant usage on schema public,auth to anon,authenticated;
    grant execute on function auth.uid() to anon,authenticated;`);
  const migrations = new URL('../supabase/migrations/', import.meta.url);
  for (const file of readdirSync(migrations).filter(name => name.endsWith('.sql')).sort()) {
    await db.exec(readFileSync(new URL(file, migrations), 'utf8'));
  }
}, 30000);
beforeEach(async () => {
  await db.exec('truncate public.workspaces, auth.users cascade');
  for (const [id,email] of [[owner,'owner@example.test'],[outsider,'other@example.test'],[member,'member@example.test'],[admin,'admin@example.test'],[newcomer,'new@example.test']]) {
    await db.query('insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())',[id,email]);
  }
  alpha = (await userQuery<{id:string}>(owner,"select public.create_workspace('Alpha','America/New_York') id")).rows[0].id;
  beta = (await userQuery<{id:string}>(outsider,"select public.create_workspace('Beta') id")).rows[0].id;
  await db.query("insert into public.memberships(workspace_id,user_id,display_name,role) values($1,$2,'Member','member'),($1,$3,'Admin','admin')",[alpha,member,admin]);
});
afterAll(async () => { await db?.close(); });

describe('workspace authorization and transactions', () => {
  test('creates owner membership, activity and audit with workspace', async () => {
    const memberships = await userQuery<{role:string}>(owner,'select role from public.memberships where workspace_id=$1 and user_id=$2',[alpha,owner]);
    expect(memberships.rows).toEqual([{role:'owner'}]);
    expect((await userQuery(owner,'select * from public.activities')).rows).toHaveLength(1);
    expect((await userQuery(owner,'select * from public.audit_entries')).rows).toHaveLength(1);
  });
  test('guessed workspace IDs reveal neither workspace nor memberships nor history', async () => {
    for (const table of ['memberships','activities','audit_entries']) {
      expect((await userQuery(outsider,`select * from public.${table} where workspace_id=$1`,[alpha])).rows).toEqual([]);
    }
    expect((await userQuery(owner,'select * from public.workspaces where id=$1',[beta])).rows).toEqual([]);
  });
  test('anonymous reads and RPCs are denied', async () => {
    await expect(userQuery(null,'select * from public.workspaces')).rejects.toThrow(/permission denied/);
    await expect(userQuery(null,"select public.create_workspace('Forged')")).rejects.toThrow(/permission denied/);
  });
  test('direct mutation cannot promote member or forge workspace ownership', async () => {
    await expect(userQuery(member,"update public.memberships set role='owner' where user_id=$1",[member])).rejects.toThrow(/permission denied/);
    await expect(userQuery(member,"insert into public.workspaces(name) values('forged')")).rejects.toThrow(/permission denied/);
  });
  test('member cannot read audit or private credentials/jobs/invitations', async () => {
    expect((await userQuery(member,'select * from public.audit_entries')).rows).toEqual([]);
    for (const table of ['connection_credentials','sync_jobs','deliveries','invitations']) {
      await expect(userQuery(owner,`select * from private.${table}`)).rejects.toThrow(/permission denied/);
    }
    await expect(userQuery(owner,"select private.record_event($1,'forged',$1)",[alpha])).rejects.toThrow(/permission denied/);
  });
  test('invalid creation rolls back with no partial records', async () => {
    await expect(userQuery(owner,"select public.create_workspace('  ')")).rejects.toThrow();
    await expect(userQuery(owner,"select public.create_workspace('Bad zone','Imaginary/Zone')")).rejects.toThrow(/invalid time zone/);
    expect((await db.query('select * from public.workspaces')).rows).toHaveLength(2);
    expect((await db.query('select * from public.audit_entries')).rows).toHaveLength(2);
  });
  test('history failure rolls back the entire workspace transaction', async () => {
    await db.exec(`create function private.fail_audit() returns trigger language plpgsql as $$ begin raise exception 'injected audit failure'; end $$;
      create trigger fail_audit before insert on public.audit_entries for each row execute function private.fail_audit();`);
    try {
      await expect(userQuery(owner,"select public.create_workspace('Must roll back')")).rejects.toThrow(/injected audit failure/);
      expect((await db.query('select * from public.workspaces')).rows).toHaveLength(2);
      expect((await db.query('select * from public.activities')).rows).toHaveLength(2);
    } finally { await db.exec('drop trigger fail_audit on public.audit_entries; drop function private.fail_audit()'); }
  });
});

describe('invitation and revocation boundaries', () => {
  test('email-bound invitation grants intended role and rejects replay', async () => {
    const code = await invite();
    await expect(userQuery(outsider,'select public.accept_invitation($1)',[code])).rejects.toThrow(/invalid invitation/);
    await userQuery(newcomer,'select public.accept_invitation($1)',[code]);
    expect((await userQuery<{role:string}>(newcomer,'select role from public.memberships where user_id=$1',[newcomer])).rows).toEqual([{role:'member'}]);
    await expect(userQuery(newcomer,'select public.accept_invitation($1)',[code])).rejects.toThrow(/invalid invitation/);
  });
  test('rejects expired and unverified-email invitations', async () => {
    const code = await invite();
    await db.query('update auth.users set email_confirmed_at=null where id=$1',[newcomer]);
    await expect(userQuery(newcomer,'select public.accept_invitation($1)',[code])).rejects.toThrow(/invalid invitation/);
    await db.query('update auth.users set email_confirmed_at=now() where id=$1',[newcomer]);
    await db.exec("update private.invitations set expires_at=now()-interval '1 second'");
    await expect(userQuery(newcomer,'select public.accept_invitation($1)',[code])).rejects.toThrow(/invalid invitation/);
  });
  test('blocks member/outsider invitations and owner role escalation', async () => {
    await expect(invite('member',member)).rejects.toThrow(/access_denied/);
    await expect(invite('member',outsider)).rejects.toThrow(/access_denied/);
    await expect(invite('owner',admin)).rejects.toThrow(/invalid role/);
    const code = await invite('admin',admin,'owner@example.test');
    await expect(userQuery(owner,'select public.accept_invitation($1)',[code])).rejects.toThrow(/invalid invitation/);
  });
  test('revocation blocks next read and mutation using the same user identity', async () => {
    expect((await userQuery(member,'select * from public.workspaces')).rows).toHaveLength(1);
    await userQuery(owner,'select public.revoke_member($1,$2,1)',[alpha,member]);
    expect((await userQuery(member,'select * from public.workspaces')).rows).toEqual([]);
    expect((await userQuery(member,'select * from public.activities')).rows).toEqual([]);
    await expect(invite('member',member)).rejects.toThrow(/access_denied/);
  });
  test('protects owner and denies forged workspace revocation', async () => {
    await expect(userQuery(admin,'select public.revoke_member($1,$2,1)',[alpha,owner])).rejects.toThrow(/owner protected/);
    await expect(userQuery(owner,'select public.revoke_member($1,$2,1)',[beta,outsider])).rejects.toThrow(/access_denied/);
  });
  test('stale or null version changes no membership or history', async () => {
    await expect(userQuery(owner,'select public.revoke_member($1,$2,9)',[alpha,member])).rejects.toThrow(/conflict/);
    await expect(userQuery(owner,'select public.revoke_member($1,$2,null)',[alpha,member])).rejects.toThrow(/conflict/);
    expect((await db.query<{status:string}>('select status from public.memberships where workspace_id=$1 and user_id=$2',[alpha,member])).rows[0].status).toBe('active');
    expect((await userQuery(owner,'select * from public.audit_entries')).rows).toHaveLength(1);
  });
  test('revocation suspends connections and invalidates pending invites', async () => {
    const code = await invite('member',admin);
    await db.query("insert into public.connections(workspace_id,provider,adapter_version,connected_by,status) values($1,'test','1',$2,'connected')",[alpha,admin]);
    await userQuery(owner,'select public.revoke_member($1,$2,1)',[alpha,admin]);
    expect((await db.query<{status:string}>('select status from public.connections')).rows[0].status).toBe('suspended');
    await expect(userQuery(newcomer,'select public.accept_invitation($1)',[code])).rejects.toThrow(/invalid invitation/);
  });
  test('a new invite cannot silently restore revoked membership', async () => {
    await userQuery(owner,'select public.revoke_member($1,$2,1)',[alpha,member]);
    const code = await invite('admin',owner,'member@example.test');
    await expect(userQuery(member,'select public.accept_invitation($1)',[code])).rejects.toThrow(/invalid invitation/);
  });
});

describe('business schema integrity', () => {
  test('cross-workspace company and person references fail even for privileged writes', async () => {
    const company = (await db.query<{id:string}>("insert into public.companies(workspace_id,name) values($1,'Beta company') returning id",[beta])).rows[0].id;
    await expect(db.query("insert into public.people(workspace_id,name,company_id) values($1,'Wrong link',$2)",[alpha,company])).rejects.toThrow(/foreign key/);
    const person = (await db.query<{id:string}>("insert into public.people(workspace_id,name) values($1,'Beta person') returning id",[beta])).rows[0].id;
    await expect(db.query("insert into public.inquiries(workspace_id,person_id,message,created_by) values($1,$2,'Wrong link',$3)",[alpha,person,owner])).rejects.toThrow(/foreign key/);
    expect((await userQuery(owner,'select * from public.people')).rows).toEqual([]);
  });
  test('source deduplication keys permit versions but reject duplicate objects', async () => {
    const connection = (await db.query<{id:string}>("insert into public.connections(workspace_id,provider,adapter_version,connected_by) values($1,'test','1',$2) returning id",[alpha,owner])).rows[0].id;
    await db.query("insert into public.source_objects(workspace_id,connection_id,object_type,source_id) values($1,$2,'event','e1')",[alpha,connection]);
    await expect(db.query("insert into public.source_objects(workspace_id,connection_id,object_type,source_id) values($1,$2,'event','e1')",[alpha,connection])).rejects.toThrow(/unique/);
    await expect(db.query("insert into public.source_objects(workspace_id,connection_id,object_type,source_id) values($1,$2,'event','e2')",[beta,connection])).rejects.toThrow(/foreign key/);
  });
});

describe('Calendar and Gmail storage boundaries', () => {
  async function createSource(workspace: string, user: string, type: 'event' | 'message') {
    const connection = (await db.query<{id:string}>("insert into public.connections(workspace_id,provider,adapter_version,connected_by) values($1,'fixture','1',$2) returning id",[workspace,user])).rows[0].id;
    return (await db.query<{id:string}>("insert into public.source_objects(workspace_id,connection_id,object_type,source_id) values($1,$2,$3,'fixture-id') returning id",[workspace,connection,type])).rows[0].id;
  }
  test('calendar all-day dates retain their exclusive end and are isolated', async () => {
    const source = await createSource(alpha,owner,'event');
    await db.query("insert into public.appointments(workspace_id,source_object_id,status,all_day,start_date,end_date,calendar_time_zone) values($1,$2,'confirmed',true,'2026-10-07','2026-10-08','America/New_York')",[alpha,source]);
    expect((await userQuery(member,'select * from public.appointments')).rows).toHaveLength(1);
    expect((await userQuery(outsider,'select * from public.appointments')).rows).toEqual([]);
    await expect(db.query("update public.appointments set end_date=start_date")).rejects.toThrow(/check constraint/);
    await expect(userQuery(member,"update public.appointments set title='forged'")).rejects.toThrow(/permission denied/);
  });
  test('rejects cross-workspace and mismatched source types', async () => {
    const source = await createSource(beta,outsider,'event');
    await expect(db.query("insert into public.appointments(workspace_id,source_object_id,status) values($1,$2,'cancelled')",[alpha,source])).rejects.toThrow(/foreign key/);
    await expect(db.query("insert into public.message_contexts(workspace_id,source_object_id,state) values($1,$2,'removed')",[beta,source])).rejects.toThrow(/foreign key/);
  });
  test('accepts sparse cancellation tombstones without fabricated event dates', async () => {
    const source = await createSource(alpha,owner,'event');
    await db.query("insert into public.appointments(workspace_id,source_object_id,status) values($1,$2,'cancelled')",[alpha,source]);
    expect((await userQuery<{start_at:null,title:null}>(owner,'select start_at,title from public.appointments')).rows).toEqual([{start_at:null,title:null}]);
  });
  test('message removal cannot retain imported content and cannot leak to another workspace', async () => {
    const source = await createSource(alpha,owner,'message');
    await db.query("insert into public.message_contexts(workspace_id,source_object_id,thread_id,label_ids,snippet) values($1,$2,'thread','{INBOX}','Test preview')",[alpha,source]);
    expect((await userQuery(outsider,'select * from public.message_contexts')).rows).toEqual([]);
    await expect(db.query("update public.message_contexts set state='removed'")).rejects.toThrow(/check constraint/);
    await db.exec("update public.message_contexts set state='removed',thread_id=null,label_ids=null,snippet=null");
    expect((await userQuery<{snippet:null}>(member,'select snippet from public.message_contexts')).rows).toEqual([{snippet:null}]);
  });
  test('OAuth state is inaccessible to clients and invalid task assignment fails', async () => {
    await expect(userQuery(owner,'select * from private.oauth_states')).rejects.toThrow(/permission denied/);
    await userQuery(owner,'select public.revoke_member($1,$2,1)',[alpha,member]);
    await expect(db.query("insert into public.tasks(workspace_id,title,assignee_id,due_date) values($1,'Follow up',$2,'2026-10-09')",[alpha,member])).rejects.toThrow(/active workspace member/);
    await expect(db.query("insert into public.tasks(workspace_id,title,assignee_id,due_date) values($1,'Follow up',$2,'2026-10-09')",[alpha,outsider])).rejects.toThrow(/active workspace member/);
  });
  test('revoking an assignee preserves open tasks for reassignment', async () => {
    await db.query("insert into public.tasks(workspace_id,title,assignee_id,due_date) values($1,'Follow up',$2,'2026-10-09')",[alpha,member]);
    await userQuery(owner,'select public.revoke_member($1,$2,1)',[alpha,member]);
    expect((await userQuery<{status:string}>(owner,'select status from public.tasks')).rows).toEqual([{status:'open'}]);
  });
});

describe('SSO identity isolation and membership administration', () => {
  test('a second identity with the same verified email inherits no memberships', async () => {
    await db.query('update auth.users set email=$1 where id=$2',['owner@example.test',newcomer]);
    expect((await userQuery(newcomer,'select * from public.workspaces')).rows).toEqual([]);
    expect((await userQuery(newcomer,'select * from public.memberships')).rows).toEqual([]);
    await expect(userQuery(newcomer,'select public.revoke_member($1,$2,1)',[alpha,member])).rejects.toThrow(/access_denied/);
    const code=await invite('member',owner,'owner@example.test');
    await userQuery(newcomer,'select public.accept_invitation($1)',[code]);
    expect((await userQuery<{role:string}>(newcomer,'select role from public.memberships where user_id=$1',[newcomer])).rows).toEqual([{role:'member'}]);
    expect((await db.query<{role:string}>('select role from public.memberships where workspace_id=$1 and user_id=$2',[alpha,owner])).rows[0].role).toBe('owner');
  });
  test('admin can change a member role with safe attributable history', async () => {
    await userQuery(admin,"select public.change_member_role($1,$2,'admin',1)",[alpha,member]);
    expect((await userQuery<{role:string,version:number}>(owner,'select role,version from public.memberships where workspace_id=$1 and user_id=$2',[alpha,member])).rows).toEqual([{role:'admin',version:2}]);
    const audit=(await userQuery<{safe_details:unknown}>(owner,"select safe_details from public.audit_entries where action='member_role_changed'")).rows;
    expect(audit).toEqual([{safe_details:{old_role:'member',new_role:'admin'}}]);
  });
  test('role changes reject nonadmins, other workspaces, owner edits and owner promotion', async () => {
    await expect(userQuery(member,"select public.change_member_role($1,$2,'admin',1)",[alpha,member])).rejects.toThrow(/access_denied/);
    await expect(userQuery(outsider,"select public.change_member_role($1,$2,'admin',1)",[alpha,member])).rejects.toThrow(/access_denied/);
    await expect(userQuery(admin,"select public.change_member_role($1,$2,'member',1)",[alpha,owner])).rejects.toThrow(/owner protected/);
    await expect(userQuery(owner,"select public.change_member_role($1,$2,'owner',1)",[alpha,member])).rejects.toThrow(/invalid role/);
  });
  test('role changes reject stale versions and do not create false history', async () => {
    await expect(userQuery(owner,"select public.change_member_role($1,$2,'admin',99)",[alpha,member])).rejects.toThrow(/conflict/);
    expect((await userQuery(owner,"select * from public.audit_entries where action='member_role_changed'")).rows).toEqual([]);
  });
  test('demotion expires prior invitations even if the admin is later promoted again', async () => {
    const code=await invite('member',admin);
    await userQuery(owner,"select public.change_member_role($1,$2,'member',1)",[alpha,admin]);
    await userQuery(owner,"select public.change_member_role($1,$2,'admin',2)",[alpha,admin]);
    await expect(userQuery(newcomer,'select public.accept_invitation($1)',[code])).rejects.toThrow(/invalid invitation/);
  });
  test('restoration requires an active admin and never restarts external connections', async () => {
    await db.query("insert into public.connections(workspace_id,provider,adapter_version,connected_by,status) values($1,'fixture','1',$2,'connected')",[alpha,admin]);
    await userQuery(owner,'select public.revoke_member($1,$2,1)',[alpha,admin]);
    await expect(userQuery(admin,'select public.restore_member($1,$2,2)',[alpha,admin])).rejects.toThrow(/access_denied/);
    await expect(userQuery(member,'select public.restore_member($1,$2,2)',[alpha,admin])).rejects.toThrow(/access_denied/);
    await expect(userQuery(owner,'select public.restore_member($1,$2,1)',[alpha,admin])).rejects.toThrow(/conflict/);
    await userQuery(owner,'select public.restore_member($1,$2,2)',[alpha,admin]);
    expect((await userQuery<{role:string}>(admin,'select role from public.memberships where user_id=$1',[admin])).rows).toEqual([{role:'member'}]);
    expect((await db.query<{status:string}>('select status from public.connections')).rows[0].status).toBe('suspended');
  });
});

describe('durable inquiry capture and identity review', () => {
  async function capture(actor=member, args: {name?:string;email?:string|null;message?:string;choice?:string;person?:string|null;request?:string;workspace?:string}={}) {
    return (await userQuery<{result:{status:string;inquiry_id?:string;person_id?:string;candidates?:{id:string}[]}}>(actor,
      'select public.capture_inquiry($1,$2,$3,$4,$5,$6,$7) result',
      [args.workspace??alpha,args.request??crypto.randomUUID(),args.name??'Alex Rivera',args.email===undefined?'alex@example.test':args.email,args.message??'Please help with a project.',args.choice??'auto',args.person??null])).rows[0].result;
  }
  test('saves person, inquiry, history and retry receipt atomically', async () => {
    const result=await capture();
    expect(result.status).toBe('saved');
    expect((await userQuery(owner,'select * from public.inquiries')).rows).toHaveLength(1);
    expect((await userQuery(owner,'select * from public.people')).rows).toHaveLength(1);
    expect((await userQuery(owner,"select * from public.activities where event_type='inquiry_captured'")).rows).toHaveLength(1);
    const audit=(await userQuery<{safe_details:unknown}>(owner,"select safe_details from public.audit_entries where action='inquiry_captured'")).rows[0];
    expect(JSON.stringify(audit)).not.toContain('Please help');
    expect((await db.query('select * from private.mutation_receipts')).rows).toHaveLength(1);
    expect((await userQuery(outsider,'select * from public.inquiries')).rows).toEqual([]);
  });
  test('repeated request returns the same IDs without duplicate activity', async () => {
    const request=crypto.randomUUID();
    const first=await capture(member,{request});
    expect(await capture(member,{request})).toEqual(first);
    expect((await db.query('select * from public.inquiries')).rows).toHaveLength(1);
    expect((await userQuery(owner,"select * from public.activities where event_type='inquiry_captured'")).rows).toHaveLength(1);
    await expect(capture(member,{request,message:'Different request'})).rejects.toThrow(/request conflict/);
  });
  test('reuses only one normalized email and compatible name match', async () => {
    const first=await capture(member,{email:' ALEX@EXAMPLE.TEST '});
    const second=await capture(member,{name:'alex rivera',message:'Another request'});
    expect(second.person_id).toBe(first.person_id);
    expect((await db.query('select * from public.people')).rows).toHaveLength(1);
  });
  test('same email with conflicting name requires a decision and writes nothing until chosen', async () => {
    const first=await capture();
    const review=await capture(member,{name:'Someone Else'});
    expect(review.status).toBe('review_required'); expect(review.candidates).toHaveLength(1);
    expect((await db.query('select * from public.inquiries')).rows).toHaveLength(1);
    const saved=await capture(member,{name:'Someone Else',choice:'existing',person:first.person_id});
    expect(saved.person_id).toBe(first.person_id);
    const separate=await capture(member,{name:'Someone Else',choice:'new'});
    expect(separate.person_id).not.toBe(first.person_id);
    expect((await capture()).status).toBe('review_required');
  });
  test('missing email never merges people solely by name', async () => {
    const a=await capture(member,{email:null}); const b=await capture(member,{email:null});
    expect(a.person_id).not.toBe(b.person_id);
  });
  test('invalid fields leave no partial person or inquiry', async () => {
    await expect(capture(member,{name:'  '})).rejects.toThrow(/invalid contact name/);
    await expect(capture(member,{message:'  '})).rejects.toThrow(/invalid inquiry message/);
    await expect(capture(member,{email:'not-an-email'})).rejects.toThrow(/invalid contact email/);
    expect((await db.query('select * from public.people')).rows).toHaveLength(0);
  });
  test('receipt replay does not bypass revoked membership', async () => {
    const request=crypto.randomUUID(); await capture(member,{request});
    await userQuery(owner,'select public.revoke_member($1,$2,1)',[alpha,member]);
    await expect(capture(member,{request})).rejects.toThrow(/access_denied/);
    await expect(capture(outsider)).rejects.toThrow(/access_denied/);
    await expect(userQuery(null,'select public.capture_inquiry($1,$2,$3,$4,$5)',[alpha,request,'Alex','alex@example.test','Test'])).rejects.toThrow(/permission denied/);
  });
  test('cross-workspace review choices cannot link or expose the other person', async () => {
    const foreign=await capture(outsider,{workspace:beta});
    await expect(capture(member,{choice:'existing',person:foreign.person_id})).rejects.toThrow(/invalid person selection/);
    expect((await userQuery(owner,'select * from public.people')).rows).toEqual([]);
  });
  test('audit failure rolls back person, inquiry and receipt', async () => {
    await db.exec(`create function private.fail_capture_audit() returns trigger language plpgsql as $$ begin raise exception 'injected audit failure'; end $$;
      create trigger fail_capture_audit before insert on public.audit_entries for each row execute function private.fail_capture_audit();`);
    try {
      await expect(capture()).rejects.toThrow(/injected audit failure/);
      for (const table of ['public.people','public.inquiries','private.mutation_receipts']) expect((await db.query(`select * from ${table}`)).rows).toHaveLength(0);
    } finally { await db.exec('drop trigger fail_capture_audit on public.audit_entries; drop function private.fail_capture_audit()'); }
  });
  test('person corrections record old/new links and reject stale or cross-workspace edits', async () => {
    const first=await capture(); const second=await capture(member,{name:'Second Person',email:'second@example.test'});
    const foreign=await capture(outsider,{workspace:beta});
    await expect(userQuery(member,'select public.relink_inquiry_person($1,$2,$3,1)',[alpha,first.inquiry_id,foreign.person_id])).rejects.toThrow(/invalid person selection/);
    await userQuery(member,'select public.relink_inquiry_person($1,$2,$3,1)',[alpha,first.inquiry_id,second.person_id]);
    await expect(userQuery(member,'select public.relink_inquiry_person($1,$2,$3,1)',[alpha,first.inquiry_id,first.person_id])).rejects.toThrow(/conflict/);
    expect((await userQuery<{safe_details:unknown}>(owner,"select safe_details from public.audit_entries where action='inquiry_person_corrected'")).rows).toEqual([{safe_details:{old_person_id:first.person_id,new_person_id:second.person_id}}]);
  });
});

describe('phase 3 native workflow',()=>{
  async function seed(){return (await userQuery<{r:{inquiry_id:string;person_id:string}}>(member,'select public.capture_inquiry($1,$2,$3,$4,$5) r',[alpha,crypto.randomUUID(),'Alex Rivera','alex@example.test','Need a project proposal'])).rows[0].r;}
  async function save(kind:string,payload:object,id:string|null=null,version:number|null=null,actor=member,request=crypto.randomUUID(),workspace=alpha){return (await userQuery<{r:{id:string;version:number}}>(actor,'select public.save_native($1,$2,$3,$4,$5,$6) r',[workspace,request,kind,id,version,payload])).rows[0].r;}
  async function context(kind:string,id:string,actor=member){return (await userQuery<{r:any}>(actor,'select public.native_context($1,$2,$3) r',[alpha,kind,id])).rows[0].r;}
  async function search(term:string,page=0,filter:string|null=null,actor=member){return (await userQuery<{r:any}>(actor,'select public.search_workspace($1,$2,$3,$4) r',[alpha,term,page,filter])).rows[0].r;}
  const task=(id:string)=>({title:'Call Alex',inquiry_id:id,assignee_id:member,due_date:'2026-10-09',status:'open'});
  test('capture → assign → note → complete → close is visible to another member and export reconciles',async()=>{
    const inquiry=await seed();const t=await save('task',task(inquiry.inquiry_id));
    await save('note',{inquiry_id:inquiry.inquiry_id,body:'Asked for a Friday proposal'});
    await save('task',{...task(inquiry.inquiry_id),status:'completed',completion_note:'Proposal sent'},t.id,1);
    await save('inquiry',{status:'closed',disposition:'Proposal delivered'},inquiry.inquiry_id,1);
    const c=await context('inquiry',inquiry.inquiry_id,admin);
    expect(c.record.status).toBe('closed');expect(c.tasks[0]).toMatchObject({status:'completed',completed_by:member,completion_note:'Proposal sent',version:2});
    expect(c.notes).toHaveLength(1);expect(c.note_revisions).toHaveLength(1);expect(c.activities).toHaveLength(5);
    const exported=(await userQuery<{r:any}>(owner,'select public.export_workspace($1) r',[alpha])).rows[0].r;
    for(const table of ['people','inquiries','tasks','task_revisions','notes','note_revisions','activities','audit_entries'])expect(exported[table]).toHaveLength((await db.query(`select * from public.${table} where workspace_id=$1`,[alpha])).rows.length);
    expect(exported.tasks[0].inquiry_id).toBe(exported.inquiries[0].id);
    expect(Object.keys(exported)).not.toContain('mutation_receipts');expect(Object.keys(exported)).not.toContain('connection_credentials');
  });
  test('task owner and date are mandatory and foreign or revoked assignments fail',async()=>{
    const i=await seed();for(const invalid of [{due_date:null},{assignee_id:null},{assignee_id:outsider},{inquiry_id:crypto.randomUUID()}])await expect(save('task',{...task(i.inquiry_id),...invalid})).rejects.toThrow();
    await userQuery(owner,'select public.revoke_member($1,$2,1)',[alpha,member]);await expect(save('task',task(i.inquiry_id),null,null,owner)).rejects.toThrow(/active/);
    expect((await db.query('select * from public.tasks')).rows).toHaveLength(0);
  });
  test('completion needs a note and stale edits cannot overwrite the winning edit',async()=>{
    const i=await seed();const t=await save('task',task(i.inquiry_id));
    await expect(save('task',{...task(i.inquiry_id),status:'completed'},t.id,1)).rejects.toThrow(/completion note/);
    await save('task',{...task(i.inquiry_id),title:'Winning title'},t.id,1,admin);
    await expect(save('task',{...task(i.inquiry_id),title:'Stale title'},t.id,1)).rejects.toThrow(/conflict/);
    const c=await context('inquiry',i.inquiry_id);expect(c.tasks[0].title).toBe('Winning title');expect(c.activities).toHaveLength(3);
  });
  test('reopening retains past completion details in immutable task history',async()=>{
    const i=await seed();const payload=task(i.inquiry_id);const t=await save('task',payload);
    await save('task',{...payload,status:'completed',completion_note:'First follow-up done'},t.id,1);
    await save('task',payload,t.id,2,admin);
    const c=await context('inquiry',i.inquiry_id);expect(c.tasks[0].completion_note).toBeNull();expect(c.task_revisions).toHaveLength(3);
    expect(c.task_revisions[1].state).toMatchObject({completion_note:'First follow-up done',completed_by:member,status:'completed'});
    expect(c.task_revisions[2].edited_by).toBe(admin);
    await expect(userQuery(member,'delete from public.task_revisions')).rejects.toThrow(/permission denied/);
    expect((await userQuery(outsider,'select * from public.task_revisions')).rows).toHaveLength(0);
  });
  test('retry creates one task, changed payload conflicts and revoked replay is denied',async()=>{
    const i=await seed();const request=crypto.randomUUID();const payload=task(i.inquiry_id);const first=await save('task',payload,null,null,member,request);
    expect(await save('task',payload,null,null,member,request)).toEqual(first);
    await expect(save('task',{...payload,title:'Changed'},null,null,member,request)).rejects.toThrow(/request conflict/);
    await userQuery(owner,'select public.revoke_member($1,$2,1)',[alpha,member]);await expect(save('task',payload,null,null,member,request)).rejects.toThrow(/access_denied/);
    expect((await db.query('select * from public.tasks')).rows).toHaveLength(1);
  });
  test('closure requires outcome and completed follow-up or explicit explanation; reopening preserves open work',async()=>{
    const i=await seed();await expect(save('inquiry',{status:'closed'},i.inquiry_id,1)).rejects.toThrow(/disposition/);
    await expect(save('inquiry',{status:'closed',disposition:'Done'},i.inquiry_id,1)).rejects.toThrow(/follow-up/);
    const t=await save('task',task(i.inquiry_id));await save('inquiry',{status:'closed',disposition:'No longer needed',follow_up_waiver:'Customer cancelled'},i.inquiry_id,1);
    expect((await context('inquiry',i.inquiry_id)).tasks[0].status).toBe('open');
    await expect(save('task',task(i.inquiry_id),t.id,1)).rejects.toThrow(/reopen inquiry/);
    await save('inquiry',{status:'in_progress'},i.inquiry_id,2);const c=await context('inquiry',i.inquiry_id);expect(c.record.disposition).toBeNull();expect(c.record.follow_up_waiver).toBeNull();
  });
  test('note revisions preserve original author and each editor; stale edits and subject changes fail',async()=>{
    const i=await seed();const payload={inquiry_id:i.inquiry_id,body:'Original'};const n=await save('note',payload);
    await save('note',{...payload,body:'Correction'},n.id,1,admin);
    await expect(save('note',{...payload,body:'Stale'},n.id,1)).rejects.toThrow(/conflict/);
    await expect(save('note',{person_id:i.person_id,body:'Moved'},n.id,2)).rejects.toThrow(/subject cannot change/);
    await expect(save('note',{person_id:crypto.randomUUID(),body:'Foreign'})).rejects.toThrow(/invalid note subject/);
    const c=await context('person',i.person_id);expect(c.notes[0].author_id).toBe(member);expect(c.note_revisions.map((r:any)=>[r.body,r.edited_by])).toEqual([['Original',member],['Correction',admin]]);
  });
  test('person lead and company context remain linked without merging identities',async()=>{
    const i=await seed();const co=await save('company',{name:'Acme',domain:'ACME.TEST'});
    const payload={name:'Alex Rivera',email:'alex@example.test',phone:'555-0100',lead_status:'qualified',company_id:co.id};await save('person',payload,i.person_id,1);
    const c=await context('company',co.id);expect(c.people[0].lead_status).toBe('qualified');expect(c.inquiries[0].id).toBe(i.inquiry_id);
    const foreign=await save('company',{name:'Other'},null,null,outsider,crypto.randomUUID(),beta);
    await expect(save('person',{...payload,company_id:foreign.id},i.person_id,2)).rejects.toThrow(/invalid company/);
    expect((await db.query('select * from public.people')).rows).toHaveLength(1);
  });
  test('search is literal, paginated, filtered before paging, and workspace scoped',async()=>{
    for(let n=0;n<27;n++)await save('company',{name:`Sample ${String(n).padStart(2,'0')}`});await seed();
    await save('company',{name:'100%_exact'});await save('company',{name:'Sample foreign'},null,null,outsider,crypto.randomUUID(),beta);
    expect((await search('Sample',0,'company')).results).toHaveLength(25);const page=await search('Sample',1,'company');expect(page.total).toBe(27);expect(page.results).toHaveLength(2);
    expect((await search('%_')).results).toHaveLength(1);expect((await search("' OR 1=1 --")).total).toBe(0);expect((await search('Alex',0,'company')).total).toBe(0);
    expect((await search('Alex',0,'person')).results[0].title).toBe('Alex Rivera');
    const list=(await userQuery<{r:any}>(member,"select public.list_native($1,'company',1) r",[alpha])).rows[0].r;expect(list.total).toBe(28);expect(list.rows).toHaveLength(3);
    await expect(search('Sample',0,null,outsider)).rejects.toThrow(/access_denied/);
  });
  test('all new reads and writes reject outsiders; export is administrator-only',async()=>{
    const i=await seed();await expect(context('inquiry',i.inquiry_id,outsider)).rejects.toThrow(/access_denied/);
    await expect(save('company',{name:'Forged'},null,null,outsider)).rejects.toThrow(/access_denied/);
    for(const actor of [member,outsider])await expect(userQuery(actor,'select public.export_workspace($1)',[alpha])).rejects.toThrow(/access_denied/);
    await expect(userQuery(null,'select public.export_workspace($1)',[alpha])).rejects.toThrow(/permission denied/);
    await userQuery(owner,'select public.revoke_member($1,$2,1)',[alpha,admin]);await expect(userQuery(admin,'select public.export_workspace($1)',[alpha])).rejects.toThrow(/access_denied/);
    await expect(userQuery(outsider,"select public.list_native($1,'task')",[alpha])).rejects.toThrow(/access_denied/);
  });
  test('audit failure rolls back note, revision and retry receipt together',async()=>{
    const i=await seed();const request=crypto.randomUUID();await db.exec("create function private.fail_native_audit() returns trigger language plpgsql as $$ begin raise exception 'injected audit failure'; end $$; create trigger fail_native_audit before insert on public.audit_entries for each row execute function private.fail_native_audit();");
    try{await expect(save('note',{inquiry_id:i.inquiry_id,body:'Rollback'},null,null,member,request)).rejects.toThrow(/injected/);for(const table of ['notes','note_revisions'])expect((await db.query(`select * from public.${table}`)).rows).toHaveLength(0);expect((await db.query('select * from private.mutation_receipts where request_id=$1',[request])).rows).toHaveLength(0);}
    finally{await db.exec('drop trigger fail_native_audit on public.audit_entries; drop function private.fail_native_audit()');}
  });
});
