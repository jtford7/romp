import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { DB, Transaction } from '../server/connectors/store';
import { importVaultKey, openTokens, sealTokens } from '../server/security/token-vault';
import { createBackup, openArchive, reconcile, recordRun, restoreBackup, sealArchive, schemaFingerprint } from '../server/ops/backup';
import { assertCompatibleSchema, checkAndNotify, evaluate, healthStatus, syncAlerts, webhookNotifier } from '../server/ops/health';

const owner='00000000-0000-4000-8000-000000000001',member='00000000-0000-4000-8000-000000000003',outsider='00000000-0000-4000-8000-000000000002';
const migrations=new URL('../supabase/migrations/',import.meta.url);
const files=readdirSync(migrations).filter(f=>f.endsWith('.sql')).sort();
// The release before Phase 5's operations migration: the rollback target these tests exercise.
const beforeOps=files.indexOf('202610100008_operations.sql');
// The same minimal Supabase identity surface used by the other database suites.
async function database(upTo=files.length){
 const db=new PGlite();
 await db.exec(`create role anon;create role authenticated;create schema auth;create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,raw_user_meta_data jsonb default '{}');create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;grant usage on schema public,auth to anon,authenticated;grant execute on function auth.uid() to anon,authenticated;`);
 for(const file of files.slice(0,upTo))await db.exec(readFileSync(new URL(file,migrations),'utf8'));
 const tx:Transaction=work=>db.transaction(t=>work(t as DB));
 return {db,tx};
}
async function as<T>(db:PGlite,user:string,sql:string,params:unknown[]=[]){await db.query("select set_config('request.jwt.claim.sub',$1,false)",[user]);await db.exec('set role authenticated');try{return await db.query<T>(sql,params);}finally{await db.exec('reset role');}}
const key=()=>crypto.getRandomValues(new Uint8Array(32));

// Realistic workspace: native workflow, a revoked assignee, a connection with sealed credentials and imported context.
async function populate(db:PGlite,vault:Map<string,CryptoKey>){
 for(const [id,email] of [[owner,'owner@example.test'],[member,'member@example.test'],[outsider,'other@example.test']])await db.query('insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())',[id,email]);
 const w=(await as<{id:string}>(db,owner,"select public.create_workspace('Alpha') id")).rows[0].id;
 const code=(await as<{c:string}>(db,owner,"select public.create_invitation($1,'member@example.test','member') c",[w])).rows[0].c;
 await as(db,member,'select public.accept_invitation($1)',[code]);
 const inquiry=(await as<{r:{inquiry_id:string}}>(db,member,'select public.capture_inquiry($1,$2,$3,$4,$5) r',[w,crypto.randomUUID(),'Alex Rivera','alex@example.test','Need a proposal'])).rows[0].r;
 await as(db,owner,'select public.save_native($1,$2,$3,$4,$5,$6)',[w,crypto.randomUUID(),'task',null,null,{title:'Call Alex',inquiry_id:inquiry.inquiry_id,assignee_id:member,due_date:'2026-10-09',status:'open'}]);
 await as(db,member,'select public.save_native($1,$2,$3,$4,$5,$6)',[w,crypto.randomUUID(),'note',null,null,{inquiry_id:inquiry.inquiry_id,body:'Prefers Friday — “quoted” text, emoji 🦦 and \\ backslash'}]);
 // The task's assignee is later revoked: restore must keep this history even though new inserts would be rejected.
 await as(db,owner,'select public.revoke_member($1,$2,1)',[w,member]);
 const connection=(await db.query<{id:string}>("insert into public.connections(workspace_id,provider,adapter_version,connected_by,status,last_successful_sync) values($1,'gmail','1',$2,'connected',now()) returning id",[w,owner])).rows[0].id;
 const sealed=await sealTokens({accessToken:'access',refreshToken:'refresh',expiresAt:new Date(Date.now()+3600000).toISOString()},{workspaceId:w,connectionId:connection},'v1',vault);
 await db.query("insert into private.connection_credentials(connection_id,encrypted_tokens,key_version,external_account_id,granted_scopes,selection,sharing_confirmed_at) values($1,$2,'v1','google-sub',$3,$4,now())",[connection,Buffer.from(sealed.sealed),['https://www.googleapis.com/auth/gmail.readonly'],JSON.stringify({connector:'gmail',labelId:'INBOX',from:'2026-09-01T00:00:00Z',until:'2026-10-01T00:00:00Z'})]);
 const source=(await db.query<{id:string}>("insert into public.source_objects(workspace_id,connection_id,object_type,source_id,source_time,content_hash) values($1,$2,'message','[\"google-sub\",\"m1\"]','2026-10-07T12:00:00.123456Z','abc') returning id",[w,connection])).rows[0].id;
 await db.query("insert into public.message_contexts(workspace_id,source_object_id,state,thread_id,label_ids,subject,recipient_to,snippet) values($1,$2,'active','t1',$3,'Hello',$4,'Preview')",[w,source,['INBOX','IMPORTANT'],['a@example.test']]);
 await db.query("insert into private.sync_jobs(connection_id,status) values($1,'succeeded')",[connection]);
 return {w,connection};
}

