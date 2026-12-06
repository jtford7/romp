// Development-only review entry; never imported by the production application.
import React from 'react';
import { createRoot } from 'react-dom/client';
import { PGlite } from '@electric-sql/pglite';
import type { SupabaseClient } from '@supabase/supabase-js';
import { ConnectionsPanel } from '../src/connectors/ConnectionsPanel';
import type { connectionRequest } from '../src/connectors/api';
import { WorkPanel } from '../src/work/WorkPanel';
import '../src/styles.css';

if (!import.meta.env.DEV) throw new Error('Local review is development-only');
const root=createRoot(document.getElementById('root')!);
root.render(<main style={{padding:40}}>Preparing fictional local review records…</main>);
const db=new PGlite();
const owner='00000000-0000-4000-8000-000000000001';
const member='00000000-0000-4000-8000-000000000002';
async function init(){
  await db.exec(`create role anon;create role authenticated;create schema auth;
    create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,raw_user_meta_data jsonb default '{}');
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    grant usage on schema public,auth to anon,authenticated;grant execute on function auth.uid() to anon,authenticated;`);
  const migrations=import.meta.glob('../supabase/migrations/*.sql',{query:'?raw',import:'default',eager:true});
  for(const name of Object.keys(migrations).sort())await db.exec(migrations[name] as string);
  await db.query('insert into auth.users(id,email,email_confirmed_at) values($1,$2,now()),($3,$4,now())',[owner,'avery@example.test',member,'jordan@example.test']);
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",[owner]);
  const workspace=(await db.query<{id:string}>("select public.create_workspace('Local review','America/New_York') id")).rows[0].id;
  await db.query("update public.memberships set display_name='Avery' where workspace_id=$1",[workspace]);
  await db.query("insert into public.memberships(workspace_id,user_id,display_name,role) values($1,$2,'Jordan','member')",[workspace,member]);
  const inquiry=(await db.query<{r:{inquiry_id:string;person_id:string}}>('select public.capture_inquiry($1,$2,$3,$4,$5) r',[workspace,crypto.randomUUID(),'Alex Rivera','alex@example.test','We’re planning a team workshop next month. Could you send a proposal for a group of twelve?'])).rows[0].r;
  async function save(kind:string,payload:object,id:string|null=null,version:number|null=null){return (await db.query<{r:{id:string}}>('select public.save_native($1,$2,$3,$4,$5,$6) r',[workspace,crypto.randomUUID(),kind,id,version,payload])).rows[0].r;}
  const company=await save('company',{name:'Northstar Studio',domain:'northstar.example.test'});
  await save('person',{name:'Alex Rivera',email:'alex@example.test',lead_status:'qualified',company_id:company.id},inquiry.person_id,1);
  await save('task',{title:'Prepare workshop proposal',inquiry_id:inquiry.inquiry_id,assignee_id:member,due_date:'2026-10-12'});
  await save('note',{inquiry_id:inquiry.inquiry_id,body:'Alex prefers a morning workshop. Include two format options and confirm the final headcount.'});
  const connection=(await db.query<{id:string}>("insert into public.connections(workspace_id,provider,adapter_version,connected_by,status,account_label,last_successful_sync,sharing_confirmed_at) values($1,'gmail','1',$2,'connected','review@example.test',now(),now()) returning id",[workspace,owner])).rows[0].id;
  const source=(await db.query<{id:string}>("insert into public.source_objects(workspace_id,connection_id,object_type,source_id) values($1,$2,'message','[\"review-account\",\"message-1\"]') returning id",[workspace,connection])).rows[0].id;
  await db.query("insert into public.message_contexts(workspace_id,source_object_id,thread_id,label_ids,subject,sender,snippet) values($1,$2,'thread-1',ARRAY['INBOX'],'Workshop agenda','Alex Rivera <alex@example.test>','Could we include time for a planning exercise? Our team will bring a few examples.')",[workspace,source]);
  await db.query("insert into public.external_identities(workspace_id,connection_id,provider_subject_id) values($1,$2,'alex@example.test')",[workspace,connection]);
  const reviewRequest:typeof connectionRequest=async <T,>(action:string)=>{
    if(action==='catalog')return {enabled:[]} as T;
    throw new Error('This is a fictional local review. Configure the connector service for real authorization.');
  };
  const methods:Record<string,string[]>={connection_sync_health:['workspace'],list_native:['workspace','entity_kind','page_number'],native_context:['workspace','entity_kind','entity_id'],search_workspace:['workspace','search_text','page_number','entity_filter'],save_native:['workspace','request_id','entity_kind','entity_id','expected_version','payload'],relink_inquiry_person:['workspace','inquiry','person','expected_version'],export_workspace:['workspace'],review_external_identity:['workspace','identity_id','person','expected_version']};
  let queue:Promise<unknown>=Promise.resolve();
  function Review(){
    const [actor,setActor]=React.useState(owner);
    const [section,setSection]=React.useState(new URLSearchParams(location.search).get('phase')==='4'?'connections':'work');
    const api=React.useMemo(()=>({from(table:string){
      if(!['connections','external_identities','appointments','message_contexts'].includes(table))throw new Error('Unsupported review table');
      let columns='*',offset=0,limit=100,descending=false;
      const chain={select(value:string){if(value==='id,provider_subject_id,person_id,version,person:people(name)')columns="id,provider_subject_id,person_id,version,(select jsonb_build_object('name',p.name) from public.people p where p.id=external_identities.person_id and p.workspace_id=external_identities.workspace_id) as person";else {if(!/^[a-z_,]+$/.test(value))throw new Error('Invalid columns');columns=value;}return chain;},eq(){return chain;},order(_column:string,options?:{ascending:boolean}){descending=options?.ascending===false;return chain;},range(start:number,end:number){offset=start;limit=end-start+1;return chain;},then(resolve:(value:unknown)=>unknown){
        const run=async()=>{await db.query("select set_config('request.jwt.claim.sub',$1,false)",[actor]);await db.exec('set role authenticated');try{return {data:(await db.query(`select ${columns} from public.${table} where workspace_id=$1 order by created_at ${descending?'desc':'asc'},id limit $2 offset $3`,[workspace,limit,offset])).rows,error:null};}catch(error){return {data:null,error};}finally{await db.exec('reset role');}};const next=queue.then(run);queue=next;return next.then(resolve);
      }};return chain;
    },rpc(name:string,args:Record<string,unknown>){
      const run=async()=>{try{const fields=methods[name];if(!fields)throw new Error('Unknown review operation');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[actor]);await db.exec('set role authenticated');try{return {data:(await db.query<{result:unknown}>(`select public.${name}(${fields.map((_,i)=>'$'+(i+1)).join(',')}) result`,fields.map(key=>args[key]??(key==='page_number'?0:null)))).rows[0].result,error:null};}finally{await db.exec('reset role');}}catch(error){return {data:null,error};}};
      const next=queue.then(run);queue=next;return next;
    }}) as unknown as SupabaseClient,[actor]);
    return <div className="content"><header><b>ROMP · LOCAL REVIEW</b><span>Fictional data · Resets when reloaded</span></header><main><div className="page-heading"><p className="eyebrow">PHASE {section==='connections'?'4':'3'}</p><h1>{section==='connections'?'Bring your context along.':'People & work'}</h1><p className="muted">A local database review. Live sign-in and connected tools still need setup.</p></div><label style={{maxWidth:260}}>Review as<select value={actor} onChange={e=>setActor(e.target.value)}><option value={owner}>Avery · Administrator</option><option value={member}>Jordan · Member</option></select></label><nav aria-label="Review section"><button onClick={()=>setSection('work')}>Native work</button><button onClick={()=>setSection('connections')}>Connections review</button></nav>{section==='connections'?<ConnectionsPanel key={actor} api={api} workspaceId={workspace} admin={actor===owner} request={reviewRequest}/>:<WorkPanel key={actor} api={api} actorId={actor} workspaceId={workspace} admin={actor===owner} initialFocus={{kind:'inquiry',id:inquiry.inquiry_id}} onChanged={()=>{}}/>}</main></div>;
  }
  root.render(<Review/>);
}
void init().catch(error=>root.render(<main style={{padding:40}} role="alert">Local review could not start: {String(error)}</main>));
