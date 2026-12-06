import { useRef, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { friendlyError } from '../client';
import type { Kind } from './types';

export function RecordPicker({api,workspaceId,kind,onPick}:{api:SupabaseClient;workspaceId:string;kind:Kind;onPick:(value:{id:string;name:string})=>void}){
  const [query,setQuery]=useState('');const [rows,setRows]=useState<{id:string;title:string;detail:string}[]>([]);const [error,setError]=useState('');const [busy,setBusy]=useState(false);const [page,setPage]=useState(0);const [total,setTotal]=useState<number|null>(null);const generation=useRef(0);
  async function search(next:number){if(!query.trim())return;const request=++generation.current;setBusy(true);setError('');try{const result=await api.rpc('search_workspace',{workspace:workspaceId,search_text:query.trim(),page_number:next,entity_filter:kind});if(result.error)throw result.error;if(request===generation.current){setRows(result.data.results);setTotal(result.data.total);setPage(next);}}catch(e){if(request===generation.current){setError(friendlyError(e));setRows([]);setTotal(null);}}finally{if(request===generation.current)setBusy(false);}}
  return <section className="record-picker"><form onSubmit={e=>{e.preventDefault();void search(0);}}>
    <label>Find a {kind}<input value={query} maxLength={200} required onChange={e=>{++generation.current;setQuery(e.target.value);setRows([]);setTotal(null);setError('');setBusy(false);}}/></label><button className="secondary" disabled={busy}>{busy?'Searching…':'Find matches'}</button></form>
    {error&&<p className="error" role="alert">{error}</p>}<ul className="picker-results">{rows.map(row=><li key={row.id}><button className="quiet" onClick={()=>onPick({id:row.id,name:row.title})}>{row.title}<small>{row.detail}</small></button></li>)}</ul>
    {total!==null&&<div className="pagination"><button disabled={busy||page===0} onClick={()=>void search(page-1)}>Previous</button><span>{total} matches · Page {page+1}</span><button disabled={busy||(page+1)*25>=total} onClick={()=>void search(page+1)}>Next</button></div>}
    <p className="fine">Search by name, email, or company domain.</p>
  </section>;
}
