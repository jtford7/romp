import { useCallback, useEffect, useRef, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { friendlyError } from '../client';
import { captureRequestKey } from './request-key';

type Person = { id: string; name: string; email: string | null };
type Inquiry = { id: string; person_id: string | null; message: string; status: string; created_at: string; version: number };
type CaptureResult = { status: 'saved'; inquiry_id: string; person_id: string } |
  { status: 'review_required'; candidates: Person[]; match_count: number };
type Draft = { name: string; email: string; message: string };
const emptyDraft: Draft = { name: '', email: '', message: '' };

export function InquiriesPanel({ api, workspaceId, actorId, onSaved, onOpenInquiry }: { api: SupabaseClient; workspaceId: string; actorId: string; onSaved: () => void; onOpenInquiry?: (id:string) => void }) {
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [inquiries, setInquiries] = useState<Inquiry[]>([]);
  const [people, setPeople] = useState<Person[]>([]);
  const [review, setReview] = useState<Extract<CaptureResult,{status:'review_required'}> | null>(null);
  const [choice, setChoice] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [errors, setErrors] = useState<Partial<Draft>>({});
  const inFlight = useRef(false);
  const requestKeys = useRef(new Map<string,string>());
  const generation = useRef(0);
  const requestNamespace=`romp:capture-request:${actorId}:${workspaceId}`;

  const refresh = useCallback(async () => {
    const request=++generation.current;
    setLoading(true); setLoadError('');
    try {
      const result = await api.from('inquiries').select('id,person_id,message,status,created_at,version').eq('workspace_id',workspaceId).order('created_at',{ascending:false}).limit(50);
      if (result.error) throw result.error;
      const rows=result.data as Inquiry[];
      const ids=[...new Set(rows.flatMap(row => row.person_id ? [row.person_id] : []))];
      const contacts=ids.length ? await api.from('people').select('id,name,email').eq('workspace_id',workspaceId).in('id',ids) : {data:[],error:null};
      if (contacts.error) throw contacts.error;
      if (request!==generation.current) return;
      setInquiries(rows); setPeople(contacts.data as Person[]);
    } catch (e) {
      if (request===generation.current) { setInquiries([]); setPeople([]); setLoadError(friendlyError(e)); }
    } finally { if (request===generation.current) setLoading(false); }
  }, [api,workspaceId]);

  useEffect(() => {
    void refresh();
    const reload=() => { void refresh(); };
    const timer=window.setInterval(reload,30000);
    window.addEventListener('focus',reload);
    return () => { ++generation.current; clearInterval(timer); window.removeEventListener('focus',reload); };
  },[refresh]);

  function change(field: keyof Draft, value: string) {
    setDraft(current=>({...current,[field]:value})); setErrors(current=>({...current,[field]:undefined}));
    setReview(null); setChoice(''); setError(''); setNotice('');
  }
  async function save() {
    if (inFlight.current) return;
    const fieldErrors: Partial<Draft>={};
    if (!draft.name.trim()) fieldErrors.name='Enter the person’s name.';
    if (draft.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(draft.email.trim())) fieldErrors.email='Enter a valid email address or leave it blank.';
    if (!draft.message.trim()) fieldErrors.message='Enter the inquiry.';
    setErrors(fieldErrors);
    if (Object.keys(fieldErrors).length) return;
    if (review && !choice) { setError('Choose a person or create a separate person before saving.'); return; }
    const fields={workspace:workspaceId,contact_name:draft.name.trim(),contact_email:draft.email.trim(),inquiry_message:draft.message.trim(),identity_choice:review ? choice==='new' ? 'new' : 'existing' : 'auto',chosen_person:review && choice!=='new' ? choice : null};
    // Retry exactly the same command after an uncertain network result. Edits
    // create a new command; a successful save resets the draft's request keys.
    const signature=JSON.stringify(fields);
    inFlight.current=true; setBusy(true); setError(''); setNotice('');
    try {
      let request_id=requestKeys.current.get(signature);
      if (!request_id) {
        try { request_id=await captureRequestKey(sessionStorage,requestNamespace,signature); }
        catch { request_id=crypto.randomUUID(); }
        requestKeys.current.set(signature,request_id);
      }
      const {data,error:saveError}=await api.rpc('capture_inquiry',{...fields,request_id});
      if (saveError) throw saveError;
      const result=data as CaptureResult;
      if (result.status==='review_required') { setReview(result); setChoice(''); return; }
      if (result.status!=='saved') throw new Error('Unexpected save response');
      setDraft(emptyDraft); setReview(null); setChoice(''); requestKeys.current.clear();
      try { sessionStorage.removeItem(requestNamespace); } catch { /* No business contents are stored here. */ }
      setNotice('Inquiry saved. Your teammates can see it in this workspace.');
      onSaved(); await refresh();
    } catch (e) { setError(friendlyError(e)); }
    finally { inFlight.current=false; setBusy(false); }
  }
  return <div className="inquiries-layout"><section className="panel inquiry-form"><h2>Capture an inquiry</h2><p className="muted">Keep the request and its person together. No email is sent.</p>
    <div role="status">{notice && <p className="notice">{notice}</p>}</div><div role="alert">{error && <p className="error">{error}</p>}</div>
    <form noValidate onSubmit={event=>{event.preventDefault();void save();}}>
      <label htmlFor="contact-name">Person’s name</label><input id="contact-name" value={draft.name} onChange={e=>change('name',e.target.value)} maxLength={200} required disabled={busy} autoComplete="name" aria-invalid={Boolean(errors.name)} aria-describedby={errors.name ? 'name-error' : undefined}/>
      {errors.name && <p className="field-error" id="name-error">{errors.name}</p>}
      <label htmlFor="contact-email">Email <span className="optional">(optional)</span></label><input id="contact-email" type="email" value={draft.email} onChange={e=>change('email',e.target.value)} maxLength={254} disabled={busy} autoComplete="email" aria-invalid={Boolean(errors.email)} aria-describedby={errors.email ? 'email-error' : 'email-help'}/>
      {errors.email ? <p className="field-error" id="email-error">{errors.email}</p> : <p className="fine" id="email-help">An exact email match helps find an existing person. Names alone are never merged.</p>}
      <label htmlFor="inquiry-message">What do they need?</label><textarea id="inquiry-message" value={draft.message} onChange={e=>change('message',e.target.value)} maxLength={20000} required disabled={busy} rows={5} aria-invalid={Boolean(errors.message)} aria-describedby={errors.message ? 'message-error' : undefined}/>
      {errors.message && <p className="field-error" id="message-error">{errors.message}</p>}
      {review && <fieldset className="identity-review" disabled={busy}><legend>Review the person match</legend><p>This email matches {review.match_count} existing {review.match_count===1 ? 'person with a different name' : 'people'}. Choose who this inquiry belongs to.</p>
        {review.candidates.map(person=><label key={person.id}><input type="radio" name="identity" value={person.id} checked={choice===person.id} onChange={()=>setChoice(person.id)}/><span>{person.name}<small>{person.email}</small></span></label>)}
        {review.match_count>review.candidates.length && <p className="fine">Only the first {review.candidates.length} matches are shown. If none is correct, create a separate person.</p>}
        <label><input type="radio" name="identity" value="new" checked={choice==='new'} onChange={()=>setChoice('new')}/><span>Create a separate person</span></label></fieldset>}
      <button className="primary" disabled={busy}>{busy ? 'Saving…' : review ? 'Confirm person and save' : 'Save inquiry'}</button>
    </form></section><section className="panel inquiry-list" aria-busy={loading}><div className="section-heading"><h2>Recent inquiries</h2><button className="quiet" disabled={loading} onClick={()=>void refresh()}>Refresh</button></div>
    {loadError && <p className="error" role="alert">{loadError}</p>}
    {loading && !inquiries.length ? <p role="status">Loading inquiries…</p> : !inquiries.length && !loadError ? <div className="empty"><h3>A clear place to start.</h3><p className="muted">Capture your first inquiry. It will appear here and in your workspace activity.</p></div> : <ul>{inquiries.map(inquiry=>{const person=people.find(p=>p.id===inquiry.person_id);return <li key={inquiry.id}><div className="section-heading"><h3>{onOpenInquiry?<button className="quiet" onClick={()=>onOpenInquiry(inquiry.id)}>{person?.name ?? 'Person unavailable'} →</button>:person?.name ?? 'Person unavailable'}</h3><span className="badge">{inquiry.status.replace('_',' ')}</span></div>{person?.email && <p className="fine">{person.email}</p>}<p className="inquiry-message">{inquiry.message}</p><time dateTime={inquiry.created_at}>{new Date(inquiry.created_at).toLocaleString()}</time></li>;})}</ul>}
    {inquiries.length===50 && <p className="fine">Showing the 50 most recent inquiries.</p>}
  </section></div>;
}
