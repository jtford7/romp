import type { ConnectorAdapter, Selection } from '../connectors/contract.ts';
import { sourceObjectKey } from '../connectors/contract.ts';
import type { DB } from '../connectors/store.ts';
// Qualification reconciliation ledger (PRODUCT-SPEC "Measurement and timing"): every in-scope source record
// is matched to exactly one Romp record, and every active Romp record still exists in the source.
export type SourceItem={key:string;objectType:'event'|'message';version:string|null;providerUpdatedAt:string|null;occurredAt:string|null};
export type LedgerStatus='reconciled'|'missing'|'outdated'|'pending'|'extra';
export type LedgerRow={sourceKey:string;rompId:string|null;objectType:'event'|'message';status:LedgerStatus;sourceTime:string|null;receivedAt:string|null;updatedAt:string|null;syncDelaySeconds:number|null;identityLinked:boolean};
export type Ledger={connectionId:string;provider:string;checkedAt:string;lastSuccessfulSync:string|null;rows:LedgerRow[];summary:Record<LedgerStatus,number>&{sourceRecords:number;duplicates:number;delayP50:number|null;delayP95:number|null;delayMax:number|null;passed:boolean}};

// Gmail jobs import a lookback ending now; Calendar imports its fixed range. Match what the worker does.
export function effectiveSelection(selection:Selection,now=Date.now()):Selection{
 return selection.connector==='gmail'?{...selection,from:new Date(now-(Date.parse(selection.until)-Date.parse(selection.from))).toISOString(),until:new Date(now).toISOString()}:selection;
}
// Reads the complete current selection from the provider. Removed/out-of-scope records are not expected in Romp.
export async function sourceSnapshot(adapter:ConnectorAdapter,connectionId:string,selection:Selection,signal=AbortSignal.timeout(600000)):Promise<Map<string,SourceItem>>{
 const items=new Map<string,SourceItem>();let pageToken:string|null=null;let pages=0;
 do{
  const page=await adapter.readPage({connectionId,selection,checkpoint:null,pageToken,signal});
  for(const c of page.changes){const key=sourceObjectKey(c.source);if(c.operation==='upsert')items.set(key,{key,objectType:c.objectType,version:c.source.version,providerUpdatedAt:c.source.providerUpdatedAt??null,occurredAt:c.source.occurredAt});else items.delete(key);}
  pageToken=page.nextPageToken;if(++pages>10000)throw new Error('Source listing did not finish.');
 }while(pageToken);
 return items;
}
const percentile=(values:number[],p:number)=>{if(!values.length)return null;const sorted=[...values].sort((a,b)=>a-b);return sorted[Math.min(sorted.length-1,Math.ceil(p*sorted.length)-1)];};

export async function buildLedger(db:DB,connectionId:string,source:Map<string,SourceItem>,now=new Date()):Promise<Ledger>{
 const c=(await db.query<{provider:string;last_successful_sync:Date|string|null;workspace_id:string}>('select provider,last_successful_sync,workspace_id from public.connections where id=$1',[connectionId])).rows[0];
 if(!c)throw new Error('Connection not found.');
 const lastSync=c.last_successful_sync?new Date(c.last_successful_sync):null;
 const romp=(await db.query<{id:string;source_id:string;object_type:'event'|'message';source_version:string|null;source_time:Date|null;created_at:Date;updated_at:Date;removed:boolean;contexts:number;linked:boolean}>(`select s.id,s.source_id,s.object_type,s.source_version,s.source_time,s.created_at,s.updated_at,s.removed,
   (select count(*)::int from public.appointments a where a.source_object_id=s.id)+(select count(*)::int from public.message_contexts m where m.source_object_id=s.id) as contexts,
   exists(select 1 from public.message_contexts m where m.source_object_id=s.id and m.person_id is not null) as linked
  from public.source_objects s where s.connection_id=$1`,[connectionId])).rows;
 // A second connection importing the same source record into this workspace is reported, not silently merged.
 const duplicates=(await db.query<{n:number}>(`select count(*)::int as n from public.source_objects s where s.connection_id=$1 and not s.removed and exists(
   select 1 from public.source_objects o join public.connections oc on oc.id=o.connection_id where o.workspace_id=s.workspace_id and o.connection_id<>s.connection_id and oc.provider=$2 and o.source_id=s.source_id and not o.removed and oc.status<>'disconnected')`,[connectionId,c.provider])).rows[0].n
  +romp.filter(r=>r.contexts>1).length;
 const byKey=new Map(romp.map(r=>[r.source_id,r]));
 const iso=(d:Date|string|null)=>d?new Date(d).toISOString():null;
 const rows:LedgerRow[]=[];const delays:number[]=[];
 for(const item of source.values()){
  const r=byKey.get(item.key);
  // A change the provider made after the last completed sync is not yet expected in Romp.
  const changedAfterSync=!lastSync||(item.providerUpdatedAt?Date.parse(item.providerUpdatedAt)>lastSync.getTime():item.occurredAt?Date.parse(item.occurredAt)>lastSync.getTime():false);
  let status:LedgerStatus;
  if(!r||r.removed||!r.contexts)status=changedAfterSync?'pending':'missing';
  // Calendar ETags change on every edit. Gmail history IDs change for unrelated mailbox activity, so presence is the check.
  else if(item.objectType==='event'&&item.version!==r.source_version)status=changedAfterSync?'pending':'outdated';
  else status='reconciled';
  const changedAt=item.providerUpdatedAt??item.occurredAt;
  // Delay: provider change (or message arrival) to the moment Romp stored that version.
  const delay=r&&status==='reconciled'&&changedAt?Math.max(0,(new Date(item.objectType==='event'?r.updated_at:r.created_at).getTime()-Date.parse(changedAt))/1000):null;
  if(delay!==null)delays.push(delay);
  rows.push({sourceKey:item.key,rompId:r?.id??null,objectType:item.objectType,status,sourceTime:changedAt,receivedAt:iso(r?.created_at??null),updatedAt:iso(r?.updated_at??null),syncDelaySeconds:delay===null?null:Math.round(delay),identityLinked:Boolean(r?.linked)});
 }
 for(const r of romp)if(!r.removed&&!source.has(r.source_id))rows.push({sourceKey:r.source_id,rompId:r.id,objectType:r.object_type,status:'extra',sourceTime:iso(r.source_time),receivedAt:iso(r.created_at),updatedAt:iso(r.updated_at),syncDelaySeconds:null,identityLinked:r.linked});
 const count=(s:LedgerStatus)=>rows.filter(r=>r.status===s).length;
 const summary={reconciled:count('reconciled'),missing:count('missing'),outdated:count('outdated'),pending:count('pending'),extra:count('extra'),sourceRecords:source.size,duplicates,delayP50:percentile(delays,.5),delayP95:percentile(delays,.95),delayMax:delays.length?Math.max(...delays):null,passed:false};
 // Pending rows are not failures, but a passing ledger requires a completed sync after the last source change.
 summary.passed=!summary.missing&&!summary.outdated&&!summary.extra&&!summary.pending&&!duplicates;
 return {connectionId,provider:c.provider,checkedAt:now.toISOString(),lastSuccessfulSync:iso(lastSync),rows,summary};
}

