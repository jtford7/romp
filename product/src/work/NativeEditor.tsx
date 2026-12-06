import { useRef, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { captureRequestKey } from '../inquiries/request-key';
import { friendlyError } from '../client';
import type { Row } from './types';

export type Field = { name:string; label:string; type?:'text'|'email'|'date'|'textarea'|'select'; required?:boolean; maxLength?:number; options?:{value:string;label:string;disabled?:boolean}[] };
export type Edit = { title:string; kind:'task'|'note'|'person'|'company'|'inquiry'; record?:Row; values:Record<string,string|null>; fields:Field[] };

export function NativeEditor({api,workspaceId,actorId,edit,onSaved,onCancel,onReload}:{api:SupabaseClient;workspaceId:string;actorId:string;edit:Edit;onSaved:()=>void;onCancel:()=>void;onReload:()=>void}) {
  const [values,setValues]=useState(edit.values);
  const [error,setError]=useState(''); const [errors,setErrors]=useState<Record<string,string>>({});
  const [busy,setBusy]=useState(false); const pending=useRef(false); const keys=useRef(new Map<string,string>());
  const namespace=`romp:native:${actorId}:${workspaceId}:${edit.kind}:${edit.record?.id??'new'}`;
  async function save() {
    if(pending.current)return;
    const invalid:Record<string,string>={};
    for(const field of edit.fields){
      const value=values[field.name]?.trim()??'';
      if(field.required&&!value)invalid[field.name]=`${field.label} is required.`;
      if(field.type==='email'&&value&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value))invalid[field.name]='Enter a valid email address.';
    }
    if(edit.kind==='inquiry'&&values.status==='closed'&&!values.disposition?.trim())invalid.disposition='Explain the outcome before closing.';
    setErrors(invalid);if(Object.keys(invalid).length)return;
    pending.current=true;setBusy(true);setError('');
    try{
      const command={workspace:workspaceId,entity_kind:edit.kind,entity_id:edit.record?.id??null,expected_version:edit.record?.version??null,payload:values};
      const signature=JSON.stringify(command);let request_id=keys.current.get(signature);
      if(!request_id){try{request_id=await captureRequestKey(sessionStorage,namespace,signature);}catch{request_id=crypto.randomUUID();}keys.current.set(signature,request_id);}
      const result=await api.rpc('save_native',{...command,request_id});if(result.error)throw result.error;
      try{sessionStorage.removeItem(namespace);}catch{/* Retry IDs contain no business contents. */}
      onSaved();
    }catch(e){setError(friendlyError(e));}finally{pending.current=false;setBusy(false);}
  }
  return <section className="edit-panel" aria-label={edit.title}><div className="section-heading"><h2>{edit.title}</h2><button className="quiet" disabled={busy} onClick={onCancel}>Cancel</button></div>
    <p className="fine">Changes are shared with your workspace.</p>
    {error&&<div role="alert"><p className="error">{error}</p>{error.includes('record changed')&&<button className="secondary" onClick={onReload}>Reload current record</button>}</div>}
    <form noValidate onSubmit={e=>{e.preventDefault();void save();}}>{edit.fields.map(field=>{
      const id=`edit-${field.name}`;const common={id,value:values[field.name]??'',disabled:busy,'aria-invalid':Boolean(errors[field.name]),'aria-describedby':errors[field.name]?`${id}-error`:undefined,onChange:(e:React.ChangeEvent<HTMLInputElement|HTMLSelectElement|HTMLTextAreaElement>)=>{setValues(v=>({...v,[field.name]:e.target.value||null}));setErrors(v=>({...v,[field.name]:''}));}};
      return <div key={id}><label htmlFor={id}>{field.label}{!(field.required||(edit.kind==='inquiry'&&field.name==='disposition'&&values.status==='closed'))&&<span className="optional"> (optional)</span>}</label>{field.type==='select'?<select {...common}>{field.options?.map(option=><option key={option.value} value={option.value} disabled={option.disabled}>{option.label}</option>)}</select>:field.type==='textarea'?<textarea {...common} rows={4} maxLength={field.maxLength??20000}/>:<input {...common} type={field.type??'text'} maxLength={field.maxLength??200}/>}{errors[field.name]&&<p className="field-error" id={`${id}-error`}>{errors[field.name]}</p>}</div>;
    })}<button className="primary" disabled={busy}>{busy?'Saving…':'Save changes'}</button></form></section>;
}
