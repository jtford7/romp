import type { DB } from '../connectors/store.ts';
// Onboarding validation (Phase 7): how far each independent workspace got on its own, and what each costs to host.
// Output carries workspace ID prefixes, counts and durations only — no names, emails or record content.
export const MILESTONES=[['teammate_joined','member_joined'],['tool_connected','connection_sharing_confirmed'],['first_import','source_imported'],['first_inquiry','inquiry_captured'],['first_follow_up','task_created'],['first_export','workspace_exported']] as const;
export type Milestone=typeof MILESTONES[number][0];
export type FunnelRow={workspace:string;createdAt:string;hoursTo:Partial<Record<Milestone,number>>;bytes:number};
const median=(v:number[])=>{if(!v.length)return null;const s=[...v].sort((a,b)=>a-b);const m=Math.floor(s.length/2);return s.length%2?s[m]:(s[m-1]+s[m])/2;};

export async function onboardingReport(db:DB,options:{databaseLimitBytes?:number;since?:string}={}){
 const limit=options.databaseLimitBytes??500*1024*1024;
 const workspaces=(await db.query<{id:string;created_at:Date}>('select id,created_at from public.workspaces where created_at>=coalesce($1::timestamptz,\'-infinity\') order by created_at',[options.since??null])).rows;
 const firsts=(await db.query<{workspace_id:string;event_type:string;first:Date}>('select workspace_id,event_type,min(recorded_at) as first from public.activities where event_type=any($1) group by 1,2',[MILESTONES.map(m=>m[1])])).rows;
 // Approximate per-workspace storage from row sizes in every table that carries workspace_id.
 const tables=(await db.query<{name:string}>("select quote_ident(table_schema)||'.'||quote_ident(table_name) as name from information_schema.columns where column_name='workspace_id' and table_schema in ('public','private') and table_name in (select table_name from information_schema.tables where table_type='BASE TABLE' and table_schema in ('public','private'))")).rows;
 const sizes=new Map<string,number>();let rowBytes=0,relationBytes=0;
 for(const t of tables){
  for(const r of (await db.query<{workspace_id:string;bytes:string}>(`select workspace_id,sum(pg_column_size(t.*))::text as bytes from ${t.name} t group by 1`)).rows){sizes.set(r.workspace_id,(sizes.get(r.workspace_id)??0)+Number(r.bytes));rowBytes+=Number(r.bytes);}
  relationBytes+=Number((await db.query<{b:string}>('select pg_total_relation_size($1::regclass)::text as b',[t.name])).rows[0].b);
 }
 // Indexes and page overhead scale row bytes up; never assume less than the raw rows.
 const overhead=rowBytes?Math.max(1,relationBytes/rowBytes):1;
 const rows:FunnelRow[]=workspaces.map(w=>{
  const created=new Date(w.created_at).getTime();const hoursTo:Partial<Record<Milestone,number>>={};
  for(const [name,event] of MILESTONES){const f=firsts.find(x=>x.workspace_id===w.id&&x.event_type===event);if(f)hoursTo[name]=Math.round((new Date(f.first).getTime()-created)/36e5*10)/10;}
  return {workspace:w.id.slice(0,8),createdAt:new Date(w.created_at).toISOString(),hoursTo,bytes:Math.round((sizes.get(w.id)??0)*overhead)};
 });
 const database=Number((await db.query<{b:string}>('select pg_database_size(current_database())::text as b')).rows[0].b);
 const perWorkspace=median(rows.map(r=>r.bytes).filter(b=>b>0));
 const reached=Object.fromEntries(MILESTONES.map(([name])=>[name,rows.filter(r=>r.hoursTo[name]!==undefined).length]));
 const medianHours=Object.fromEntries(MILESTONES.map(([name])=>[name,median(rows.map(r=>r.hoursTo[name]).filter((h):h is number=>h!==undefined))]));
 return {rows,summary:{workspaces:rows.length,reached,medianHours,databaseBytes:database,medianWorkspaceBytes:perWorkspace,
  // Rough planning figure for the free database limit, kept at the same 80% margin as the health alert.
  estimatedWorkspaceCapacity:perWorkspace?Math.max(0,Math.floor((limit*0.8-database)/perWorkspace)+rows.length):null}};
}
