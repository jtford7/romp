import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { OAuth2Client } from 'google-auth-library';
import type { DB, Transaction } from '../server/connectors/store';
import { enqueue } from '../server/connectors/store';
import { ConnectionsService } from '../server/connectors/service';
import { CalendarAdapter, GmailAdapter, googleGet } from '../server/connectors/google';
import type { Selection } from '../server/connectors/contract';
import { runOne } from '../server/connectors/worker';
import { importVaultKey, sealTokens } from '../server/security/token-vault';
import { buildLedger, effectiveSelection, nativeLedger, sourceSnapshot, toCsv } from '../server/qualify/ledger';

// Rehearsal of PRODUCT-SPEC "Representative qualification scenario" with a scripted Google source.
// It proves the procedure and the ledger; it is not a substitute for the live-account run in phase-6/README.md.
const alphaAdmin='00000000-0000-4000-8000-0000000000a1',alphaMember='00000000-0000-4000-8000-0000000000a2',betaAdmin='00000000-0000-4000-8000-0000000000b1';
const session='00000000-0000-4000-8000-000000000099';
let db:PGlite,tx:Transaction,service:ConnectionsService,alpha:string,beta:string;
type FakeEvent={id:string;etag:string;updated:string;status:string;summary:string;start:Record<string,string>;end:Record<string,string>;recurringEventId?:string};
const calendar=new Map<string,FakeEvent>();
const mailbox=new Map<string,{id:string;internalDate:string;labelIds:string[];subject:string}>();
const ago=(hours:number)=>new Date(Date.now()-hours*3600000).toISOString();
let etag=0;
function putEvent(id:string,change:Partial<FakeEvent>,updated=new Date().toISOString()){const old=calendar.get(id);calendar.set(id,{id,status:'confirmed',summary:'Event',start:{dateTime:'2026-10-20T15:00:00-05:00',timeZone:'America/Chicago'},end:{dateTime:'2026-10-20T16:00:00-05:00',timeZone:'America/Chicago'},...old,...change,etag:`"${++etag}"`,updated});}
const json=(data:unknown)=>new Response(JSON.stringify(data),{status:200});
async function fakeGoogle(input:URL|string){
 const url=new URL(String(input));const p=url.pathname;
 if(p.endsWith('/calendarList'))return json({items:[{id:'team@group.calendar.google.com',summary:'Team',timeZone:'America/Chicago',accessRole:'reader'}]});
 if(p.includes('/calendars/')&&p.endsWith('/events'))return json({timeZone:'America/Chicago',items:[...calendar.values()]});
 if(p.endsWith('/profile'))return json({historyId:'100'});
 if(p.endsWith('/messages'))return json({messages:[...mailbox.values()].filter(m=>m.labelIds.includes(url.searchParams.get('labelIds')!)).map(m=>({id:m.id}))});
 const m=mailbox.get(decodeURIComponent(p.split('/').pop()!));
 if(p.includes('/messages/')&&m)return json({id:m.id,threadId:`t-${m.id}`,historyId:'101',internalDate:String(Date.parse(m.internalDate)),labelIds:m.labelIds,snippet:'Short preview',payload:{headers:[{name:'From',value:'Sam <sam@example.test>'},{name:'Subject',value:m.subject}]}});
 return new Response('{}',{status:404});
}
const calendarSelection:Selection={connector:'google-calendar',calendarIds:['team@group.calendar.google.com'],from:'2026-09-01T00:00:00Z',until:'2027-03-01T00:00:00Z'};
const gmailSelection:Selection={connector:'gmail',labelId:'INBOX',from:ago(24*30),until:new Date().toISOString()};
async function as<T>(user:string,sql:string,params:unknown[]=[]){await db.query("select set_config('request.jwt.claim.sub',$1,false)",[user]);await db.exec('set role authenticated');try{return await db.query<T>(sql,params);}finally{await db.exec('reset role');}}
async function drain(){for(let i=0;i<50;i++)if(!await runOne(service))return;throw new Error('worker did not settle');}
async function authorize(connection:string,workspace:string,accountId:string){
 const sealed=await sealTokens({accessToken:'access',refreshToken:'refresh',expiresAt:ago(-1)},{workspaceId:workspace,connectionId:connection},'v1',service.config.keys);
 await db.query("insert into private.connection_credentials(connection_id,encrypted_tokens,key_version,external_account_id,granted_scopes) values($1,$2,'v1',$3,'{}') on conflict(connection_id) do update set encrypted_tokens=excluded.encrypted_tokens",[connection,Buffer.from(sealed.sealed),accountId]);
 await db.query("update public.connections set status='pending' where id=$1",[connection]);
}
async function ledger(connection:string,selection:Selection,account='mailbox'){
 const get=googleGet('access');const adapter=selection.connector==='gmail'?new GmailAdapter(get,account):new CalendarAdapter(get);
 return tx(d=>sourceSnapshot(adapter,connection,effectiveSelection(selection)).then(s=>buildLedger(d,connection,s)));
}

