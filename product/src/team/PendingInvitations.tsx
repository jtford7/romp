import { useCallback, useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { friendlyError } from '../client';
type Invitation={id:string;email:string;role:'admin'|'member';expires_at:string;created_by:string};
// Administrators can see which codes are still usable and retire any that were shared by mistake.
export function PendingInvitations({api,workspaceId,refreshKey,onChanged}:{api:SupabaseClient;workspaceId:string;refreshKey:unknown;onChanged:()=>void}){
 const [items,setItems]=useState<Invitation[]>([]);const [error,setError]=useState('');const [busy,setBusy]=useState(false);
 const load=useCallback(async()=>{const {data,error:e}=await api.rpc('list_invitations',{workspace:workspaceId});if(e){setError(friendlyError(e));setItems([]);}else{setError('');setItems(data as Invitation[]);}},[api,workspaceId]);
 useEffect(()=>{void load();},[load,refreshKey]);
 async function cancel(item:Invitation){
  if(!window.confirm(`Cancel the invitation for ${item.email}? The code will stop working immediately.`))return;
  setBusy(true);try{const {error:e}=await api.rpc('cancel_invitation',{workspace:workspaceId,invitation:item.id});if(e)throw e;await load();onChanged();}catch(e){setError(friendlyError(e));}finally{setBusy(false);}
 }
 return <section className="panel"><h2>Pending invitations</h2>{error&&<p className="error" role="alert">{error}</p>}
  {items.length?<ul className="member-list">{items.map(item=><li key={item.id}><span className="avatar" aria-hidden="true">✉</span><div><b>{item.email}</b><small>{item.role==='admin'?'Administrator':'Member'} · invited by {item.created_by} · expires {new Date(item.expires_at).toLocaleDateString()}</small></div><button className="quiet danger" disabled={busy} onClick={()=>void cancel(item)} aria-label={`Cancel invitation for ${item.email}`}>Cancel</button></li>)}</ul>:<p className="muted">No unused invitation codes.</p>}
 </section>;
}