describe('backup and restore',()=>{
 let source:Awaited<ReturnType<typeof database>>,vault:Map<string,CryptoKey>,seeded:{w:string;connection:string};
 beforeEach(async()=>{source=await database();vault=new Map([['v1',await importVaultKey(key())]]);seeded=await populate(source.db,vault);},60000);

 test('encrypted backup restores into an isolated database and reconciles every table, history and credential',async()=>{
  const k=key();const archive=await createBackup(source.tx);
  expect(archive.manifest.tables.map(t=>t.name)).toEqual(expect.arrayContaining(['public.activities','public.audit_entries','public.tasks','public.task_revisions','private.connection_credentials','private.invitations']));
  // Parents precede children.
  const names=archive.manifest.tables.map(t=>t.name);expect(names.indexOf('public.workspaces')).toBeLessThan(names.indexOf('public.memberships'));expect(names.indexOf('public.inquiries')).toBeLessThan(names.indexOf('public.tasks'));
  const file=sealArchive(archive,k);
  expect(file.includes(Buffer.from('Alex Rivera'))).toBe(false);
  const opened=openArchive(file,k);
  const target=await database();
  const {rowTotal}=await restoreBackup(target.tx,opened,{createIdentityStubs:true});
  expect(rowTotal).toBe(archive.manifest.tables.reduce((s,t)=>s+t.rowCount,0));
  expect(await target.tx(db=>reconcile(db,opened))).toEqual([]);
  // Records behave normally after restore: RLS, history ordering and the revoked member's denial.
  const tasks=(await as<{assignee_id:string;title:string}>(target.db,owner,'select assignee_id,title from public.tasks')).rows;expect(tasks).toEqual([{assignee_id:member,title:'Call Alex'}]);
  expect((await as(target.db,member,'select * from public.inquiries')).rows).toHaveLength(0);
  expect((await as(target.db,outsider,'select * from public.activities')).rows).toHaveLength(0);
  const note=(await as<{body:string}>(target.db,owner,'select body from public.notes')).rows[0].body;expect(note).toContain('🦦 and \\ backslash');
  expect((await target.db.query<{label_ids:string[];source_time:Date}>('select label_ids,source_time from public.message_contexts m join public.source_objects s on s.id=m.source_object_id')).rows[0]).toMatchObject({label_ids:['INBOX','IMPORTANT']});
  const exported=(await as<{r:Record<string,unknown[]>}>(target.db,owner,'select public.export_workspace($1) r',[seeded.w])).rows[0].r;
  const original=(await as<{r:Record<string,unknown[]>}>(source.db,owner,'select public.export_workspace($1) r',[seeded.w])).rows[0].r;
  delete exported.exported_at;delete original.exported_at;expect(exported).toEqual(original);
  // The vault key is never in the backup, but with it the restored credential still opens.
  const cred=(await target.db.query<{encrypted_tokens:Uint8Array}>('select encrypted_tokens from private.connection_credentials')).rows[0];
  expect((await openTokens({keyVersion:'v1',sealed:new Uint8Array(cred.encrypted_tokens)},{workspaceId:seeded.w,connectionId:seeded.connection},vault)).refreshToken).toBe('refresh');
  // Ordinary writes still enforce triggers after restore.
  await expect(as(target.db,owner,'select public.save_native($1,$2,$3,$4,$5,$6)',[seeded.w,crypto.randomUUID(),'task',null,null,{title:'Again',inquiry_id:(await target.db.query<{id:string}>('select id from public.inquiries')).rows[0].id,assignee_id:member,due_date:'2026-10-09',status:'open'}])).rejects.toThrow();
 },60000);

 test('damaged archives, wrong keys and altered contents are rejected before any restore',async()=>{
  const k=key();const file=sealArchive(await createBackup(source.tx),k);
  expect(()=>openArchive(file,key())).toThrow(/damaged or the key is wrong/);
  const flipped=Buffer.from(file);flipped[flipped.length-40]^=1;expect(()=>openArchive(flipped,k)).toThrow(/damaged/);
  expect(()=>openArchive(Buffer.from('not a backup at all, definitely not'),k)).toThrow(/Not a Romp backup/);
  const archive=openArchive(file,k);archive.rows['public.notes'][0]=archive.rows['public.notes'][0].replace('Friday','Monday');
  expect(()=>openArchive(sealArchive(archive,k),k)).toThrow(/public.notes/);
 },60000);

 test('restore refuses a non-empty target, a different schema and missing sign-in identities',async()=>{
  const archive=await createBackup(source.tx);
  const busy=await database();await busy.db.query("insert into auth.users(id,email) values($1,'x@example.test')",[owner]);await as(busy.db,owner,"select public.create_workspace('Existing')");
  await expect(restoreBackup(busy.tx,archive,{createIdentityStubs:true})).rejects.toThrow(/must be empty/);
  const older=await database(beforeOps);
  await expect(restoreBackup(older.tx,archive,{createIdentityStubs:true})).rejects.toThrow(/Target schema differs/);
  const clean=await database();
  await expect(restoreBackup(clean.tx,archive)).rejects.toThrow(/2 signed-in user identities are missing/);
  // Each failed restore rolled back completely.
  expect((await clean.db.query('select * from public.workspaces')).rows).toHaveLength(0);
  expect((await busy.db.query('select * from public.workspaces')).rows).toHaveLength(1);
 },60000);

 test('database rollback: a pre-migration backup restores onto the previous schema release',async()=>{
  // Source and target both stop before the newest migration, as a rollback target would.
  const previous=await database(beforeOps);const v=new Map([['v1',await importVaultKey(key())]]);await populate(previous.db,v);
  const archive=await createBackup(previous.tx);
  const target=await database(beforeOps);
  await restoreBackup(target.tx,archive,{createIdentityStubs:true});
  expect(await target.tx(db=>reconcile(db,archive))).toEqual([]);
  expect(await target.tx(schemaFingerprint)).toBe(archive.manifest.schemaFingerprint);
  expect(await source.tx(schemaFingerprint)).not.toBe(archive.manifest.schemaFingerprint);
 },60000);

 test('the backup is one consistent snapshot',async()=>{
  const spy=vi.fn();const tx:Transaction=work=>source.db.transaction(t=>work({query:async(sql:string,params?:unknown[])=>{spy(sql);return t.query(sql,params);}} as DB));
  await createBackup(tx);expect(spy.mock.calls[0][0]).toMatch(/repeatable read, read only/);
 },60000);
});

