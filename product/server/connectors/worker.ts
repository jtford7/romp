import { CalendarAdapter, GmailAdapter, googleGet, ProviderError } from './google.ts';
import { claimJob, commitPage, guardJob, type Transaction } from './store.ts';
import { ConnectionsService, type CredentialRow } from './service.ts';
export async function schedule(tx:Transaction) {
 await tx(async db=>{
  await db.query(`update public.connections set status='stale' where status='connected' and last_successful_sync<now()-interval '30 minutes'`);
  await db.query(`insert into private.sync_jobs(connection_id,reconciliation,checkpoint)
   select c.id,(c.provider='google-calendar' or s.checkpoint is null or not exists(select 1 from private.sync_jobs j where j.connection_id=c.id and j.reconciliation and j.status='succeeded' and j.updated_at>now()-interval '1 hour')),
   case when not exists(select 1 from private.sync_jobs j where j.connection_id=c.id and j.reconciliation and j.status='succeeded' and j.updated_at>now()-interval '1 hour') then null else s.checkpoint end
   from public.connections c join private.connection_credentials s on s.connection_id=c.id
   where c.status in ('connected','stale') and s.sharing_confirmed_at is not null and (c.last_successful_sync is null or c.last_successful_sync<now()-interval '5 minutes')
   on conflict do nothing`);
  await db.query("delete from private.connector_oauth where expires_at<now()-interval '1 day'");
 });
}
export async function runOne(service:ConnectionsService):Promise<boolean> {
 const job=await claimJob(service.tx);if(!job)return false;
 try{
  const token=await service.token({...job,id:job.connection_id,status:'connected'} as unknown as CredentialRow);
  const get=googleGet(token);const adapter=job.provider==='gmail'?new GmailAdapter(get,job.external_account_id):new CalendarAdapter(get);
  // Gmail keeps the chosen lookback duration, advancing the window to include new incoming messages.
  const selection=job.effective_selection??job.selection;
  const page=await adapter.readPage({connectionId:job.connection_id,selection,checkpoint:job.checkpoint,pageToken:job.page_token,signal:AbortSignal.timeout(240000)});
  await commitPage(service.tx,job,page.changes,page.nextPageToken,page.finalCheckpoint);
 }catch(error){
  try{await service.tx(async db=>{
   await guardJob(db,job);
   if(error instanceof ProviderError && error.status===404 && job.checkpoint){
    await db.query("update private.sync_jobs set status='pending',checkpoint=null,page_token=null,reconciliation=true,processed_pages=0,run_id=gen_random_uuid(),lease_token=null,attempts=0 where id=$1",[job.id]);return;
   }
   const status=error instanceof ProviderError?error.status:(error as {response?:{status?:number}})?.response?.status;
   const reconnect=status===401||status===400||(error instanceof Error && error.message.includes('Reconnect'));
   const terminal=reconnect||job.attempts>=5;
   const message=reconnect?'Reconnect your Google account.':terminal?'Import needs attention. Retry the import.':'Google import delayed. An automatic retry is scheduled.';
   const delay=Math.max(error instanceof ProviderError?error.retryAfter:0,Math.min(3600000,30000*2**Math.max(0,job.attempts-1)));
   await db.query("update private.sync_jobs set status=$2,lease_token=null,lease_expires_at=null,sanitized_failure=$3,next_run_at=now()+($4::double precision*interval '1 millisecond'),updated_at=now() where id=$1",[job.id,terminal?'failed':'retry_scheduled',message,delay]);
   await db.query('update public.connections set status=$2,last_error=$3,updated_at=now() where id=$1',[job.connection_id,reconnect?'suspended':terminal?'failed':'stale',message]);
  });}catch{/* A disconnect, revocation, or newer lease won. Never write stale worker results. */}
 }
 return true;
}
