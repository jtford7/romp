import { useCallback, useEffect, useRef, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { friendlyError } from '../client';
import { RecordDetail } from './RecordDetail';
import { NativeEditor, type Edit } from './NativeEditor';
import type { Focus, Row } from './types';

export function WorkPanel({api,workspaceId,actorId,admin,initialFocus,onChanged}:{api:SupabaseClient;workspaceId:string;actorId:string;admin:boolean;initialFocus?:Focus|null;onChanged:()=>void}){
  const [section,setSection]=useState<'task'|'person'|'company'|'search'>('task');const [focus,setFocus]=useState<Focus|null>(initialFocus??null);
  const [rows,setRows]=useState<Row[]>([]);const [matches,setMatches]=useState<{id:string;kind:'task'|'person'|'company'|'inquiry';title:string;detail:string;target_id:string|null}[]>([]);
  const [page,setPage]=useState(0);const [total,setTotal]=useState(0);const [query,setQuery]=useState('');const [search,setSearch]=useState('');
  const [error,setError]=useState('');const [loading,setLoading]=useState(false);const [exporting,setExporting]=useState(false);const [notice,setNotice]=useState('');const [edit,setEdit]=useState<Edit|null>(null);const generation=useRef(0);const exportingRef=useRef(false);
  const load=useCallback(async()=>{
    const request=++generation.current;setLoading(true);setError('');
    try{
      if(section==='search'&&!search){setMatches([]);setTotal(0);return;}
      const result=section==='search'?await api.rpc('search_workspace',{workspace:workspaceId,search_text:search,page_number:page}):await api.rpc('list_native',{workspace:workspaceId,entity_kind:section,page_number:page});
      if(result.error)throw result.error;if(request!==generation.current)return;
      setTotal(result.data.total);if(section==='search')setMatches(result.data.results);else setRows(result.data.rows);
    }catch(e){if(request===generation.current){setError(friendlyError(e));setRows([]);setMatches([]);setTotal(0);}}finally{if(request===generation.current)setLoading(false);}
  },[api,workspaceId,section,search,page]);
  useEffect(()=>{if(focus)return;void load();const refresh=()=>void load();window.addEventListener('focus',refresh);const interval=setInterval(refresh,30000);return()=>{++generation.current;clearInterval(interval);window.removeEventListener('focus',refresh);};},[load,focus]);
  async function exportRecords(){if(exportingRef.current)return;exportingRef.current=true;setExporting(true);setError('');setNotice('');try{
    const result=await api.rpc('export_workspace',{workspace:workspaceId});if(result.error)throw result.error;
    const url=URL.createObjectURL(new Blob([JSON.stringify(result.data,null,2)],{type:'application/json'}));const link=document.createElement('a');link.href=url;link.download=`romp-workspace-${workspaceId}-${new Date().toISOString().slice(0,10)}.json`;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
    // Audit the export so administrator setup can confirm it; the download itself already succeeded.
    await api.rpc('record_workspace_export',{workspace:workspaceId}).then(()=>{},()=>{});setNotice('Workspace export downloaded. It contains business records and history, without connection secrets.');
  }catch(e){setError(friendlyError(e));}finally{exportingRef.current=false;setExporting(false);}}
  if(focus)return <RecordDetail key={`${focus.kind}:${focus.id}`} api={api} workspaceId={workspaceId} actorId={actorId} focus={focus} onNavigate={setFocus} onBack={()=>setFocus(null)} onChanged={onChanged}/>;
  return <section className="native-work"><div className="work-toolbar"><nav aria-label="Native workspace">{([['task','Tasks'],['person','People'],['company','Companies'],['search','Search']] as const).map(([id,label])=><button key={id} aria-current={section===id?'page':undefined} onClick={()=>{++generation.current;setSection(id);setPage(0);setRows([]);setMatches([]);setTotal(0);setError('');setEdit(null);}}>{label}</button>)}</nav>{admin&&<button className="quiet" disabled={exporting} onClick={()=>void exportRecords()}>{exporting?'Preparing export…':'Export workspace ↓'}</button>}</div>
    {error&&<p className="error" role="alert">{error}</p>}<div role="status">{notice&&<p className="notice">{notice}</p>}</div>
    {section==='search'&&<form className="workspace-search" onSubmit={e=>{e.preventDefault();setPage(0);if(query.trim()===search)void load();else setSearch(query.trim());}}><label>Search workspace<input type="search" value={query} onChange={e=>setQuery(e.target.value)} maxLength={200} required placeholder="People, companies, inquiries, or tasks"/></label><button className="primary" disabled={loading}>Search</button></form>}
    {section==='company'&&<button className="primary" onClick={()=>setEdit({title:'Add company',kind:'company',values:{name:'',domain:''},fields:[{name:'name',label:'Company name',required:true},{name:'domain',label:'Domain',maxLength:253}]})}>Add company</button>}
    {edit&&<NativeEditor api={api} workspaceId={workspaceId} actorId={actorId} edit={edit} onSaved={()=>{setEdit(null);void load();onChanged();}} onCancel={()=>setEdit(null)} onReload={()=>{setEdit(null);void load();}}/>}
    <section className="panel" aria-busy={loading}>{loading?<p role="status">Loading records…</p>:!total?<div className="empty"><h3>{section==='search'?'Find the context you need.':'Nothing here yet.'}</h3><p className="muted">{section==='search'?search?'No matches. Try a different phrase.':'Search across this workspace’s records.':section==='task'?'Open an inquiry to assign the first follow-up.':section==='person'?'People are created when you capture an inquiry.':'Add a company when you know the association.'}</p></div>:section==='search'?<ul className="work-list">{matches.map(row=><li key={`${row.kind}:${row.id}`}><button className="row-link" onClick={()=>setFocus({kind:row.kind==='task'?'inquiry':row.kind,id:row.kind==='task'?row.target_id!:row.id})} disabled={row.kind==='task'&&!row.target_id}><span className="badge">{row.kind}</span><strong>{row.title}</strong><small>{row.detail}</small></button></li>)}</ul>:<ul className="work-list">{rows.map(row=><li key={row.id}><button className="row-link" disabled={section==='task'&&!row.inquiry_id} onClick={()=>setFocus({kind:section==='task'?'inquiry':section,id:section==='task'?row.inquiry_id!:row.id})}><strong>{row.title??row.name}</strong><small>{section==='task'?`${row.owner_name??'Unassigned'} · Due ${row.due_date} · ${row.status}${row.owner_status==='revoked'&&row.status==='open'?' · Needs reassignment':''}`:section==='person'?`${row.email??'No email'} · ${row.lead_status?.replaceAll('_',' ')}${row.company_name?' · '+row.company_name:''}`:row.domain??'No domain'}</small></button></li>)}</ul>}
      {total>0&&<div className="pagination"><button className="secondary" disabled={loading||page===0} onClick={()=>setPage(p=>p-1)}>Previous</button><span>{page*25+1}–{Math.min((page+1)*25,total)} of {total}</span><button className="secondary" disabled={loading||(page+1)*25>=total} onClick={()=>setPage(p=>p+1)}>Next</button></div>}
    </section></section>;
}