describe('monitoring and alerts',()=>{
 let ops:Awaited<ReturnType<typeof database>>;
 beforeEach(async()=>{ops=await database();},60000);
 test('alerts cover backups, restore drills, failed/stale connections, worker backlog and database size',async()=>{
  expect((await ops.tx(db=>evaluate(db))).map(a=>[a.key,a.severity])).toEqual([['backup.overdue','critical'],['restore.drill_overdue','warning']]);
  await recordRun(ops.tx,'backup','succeeded','x',null,0,null);await recordRun(ops.tx,'restore_drill','succeeded','x',null,0,null);
  expect(await ops.tx(db=>evaluate(db))).toEqual([]);
  await ops.db.query("update private.backup_runs set recorded_at=now()-interval '30 hours' where kind='backup'");
  expect(await ops.tx(db=>evaluate(db))).toEqual([expect.objectContaining({key:'backup.overdue',severity:'warning'})]);
  await ops.db.query("update private.backup_runs set recorded_at=now()");
  const v=new Map([['v1',await importVaultKey(key())]]);const {connection}=await populate(ops.db,v);
  await ops.db.query("update public.connections set last_successful_sync=now()-interval '3 hours' where id=$1",[connection]);
  await ops.db.query("insert into private.sync_jobs(connection_id,status,next_run_at) values($1,'pending',now()-interval '20 minutes')",[connection]);
  const alerts=await ops.tx(db=>evaluate(db,{backupWarnHours:26,backupCriticalHours:72,drillDays:35,backlogMinutes:15,staleHours:2,databaseBytes:1}));
  expect(alerts.map(a=>a.key).sort()).toEqual(['connections.stale','database.size','worker.backlog']);
  expect(healthStatus(alerts)).toBe('critical');
  // No workspace names, emails or provider text leak into alerts.
  expect(JSON.stringify(alerts)).not.toMatch(/Alpha|example\.test|Alex|google/i);
  await ops.db.query("update public.connections set status='suspended' where id=$1",[connection]);
  expect((await ops.tx(db=>evaluate(db))).map(a=>a.key)).toContain('connections.suspended');
 },60000);
 test('notifications are sent on state change only and survive restarts through stored state',async()=>{
  const sent:string[]=[];const notify=async(t:string)=>{sent.push(t);};
  await checkAndNotify(ops.tx,notify);await checkAndNotify(ops.tx,notify);
  expect(sent).toEqual(['CRITICAL: No successful backup has been recorded.','WARNING: No restore drill has been recorded.']);
  await recordRun(ops.tx,'backup','succeeded','x',null,0,null);
  await checkAndNotify(ops.tx,notify);expect(sent.slice(2)).toEqual(['RESOLVED: backup.overdue']);
  await ops.db.query("update private.backup_runs set recorded_at=now()-interval '30 hours'");
  expect((await syncAlerts(ops.tx,await ops.tx(db=>evaluate(db)))).raised.map(a=>a.key)).toEqual(['backup.overdue']);
 },60000);
 test('webhook notifier posts text only and tolerates delivery failure',async()=>{
  const log=vi.spyOn(console,'log').mockImplementation(()=>{});const err=vi.spyOn(console,'error').mockImplementation(()=>{});
  const fetcher=vi.fn().mockResolvedValue(new Response('ok'));await webhookNotifier('https://alerts.example.test/hook',fetcher)('WARNING: test');
  expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({text:'WARNING: test'});
  await webhookNotifier('https://alerts.example.test/hook',vi.fn().mockRejectedValue(new Error('down')))('x');expect(err).toHaveBeenCalledWith('[romp alert] Notification delivery failed.');
  log.mockRestore();err.mockRestore();
 });
 test('the server refuses to start on a database missing its migrations; the previous release accepts the new schema',async()=>{
  await expect(ops.tx(assertCompatibleSchema)).resolves.toBeUndefined();
  const older=await database(beforeOps);
  await expect(older.tx(assertCompatibleSchema)).rejects.toThrow(/private.backup_runs.*workspace_setup/);
 },60000);
});