// Native workflow coverage for the same workspace: every inquiry accounted for, with owner/date on follow-ups.
export type NativeRow={inquiryId:string;status:string;personLinked:boolean;tasks:number;openTasks:number;openWithOwnerAndDate:number;completedWithNote:number;corrections:number;capturedAt:string};
export async function nativeLedger(db:DB,workspace:string){
 const rows=(await db.query<{id:string;status:string;person_id:string|null;created_at:Date;tasks:number;open_tasks:number;covered:number;completed_noted:number;corrections:number}>(`select i.id,i.status,i.person_id,i.created_at,
   (select count(*)::int from public.tasks t where t.inquiry_id=i.id) as tasks,
   (select count(*)::int from public.tasks t where t.inquiry_id=i.id and t.status='open') as open_tasks,
   (select count(*)::int from public.tasks t join public.memberships m on m.workspace_id=t.workspace_id and m.user_id=t.assignee_id and m.status='active' where t.inquiry_id=i.id and t.status='open' and t.due_date is not null) as covered,
   (select count(*)::int from public.tasks t where t.inquiry_id=i.id and t.status='completed' and nullif(btrim(t.completion_note),'') is not null) as completed_noted,
   (select count(*)::int from public.activities a where a.subject_id=i.id and a.event_type='inquiry_person_corrected') as corrections
  from public.inquiries i where i.workspace_id=$1 order by i.created_at`,[workspace])).rows;
 const list:NativeRow[]=rows.map(r=>({inquiryId:r.id,status:r.status,personLinked:!!r.person_id,tasks:r.tasks,openTasks:r.open_tasks,openWithOwnerAndDate:r.covered,completedWithNote:r.completed_noted,corrections:r.corrections,capturedAt:new Date(r.created_at).toISOString()}));
 const open=list.reduce((s,r)=>s+r.openTasks,0);const covered=list.reduce((s,r)=>s+r.openWithOwnerAndDate,0);
 return {rows:list,summary:{inquiries:list.length,withoutPerson:list.filter(r=>!r.personLinked).length,withoutFollowUp:list.filter(r=>!r.tasks&&r.status!=='closed').length,openTasks:open,ownerDateCoverage:open?covered/open:1,corrections:list.reduce((s,r)=>s+r.corrections,0)}};
}
export function toCsv(rows:Record<string,unknown>[]):string{
 if(!rows.length)return '';
 const cols=Object.keys(rows[0]);
 // Prefix formula-like cells so spreadsheets never evaluate ledger content.
 const cell=(v:unknown)=>{let s=v===null||v===undefined?'':String(v);if(/^[=+\-@\t\r]/.test(s))s=`'${s}`;return /[",\n\r]/.test(s)?`"${s.replaceAll('"','""')}"`:s;};
 return [cols.join(','),...rows.map(r=>cols.map(c=>cell(r[c])).join(','))].join('\n')+'\n';
}
