import { createHash, randomUUID } from 'node:crypto';
import type { Selection, SourceChange } from './contract.ts';
import { sourceObjectKey } from './contract.ts';
export interface DB {
 query<T extends Record<string,unknown> = Record<string,unknown>>(sql:string,params?:unknown[]):Promise<{rows:T[]}>;
}
export type Transaction = <T>(work:(db:DB)=>Promise<T>)=>Promise<T>;
export type Actor={userId:string;sessionId:string};
export async function requireAdmin(db:DB,workspace:string,actor:Actor) {
 const result=await db.query("select user_id from public.memberships where workspace_id=$1 and user_id=$2 and status='active' and role in ('owner','admin') for share",[workspace,actor.userId]);
 if(!result.rows.length) throw new Error('access_denied');
}
export async function audit(db:DB,workspace:string,actor:string|null,action:string,subject:string) {
 await db.query('insert into public.activities(workspace_id,actor_id,event_type,subject_id) values($1,$2,$3,$4)',[workspace,actor,action,subject]);
 await db.query('insert into public.audit_entries(workspace_id,actor_id,action,subject_id) values($1,$2,$3,$4)',[workspace,actor,action,subject]);
}
export async function enqueue(db:DB,connection:string,full=false) {
 await db.query(`insert into private.sync_jobs(connection_id,reconciliation,checkpoint)
 select c.id,($2 or c.provider='google-calendar' or s.checkpoint is null),case when $2 then null else s.checkpoint end
 from public.connections c join private.connection_credentials s on s.connection_id=c.id
 where c.id=$1 and c.status in ('connected','stale','failed') and s.sharing_confirmed_at is not null
 on conflict do nothing`,[connection,full]);
}
export type Job=Record<string,unknown>&{id:string;connection_id:string;run_id:string;lease_token:string;page_token:string|null;checkpoint:string|null;reconciliation:boolean;attempts:number;workspace_id:string;provider:Selection['connector'];connected_by:string;selection:Selection;effective_selection:Selection|null;external_account_id:string;encrypted_tokens:Uint8Array;key_version:string};
export async function claimJob(tx:Transaction):Promise<Job|null> {
 return tx(async db=>{
  const result=await db.query<Job>(`select j.*,c.workspace_id,c.provider,c.connected_by,s.selection,s.external_account_id,s.encrypted_tokens,s.key_version
   from private.sync_jobs j join public.connections c on c.id=j.connection_id join private.connection_credentials s on s.connection_id=c.id
   where ((j.status in ('pending','retry_scheduled') and j.next_run_at<=now()) or (j.status='processing' and j.lease_expires_at<now()))
   and c.status in ('connected','stale','failed') and s.sharing_confirmed_at is not null
   and exists(select 1 from public.memberships m where m.workspace_id=c.workspace_id and m.user_id=c.connected_by and m.status='active' and m.role in ('owner','admin'))
   order by j.next_run_at for update of j skip locked limit 1`);
  const job=result.rows[0];if(!job)return null;
  job.lease_token=randomUUID();job.attempts+=1;
  if(!job.effective_selection){const now=Date.now();job.effective_selection=job.selection.connector==='gmail'?{...job.selection,from:new Date(now-(Date.parse(job.selection.until)-Date.parse(job.selection.from))).toISOString(),until:new Date(now).toISOString()}:job.selection;}
  await db.query("update private.sync_jobs set status='processing',attempts=attempts+1,lease_token=$2,effective_selection=$3,lease_expires_at=now()+interval '5 minutes',updated_at=now() where id=$1",[job.id,job.lease_token,JSON.stringify(job.effective_selection)]);
  return job;
 });
}
// All processing uses the same lock order as member revocation: membership, connection, job.
export async function guardJob(db:DB,job:Job) {
 await requireAdmin(db,job.workspace_id,{userId:job.connected_by,sessionId:''});
 const c=await db.query("select id from public.connections where id=$1 and status in ('connected','stale','failed') for update",[job.connection_id]);
 const j=await db.query("select id from private.sync_jobs where id=$1 and status='processing' and lease_token=$2 and lease_expires_at>now() for update",[job.id,job.lease_token]);
 if(!c.rows.length||!j.rows.length)throw new Error('Import was stopped.');
}
export async function applyChange(db:DB,job:Job,change:SourceChange) {
 if(change.operation==='remove' && change.objectType==='message')change={...change,source:{...change.source,occurredAt:null,sourceUrl:null}};
 const sourceKey=sourceObjectKey(change.source);
 const hash=createHash('sha256').update(JSON.stringify(change)).digest('hex');
 const old=await db.query<{id:string;content_hash:string}>(`select id,content_hash from public.source_objects where connection_id=$1 and object_type=$2 and source_id=$3`,[job.connection_id,change.objectType,sourceKey]);
 if(old.rows[0]?.content_hash===hash){await db.query('update public.source_objects set seen_run=$2 where id=$1',[old.rows[0].id,job.run_id]);return;}
 const result=await db.query<{id:string}>(`insert into public.source_objects(workspace_id,connection_id,object_type,source_id,source_version,source_time,source_url,seen_run,removed,content_hash,provider_updated_at)
 values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) on conflict(connection_id,object_type,source_id) do update set
 provider_updated_at=excluded.provider_updated_at,source_version=excluded.source_version,source_time=excluded.source_time,source_url=excluded.source_url,seen_run=excluded.seen_run,removed=excluded.removed,content_hash=excluded.content_hash,version=source_objects.version+1,updated_at=now() returning id`,
 [job.workspace_id,job.connection_id,change.objectType,sourceKey,change.source.version,change.source.occurredAt,change.source.sourceUrl,job.run_id,change.operation==='remove',hash,change.source.providerUpdatedAt??null]);
 const id=result.rows[0].id;
 if(change.objectType==='message') {
  const c=change.operation==='upsert'?change.context:null;
  await db.query(`insert into public.message_contexts(workspace_id,source_object_id,state,thread_id,label_ids,subject,sender,recipient_to,recipient_cc,date_header,message_id_header,snippet)
   values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) on conflict(source_object_id) do update set
   state=excluded.state,thread_id=excluded.thread_id,label_ids=excluded.label_ids,subject=excluded.subject,sender=excluded.sender,recipient_to=excluded.recipient_to,recipient_cc=excluded.recipient_cc,date_header=excluded.date_header,message_id_header=excluded.message_id_header,snippet=excluded.snippet,person_id=case when excluded.state='removed' then null else message_contexts.person_id end,version=message_contexts.version+1,updated_at=now()`,
   [job.workspace_id,id,c?'active':'removed',c?.threadId??null,c?.labelIds??null,c?.subject??null,c?.from??null,c?.to??null,c?.cc??null,c?.dateHeader??null,c?.messageIdHeader??null,c?.snippet??null]);
  if(c?.from){const emails=[...new Set(c.from.match(/[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi)??[])];if(emails.length===1)await db.query('insert into public.external_identities(workspace_id,connection_id,provider_subject_id) values($1,$2,$3) on conflict(connection_id,provider_subject_id) do nothing',[job.workspace_id,job.connection_id,emails[0].toLowerCase()]);}
 } else if(change.operation==='remove') {
  await db.query(`insert into public.appointments(workspace_id,source_object_id,status) values($1,$2,'cancelled') on conflict(source_object_id) do update set status='cancelled',version=appointments.version+1,updated_at=now()`,[job.workspace_id,id]);
 } else {
  const c=change.context;
  if(c.start.kind!==c.end.kind)throw new Error('Inconsistent event times');
  await db.query(`insert into public.appointments(workspace_id,source_object_id,title,status,all_day,start_at,end_at,start_date,end_date,original_start_zone,original_end_zone,calendar_time_zone,recurring_event_id,original_instance_start,organizer_email,attendee_emails)
   values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) on conflict(source_object_id) do update set
   title=excluded.title,status=excluded.status,all_day=excluded.all_day,start_at=excluded.start_at,end_at=excluded.end_at,start_date=excluded.start_date,end_date=excluded.end_date,original_start_zone=excluded.original_start_zone,original_end_zone=excluded.original_end_zone,calendar_time_zone=excluded.calendar_time_zone,recurring_event_id=excluded.recurring_event_id,original_instance_start=excluded.original_instance_start,organizer_email=excluded.organizer_email,attendee_emails=excluded.attendee_emails,version=appointments.version+1,updated_at=now()`,
   [job.workspace_id,id,c.title,c.status,c.start.kind==='all-day',c.start.kind==='timed'?c.start.dateTime:null,c.end.kind==='timed'?c.end.dateTime:null,c.start.kind==='all-day'?c.start.date:null,c.end.kind==='all-day'?c.end.date:null,c.start.kind==='timed'?c.start.timeZone:null,c.end.kind==='timed'?c.end.timeZone:null,c.calendarTimeZone,c.recurringEventId,c.originalStart?JSON.stringify(c.originalStart):null,c.organizerEmail,c.attendeeEmails]);
  for(const email of [...new Set([c.organizerEmail,...c.attendeeEmails].filter((x):x is string=>!!x))])await db.query(`insert into public.external_identities(workspace_id,connection_id,provider_subject_id) values($1,$2,$3) on conflict(connection_id,provider_subject_id) do nothing`,[job.workspace_id,job.connection_id,email.toLowerCase()]);
 }
 await audit(db,job.workspace_id,null,change.operation==='remove'?'source_removed':'source_imported',id);
}
export async function commitPage(tx:Transaction,job:Job,changes:SourceChange[],next:string|null,checkpoint:string|null) {
 await tx(async db=>{
  await guardJob(db,job);
  for(const change of changes)await applyChange(db,job,change);
  if(!next && job.reconciliation) {
   const missing=await db.query<{source_id:string;object_type:'event'|'message'}>(`select source_id,object_type from public.source_objects where connection_id=$1 and seen_run is distinct from $2 and not removed`,[job.connection_id,job.run_id]);
   for(const row of missing.rows){const [resourceId,objectId]=JSON.parse(row.source_id);await applyChange(db,job,{operation:'remove',objectType:row.object_type,source:{resourceId,objectId,version:null,occurredAt:null,sourceUrl:null},reason:row.object_type==='event'?'cancelled':'out_of_scope'});}
  }
  await db.query(`update private.sync_jobs set status=$2,page_token=$3,processed_pages=processed_pages+1,lease_token=null,lease_expires_at=null,attempts=0,updated_at=now() where id=$1`,[job.id,next?'pending':'succeeded',next]);
  if(!next){
   await db.query('update private.connection_credentials set checkpoint=$2 where connection_id=$1',[job.connection_id,checkpoint]);
   await db.query("update public.connections set status='connected',last_error=null,last_successful_sync=now(),updated_at=now() where id=$1",[job.connection_id]);
  }
 });
}
export async function removeImported(db:DB,connection:string) {
 // Preserve source IDs for native references but erase all imported content and identity links.
 await db.query('delete from public.appointments where source_object_id in (select id from public.source_objects where connection_id=$1)',[connection]);
 await db.query('delete from public.message_contexts where source_object_id in (select id from public.source_objects where connection_id=$1)',[connection]);
 await db.query('delete from public.external_identities where connection_id=$1',[connection]);
 await db.query('update public.source_objects set source_version=null,source_time=null,source_url=null,provider_updated_at=null,content_hash=null,removed=true,updated_at=now() where connection_id=$1',[connection]);
}