describe('administrator setup status',()=>{
 test('reports onboarding progress to administrators only',async()=>{
  const {db}=await database();const v=new Map([['v1',await importVaultKey(key())]]);const {w}=await populate(db,v);
  const status=(await as<{r:Record<string,unknown>}>(db,owner,'select public.workspace_setup($1) r',[w])).rows[0].r;
  expect(status).toMatchObject({active_members:1,pending_invitations:0,connections:1,synced_connections:1,inquiries:1,tasks:1,exported:false});
  await as(db,owner,'select public.record_workspace_export($1)',[w]);
  expect((await as<{r:{exported:boolean}}>(db,owner,'select public.workspace_setup($1) r',[w])).rows[0].r.exported).toBe(true);
  await as(db,owner,"select public.create_invitation($1,'next@example.test','member')",[w]);
  expect((await as<{r:{pending_invitations:number}}>(db,owner,'select public.workspace_setup($1) r',[w])).rows[0].r.pending_invitations).toBe(1);
  await expect(as(db,member,'select public.workspace_setup($1)',[w])).rejects.toThrow(/access_denied/);
  await expect(as(db,outsider,'select public.record_workspace_export($1)',[w])).rejects.toThrow(/access_denied/);
  expect((await db.query("select action from public.audit_entries where action='workspace_exported'")).rows).toHaveLength(1);
 },60000);
});
