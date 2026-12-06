import type { DB, Transaction } from '../connectors/store.ts';
// Operational checks contain counts and ages only: no workspace names, people, accounts or provider text.
export type Alert={key:string;severity:'warning'|'critical';summary:string};
export type Thresholds={backupWarnHours:number;backupCriticalHours:number;drillDays:number;backlogMinutes:number;staleHours:number;databaseBytes:number};
// Supabase Free currently allows 500 MB; warn at 80% so an export/cleanup decision precedes the limit.
export const defaultThresholds:Thresholds={backupWarnHours:26,backupCriticalHours:72,drillDays:35,backlogMinutes:15,staleHours:2,databaseBytes:400*1024*1024};
// Objects this server release depends on. Migrations are additive, so an older release still finds its objects.
export const REQUIRED_OBJECTS=['public.connections','private.sync_jobs','private.connector_oauth','private.backup_runs','private.alert_state','public.workspace_setup(uuid)','public.list_invitations(uuid)','public.transfer_ownership(uuid,uuid,integer)'];

export async function assertCompatibleSchema(db:DB){
 const missing:string[]=[];
 for(const name of REQUIRED_OBJECTS){const r=await db.query<{ok:boolean}>(name.includes('(')?'select to_regprocedure($1) is not null as ok':'select to_regclass($1) is not null as ok',[name]);if(!r.rows[0].ok)missing.push(name);}
 if(missing.length)throw new Error(`Database is missing migrations required by this release: ${missing.join(', ')}`);
}

export async function evaluate(db:DB,t:Thresholds=defaultThresholds):Promise<Alert[]>{
 const alerts:Alert[]=[];
 const n=(v:unknown)=>Number(v??0);
 const backup=(await db.query<{hours:number|null}>("select extract(epoch from now()-max(recorded_at))/3600 as hours from private.backup_runs where kind='backup' and status='succeeded'")).rows[0].hours;
 if(backup===null||n(backup)>t.backupCriticalHours)alerts.push({key:'backup.overdue',severity:'critical',summary:backup===null?'No successful backup has been recorded.':`Last successful backup was ${Math.floor(n(backup))} hours ago.`});
 else if(n(backup)>t.backupWarnHours)alerts.push({key:'backup.overdue',severity:'warning',summary:`Last successful backup was ${Math.floor(n(backup))} hours ago.`});
 const drill=(await db.query<{days:number|null}>("select extract(epoch from now()-max(recorded_at))/86400 as days from private.backup_runs where kind='restore_drill' and status='succeeded'")).rows[0].days;
 if(drill===null||n(drill)>t.drillDays)alerts.push({key:'restore.drill_overdue',severity:'warning',summary:drill===null?'No restore drill has been recorded.':`Last restore drill was ${Math.floor(n(drill))} days ago.`});
 const failed=await db.query<{status:string;n:number}>("select status,count(*)::int as n from public.connections where status in ('failed','suspended') group by status");
 for(const row of failed.rows)alerts.push({key:`connections.${row.status}`,severity:'warning',summary:`${row.n} connection(s) ${row.status==='failed'?'need an import retry':'need reconnecting'}.`});
 const stale=(await db.query<{n:number}>("select count(*)::int as n from public.connections where status in ('connected','stale') and last_successful_sync<now()-make_interval(secs=>$1)",[t.staleHours*3600])).rows[0].n;
 if(n(stale))alerts.push({key:'connections.stale',severity:'warning',summary:`${stale} connection(s) have not synced for over ${t.staleHours} hours.`});
 const backlog=(await db.query<{minutes:number|null}>("select extract(epoch from now()-min(next_run_at))/60 as minutes from private.sync_jobs where status in ('pending','retry_scheduled') and next_run_at<now()")).rows[0].minutes;
 if(backlog!==null&&n(backlog)>t.backlogMinutes)alerts.push({key:'worker.backlog',severity:'critical',summary:`Import jobs have waited ${Math.floor(n(backlog))} minutes. Check that the connector worker is running.`});
 const leases=(await db.query<{n:number}>("select count(*)::int as n from private.sync_jobs where status='processing' and lease_expires_at<now()-interval '10 minutes'")).rows[0].n;
 if(n(leases))alerts.push({key:'worker.abandoned_leases',severity:'warning',summary:`${leases} import job lease(s) expired without recovery.`});
 const size=(await db.query<{bytes:string}>('select pg_database_size(current_database())::text as bytes')).rows[0].bytes;
 if(n(size)>t.databaseBytes)alerts.push({key:'database.size',severity:'warning',summary:`Database uses ${Math.round(n(size)/1048576)} MB, above the ${Math.round(t.databaseBytes/1048576)} MB warning level.`});
 return alerts;
}

export type Changes={raised:Alert[];resolved:string[]};
// Persists alert state so restarts do not repeat notifications; returns only transitions.
export async function syncAlerts(tx:Transaction,current:Alert[]):Promise<Changes>{
 return tx(async db=>{
  const previous=(await db.query<{alert_key:string;active:boolean;severity:string;summary:string}>('select alert_key,active,severity,summary from private.alert_state for update')).rows;
  const raised:Alert[]=[];const resolved:string[]=[];
  for(const alert of current){
   const old=previous.find(p=>p.alert_key===alert.key);
   if(!old?.active||old.severity!==alert.severity)raised.push(alert);
   await db.query(`insert into private.alert_state(alert_key,active,severity,summary) values($1,true,$2,$3) on conflict(alert_key) do update set
    active=true,severity=excluded.severity,summary=excluded.summary,first_seen_at=case when alert_state.active then alert_state.first_seen_at else now() end,
    changed_at=case when alert_state.active and alert_state.severity=excluded.severity then alert_state.changed_at else now() end`,[alert.key,alert.severity,alert.summary]);
  }
  for(const old of previous)if(old.active&&!current.some(a=>a.key===old.alert_key)){resolved.push(old.alert_key);await db.query('update private.alert_state set active=false,changed_at=now() where alert_key=$1',[old.alert_key]);}
  return {raised,resolved};
 });
}
export type Notify=(text:string)=>Promise<void>;
// Optional free notification target (for example a self-chosen ntfy topic or chat incoming webhook).
export function webhookNotifier(url:string|undefined,fetcher:typeof fetch=fetch):Notify{
 return async text=>{
  console.log(`[romp alert] ${text}`);
  if(!url)return;
  try{await fetcher(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text}),signal:AbortSignal.timeout(10000)});}catch{console.error('[romp alert] Notification delivery failed.');}
 };
}
export async function checkAndNotify(tx:Transaction,notify:Notify,t:Thresholds=defaultThresholds):Promise<Changes>{
 const changes=await syncAlerts(tx,await tx(db=>evaluate(db,t)));
 for(const a of changes.raised)await notify(`${a.severity.toUpperCase()}: ${a.summary}`);
 for(const key of changes.resolved)await notify(`RESOLVED: ${key}`);
 return changes;
}
export function healthStatus(alerts:Alert[]):'ok'|'degraded'|'critical'{
 return alerts.some(a=>a.severity==='critical')?'critical':alerts.length?'degraded':'ok';
}