beforeAll(async()=>{
 db=new PGlite();
 await db.exec(`create role anon;create role authenticated;create schema auth;create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,raw_user_meta_data jsonb default '{}');create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;grant usage on schema public,auth to anon,authenticated;grant execute on function auth.uid() to anon,authenticated;`);
 const dir=new URL('../supabase/migrations/',import.meta.url);for(const f of readdirSync(dir).filter(f=>f.endsWith('.sql')).sort())await db.exec(readFileSync(new URL(f,dir),'utf8'));
 tx=work=>db.transaction(t=>work(t as DB));
 service=new ConnectionsService(tx,{clientId:'client',clientSecret:'secret',redirectUri:'http://127.0.0.1:5173/connect-callback.html',keyVersion:'v1',keys:new Map([['v1',await importVaultKey(crypto.getRandomValues(new Uint8Array(32)))]]),enabled:['gmail','google-calendar']});
 for(const [id,email] of [[alphaAdmin,'admin@alpha.test'],[alphaMember,'member@alpha.test'],[betaAdmin,'admin@beta.test']])await db.query('insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())',[id,email]);
 alpha=(await as<{id:string}>(alphaAdmin,"select public.create_workspace('Alpha') id")).rows[0].id;
 beta=(await as<{id:string}>(betaAdmin,"select public.create_workspace('Beta') id")).rows[0].id;
 const code=(await as<{c:string}>(alphaAdmin,"select public.create_invitation($1,'member@alpha.test','member') c",[alpha])).rows[0].c;
 await as(alphaMember,'select public.accept_invitation($1)',[code]);
 vi.stubGlobal('fetch',fakeGoogle);
},60000);
afterAll(async()=>{vi.unstubAllGlobals();await db.close();});

