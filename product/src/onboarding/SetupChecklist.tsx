import { useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
export type SetupStatus={active_members:number;pending_invitations:number;connections:number;synced_connections:number;attention_connections:number;inquiries:number;tasks:number;exported:boolean};
type Tab='inquiries'|'work'|'team'|'connections';
// Administrator onboarding: each step is derived from workspace records, so progress is shared by all administrators.
export function setupSteps(s:SetupStatus):{id:string;label:string;detail:string;done:boolean;tab:Tab}[]{
 return [
  {id:'invite',label:'Invite a teammate',detail:s.pending_invitations&&s.active_members<2?'Invitation created. Waiting for them to join.':'Create an invitation code for their verified email.',done:s.active_members>1,tab:'team'},
  {id:'connect',label:'Connect a tool',detail:'Authorize a supported account and confirm what the workspace will see.',done:s.connections>0,tab:'connections'},
  {id:'import',label:'Check the first import',detail:s.attention_connections?'A connection needs attention.':'Confirm a successful sync and review imported identities.',done:s.synced_connections>0&&!s.attention_connections,tab:'connections'},
  {id:'inquiry',label:'Capture an inquiry',detail:'Record a real request and link it to a person.',done:s.inquiries>0,tab:'inquiries'},
  {id:'task',label:'Assign a follow-up',detail:'Give the next step an owner and a due date.',done:s.tasks>0,tab:'work'},
  {id:'export',label:'Download a workspace export',detail:'Keep your own copy of business records and history.',done:s.exported,tab:'work'},
 ];
}
export function SetupChecklist({api,workspaceId,refreshKey,onOpen}:{api:SupabaseClient;workspaceId:string;refreshKey:unknown;onOpen:(tab:Tab)=>void}){
 const [status,setStatus]=useState<SetupStatus|null>(null);
 useEffect(()=>{let active=true;
  // Best effort: the checklist is guidance, so a failed read simply hides it.
  void api.rpc('workspace_setup',{workspace:workspaceId}).then(({data,error})=>{if(active)setStatus(error?null:data as SetupStatus);},()=>{if(active)setStatus(null);});
  return()=>{active=false;};},[api,workspaceId,refreshKey]);
 if(!status)return null;
 const steps=setupSteps(status);const done=steps.filter(s=>s.done).length;
 if(done===steps.length)return null;
 return <section className="panel setup-checklist" aria-labelledby="setup-heading"><div className="setup-heading"><h2 id="setup-heading">Set up your workspace</h2><span>{done} of {steps.length} done</span></div>
  <progress max={steps.length} value={done} aria-label="Setup progress">{done} of {steps.length}</progress>
  <ol>{steps.map(step=><li key={step.id} className={step.done?'done':undefined}><span className="step-mark" aria-hidden="true">{step.done?'✓':''}</span><div><b>{step.label}</b><small>{step.done?'Done':step.detail}</small></div>{!step.done&&<button className="quiet" aria-label={`Open ${step.label}`} onClick={()=>onOpen(step.tab)}>Open</button>}</li>)}</ol>
  <p className="fine">Only administrators see this checklist. <a href="/privacy.html">How Romp handles your data</a></p></section>;
}