test('representative scenario reconciles every source record through change, loss, interruption, disconnect and reconnect',async()=>{
 const actor={userId:alphaAdmin,sessionId:session};
 // 2. Authorize Calendar, choose a calendar and range, confirm workspace-wide sharing.
 const cal=crypto.randomUUID();
 await db.query("insert into public.connections(id,workspace_id,provider,adapter_version,connected_by,status) values($1,$2,'google-calendar','1',$3,'pending')",[cal,alpha,alphaAdmin]);
 await authorize(cal,alpha,'calendar-account');
 putEvent('e1',{summary:'Kickoff'},ago(24));putEvent('e2',{summary:'Weekly 1',recurringEventId:'weekly'},ago(24));putEvent('e3',{summary:'Offsite',start:{date:'2026-11-02'},end:{date:'2026-11-03'}},ago(24));
 await service.confirm(alpha,actor,cal,calendarSelection,true);await drain();
 let l=await ledger(cal,calendarSelection);
 expect(l.summary).toMatchObject({sourceRecords:3,reconciled:3,missing:0,extra:0,duplicates:0,passed:true});
 // 3. Source ID, original time zone and import time survive.
 const e1=(await as<{id:string;original_start_zone:string;source_id:string;created_at:string}>(alphaMember,"select a.id,a.original_start_zone,s.source_id,s.created_at from public.appointments a join public.source_objects s on s.id=a.source_object_id where a.title='Kickoff'")).rows[0];
 expect(e1).toMatchObject({original_start_zone:'America/Chicago',source_id:JSON.stringify(['team@group.calendar.google.com','e1'])});
 // Reschedule: pending until the next sync, then the same appointment changes.
 putEvent('e1',{start:{dateTime:'2026-10-21T15:00:00-05:00',timeZone:'America/Chicago'},end:{dateTime:'2026-10-21T16:00:00-05:00',timeZone:'America/Chicago'}});
 l=await ledger(cal,calendarSelection);expect(l.summary).toMatchObject({pending:1,passed:false});
 await tx(d=>enqueue(d,cal));await drain();
 l=await ledger(cal,calendarSelection);expect(l.summary.passed).toBe(true);
 const moved=(await db.query<{id:string;start_at:Date}>("select id,start_at from public.appointments where title='Kickoff'")).rows;
 expect(moved).toHaveLength(1);expect(moved[0].id).toBe(e1.id);expect(moved[0].start_at.toISOString()).toBe('2026-10-21T20:00:00.000Z');
 // Cancellation keeps the linked appointment and its history.
 putEvent('e2',{status:'cancelled'});await tx(d=>enqueue(d,cal));await drain();
 expect((await db.query<{status:string}>("select status from public.appointments where title='Weekly 1'")).rows).toEqual([{status:'cancelled'}]);
 expect((await ledger(cal,calendarSelection)).summary).toMatchObject({sourceRecords:2,passed:true});
 // Missed delivery: a record changed before the last sync is absent → FAIL, then reconciliation recovers it.
 putEvent('e4',{summary:'Backdated'},ago(48));
 l=await ledger(cal,calendarSelection);expect(l.summary).toMatchObject({missing:1,passed:false});expect(l.rows.find(r=>r.status==='missing')?.sourceKey).toContain('e4');
 // Interrupted worker: a claimed page is abandoned, its lease expires, and the retry completes it.
 await tx(d=>enqueue(d,cal,true));
 await db.query("update private.sync_jobs set status='processing',lease_token=gen_random_uuid(),lease_expires_at=now()-interval '1 minute' where status='pending'");
 await drain();
 expect((await ledger(cal,calendarSelection)).summary).toMatchObject({sourceRecords:3,reconciled:3,passed:true});
 // Repeated full reconciliations do not duplicate anything.
 const before=(await db.query<{n:number}>('select count(*)::int n from public.source_objects')).rows[0].n;
 for(let i=0;i<2;i++){await tx(d=>enqueue(d,cal,true));await drain();}
 expect((await db.query<{n:number}>('select count(*)::int n from public.source_objects')).rows[0].n).toBe(before);

 // 4. Native workflow by a member; another member sees the same history.
 const inquiry=(await as<{r:{inquiry_id:string}}>(alphaMember,'select public.capture_inquiry($1,$2,$3,$4,$5) r',[alpha,crypto.randomUUID(),'Sam Lee','sam@example.test','Asked about onboarding'])).rows[0].r.inquiry_id;
 const task=(await as<{r:{id:string}}>(alphaAdmin,'select public.save_native($1,$2,$3,$4,$5,$6) r',[alpha,crypto.randomUUID(),'task',null,null,{title:'Call Sam',inquiry_id:inquiry,assignee_id:alphaMember,due_date:'2026-10-21',status:'open'}])).rows[0].r.id;
 let native=await tx(d=>nativeLedger(d,alpha));expect(native.summary).toMatchObject({inquiries:1,withoutPerson:0,withoutFollowUp:0,openTasks:1,ownerDateCoverage:1});
 await as(alphaMember,'select public.save_native($1,$2,$3,$4,$5,$6)',[alpha,crypto.randomUUID(),'note',null,null,{inquiry_id:inquiry,body:'Wants a Tuesday call'}]);
 await as(alphaMember,'select public.save_native($1,$2,$3,$4,$5,$6)',[alpha,crypto.randomUUID(),'task',task,1,{title:'Call Sam',inquiry_id:inquiry,assignee_id:alphaMember,due_date:'2026-10-21',status:'completed',completion_note:'Called; demo booked'}]);
 const history=(await as<{r:{activities:{event_type:string}[]}}>(alphaAdmin,'select public.native_context($1,$2,$3) r',[alpha,'inquiry',inquiry])).rows[0].r.activities.map(a=>a.event_type);
 expect(history).toEqual(expect.arrayContaining(['inquiry_captured','task_created','note_added','task_completed']));
 native=await tx(d=>nativeLedger(d,alpha));expect(native.rows[0]).toMatchObject({completedWithNote:1,openTasks:0});
 // 7. Gmail context enters the shared feed without creating inquiries.
 const mail=crypto.randomUUID();
 await db.query("insert into public.connections(id,workspace_id,provider,adapter_version,connected_by,status) values($1,$2,'gmail','1',$3,'pending')",[mail,alpha,alphaAdmin]);
 await authorize(mail,alpha,'mailbox');
 mailbox.set('m1',{id:'m1',internalDate:ago(2),labelIds:['INBOX'],subject:'Selected test message'});mailbox.set('m2',{id:'m2',internalDate:ago(2),labelIds:['OTHER'],subject:'Not selected'});
 vi.stubGlobal('fetch',async(input:URL|string)=>new URL(String(input)).pathname.endsWith('/labels')?json({labels:[{id:'INBOX',name:'Inbox'}]}):fakeGoogle(input));
 await service.confirm(alpha,actor,mail,gmailSelection,true);await drain();
 expect((await ledger(mail,gmailSelection)).summary).toMatchObject({sourceRecords:1,reconciled:1,passed:true});
 expect((await db.query('select subject from public.message_contexts')).rows).toEqual([{subject:'Selected test message'}]);
 expect((await db.query<{n:number}>('select count(*)::int n from public.inquiries')).rows[0].n).toBe(1);

 // 5. Beta cannot see Alpha's imported or native data even with known IDs; a revoked member loses access.
 for(const sql of ['select * from public.appointments where id=$1','select * from public.source_objects where id in (select source_object_id from public.appointments where id=$1)'])expect((await as(betaAdmin,sql,[e1.id])).rows).toHaveLength(0);
 await expect(as(betaAdmin,'select public.native_context($1,$2,$3)',[alpha,'inquiry',inquiry])).rejects.toThrow(/access_denied/);
 await expect(as(betaAdmin,'select public.export_workspace($1)',[alpha])).rejects.toThrow(/access_denied/);
 const betaExport=(await as<{r:Record<string,unknown[]>}>(betaAdmin,'select public.export_workspace($1) r',[beta])).rows[0].r;
 for(const table of ['appointments','message_contexts','source_objects','inquiries','tasks','connections'])expect(betaExport[table]).toEqual([]);
 await as(alphaAdmin,'select public.revoke_member($1,$2,$3)',[alpha,alphaMember,(await db.query<{version:number}>('select version from public.memberships where user_id=$1',[alphaMember])).rows[0].version]);
 expect((await as(alphaMember,'select * from public.appointments')).rows).toHaveLength(0);
 await expect(as(alphaMember,'select public.capture_inquiry($1,$2,$3,$4,$5)',[alpha,crypto.randomUUID(),'X','x@example.test','Y'])).rejects.toThrow(/access_denied/);

 // 6. Disconnect stops future jobs and keeps context (the chosen retention option); reconnect restores without duplicates.
 vi.spyOn(OAuth2Client.prototype,'revokeToken').mockResolvedValue({} as never);
 expect(await service.disconnect(alpha,actor,cal,false)).toEqual({revoked:true});
 await tx(d=>enqueue(d,cal,true));expect(await runOne(service)).toBe(false);
 expect((await db.query<{n:number}>("select count(*)::int n from public.appointments a join public.source_objects s on s.id=a.source_object_id where s.connection_id=$1",[cal])).rows[0].n).toBe(4);
 putEvent('e5',{summary:'Added while disconnected'},ago(1));
 const ids=(await db.query<{id:string}>('select id from public.appointments order by id')).rows.map(r=>r.id);
 await authorize(cal,alpha,'calendar-account');
 vi.stubGlobal('fetch',fakeGoogle);
 await service.confirm(alpha,actor,cal,calendarSelection,true);await drain();
 l=await ledger(cal,calendarSelection);
 expect(l.summary).toMatchObject({sourceRecords:4,reconciled:4,missing:0,extra:0,duplicates:0,passed:true});
 const after=(await db.query<{id:string}>('select id from public.appointments order by id')).rows.map(r=>r.id);
 expect(after).toHaveLength(ids.length+1);expect(after).toEqual(expect.arrayContaining(ids));
 // The exported ledger is spreadsheet-safe.
 expect(toCsv(l.rows).split('\n')[0]).toBe('sourceKey,rompId,objectType,status,sourceTime,receivedAt,updatedAt,syncDelaySeconds,identityLinked');
},120000);

test('ledger flags extra and duplicate records and CSV cells cannot run as formulas',async()=>{
 const csv=toCsv([{a:'=HYPERLINK("x")',b:'plain',c:null,d:'with,comma'}]);
 expect(csv).toBe(`a,b,c,d\n"'=HYPERLINK(""x"")",plain,,"with,comma"\n`);
 const conn=(await db.query<{id:string}>("select id from public.connections where provider='google-calendar'")).rows[0].id;
 // A record still active in Romp but gone from the source is "extra".
 calendar.delete('e3');
 const l=await ledger(conn,calendarSelection);
 expect(l.summary).toMatchObject({extra:1,passed:false});expect(l.rows.find(r=>r.status==='extra')?.sourceKey).toContain('e3');
 // A second connection importing the same source records into the same workspace counts as duplicates.
 const twin=crypto.randomUUID();
 await db.query("insert into public.connections(id,workspace_id,provider,adapter_version,connected_by,status) values($1,$2,'google-calendar','1',$3,'connected')",[twin,alpha,alphaAdmin]);
 await db.query("insert into public.source_objects(workspace_id,connection_id,object_type,source_id) select workspace_id,$1,object_type,source_id from public.source_objects where connection_id=$2 and not removed",[twin,conn]);
 expect((await ledger(conn,calendarSelection)).summary.duplicates).toBeGreaterThan(0);
},60000);
