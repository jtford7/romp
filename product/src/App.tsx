import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { ConnectionsPanel } from './connectors/ConnectionsPanel';
import { SignInOptions } from './auth/SignInOptions';
import { InquiriesPanel } from './inquiries/InquiriesPanel';
import { WorkPanel } from './work/WorkPanel';
import { SetupChecklist } from './onboarding/SetupChecklist';
import { PendingInvitations } from './team/PendingInvitations';
import { eventNames, type Focus } from './work/types';
import { client, friendlyError, type Workspace, type Membership, type Activity } from './client';

function Welcome({ children }: { children: ReactNode }) {
  return <main className="welcome"><section className="welcome-story">
    <img src="/romp-logo.png" alt="Romp" className="welcome-logo" />
    <p className="eyebrow">A LITTLE MORE CONNECTED</p>
    <h1>Your company.<br />Together in one place.</h1>
    <p className="intro">Shared context. Clear next steps.<br />A calmer way to keep work moving.</p>
    <div className="story-bottom">People, conversations, and the work between them.</div>
  </section><section className="welcome-form">{children}</section></main>;
}

export function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [initializing, setInitializing] = useState(Boolean(client));
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [selected, setSelected] = useState('');
  const [members, setMembers] = useState<Membership[]>([]);
  const [activities, setActivities] = useState<Activity[]>([]);
  const [tab, setTab] = useState<'activity' | 'inquiries' | 'work' | 'team' | 'connections'>('activity');
  const [workFocus, setWorkFocus] = useState<Focus|null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const loadId = useRef(0);
  const selectedRef = useRef(selected);
  selectedRef.current = selected;

  useEffect(() => {
    if (!client) return;
    let active = true;
    const { data: { subscription } } = client.auth.onAuthStateChange((_event, current) => {
      if (active) { setSession(current); setInitializing(false); }
    });
    client.auth.getSession().then(({ data, error: authError }) => {
      if (!active) return;
      if (authError) setError('Sign-in could not be restored. Please try again.');
      setSession(data.session); setInitializing(false);
    });
    const query = new URLSearchParams(location.search);
    if (query.has('error')) {
      setError('Sign-in was not completed. You can try again.');
      history.replaceState({}, '', location.pathname);
    }
    return () => { active = false; subscription.unsubscribe(); };
  }, []);

  const refresh = useCallback(async (preferred?: string) => {
    if (!client || !session) return;
    const request = ++loadId.current;
    setLoading(true);
    try {
      const result = await client.from('workspaces').select('id,name,time_zone').order('created_at');
      if (result.error) throw result.error;
      if (request !== loadId.current) return;
      const list = result.data as Workspace[];
      const desired = preferred ?? selectedRef.current;
      const next = list.some(w => w.id === desired) ? desired : list[0]?.id ?? '';
      setWorkspaces(list); setSelected(next);
      if (next !== selectedRef.current) { setMembers([]); setActivities([]); setInviteCode(''); }
      if (!next) { setMembers([]); setActivities([]); return; }
      const [team, feed] = await Promise.all([
        client.from('memberships').select('user_id,display_name,role,status,version').eq('workspace_id', next).order('created_at'),
        client.from('activities').select('id,event_type,recorded_at').eq('workspace_id', next).order('recorded_at', { ascending: false }).limit(30),
      ]);
      if (team.error) throw team.error;
      if (feed.error) throw feed.error;
      if (request !== loadId.current) return;
      // Membership may have been revoked between the two reads.
      if (!team.data.some(m => m.user_id === session.user.id && m.status === 'active')) {
        setMembers([]); setActivities([]); setSelected(''); setWorkspaces([]);
        throw new Error('access_denied');
      }
      setMembers(team.data as Membership[]); setActivities(feed.data as Activity[]);
    } catch (e) {
      if (request === loadId.current) {
        setMembers([]); setActivities([]); setWorkspaces([]); setSelected(''); setInviteCode(''); setError(friendlyError(e));
      }
    } finally { if (request === loadId.current) setLoading(false); }
  }, [session]);

  useEffect(() => {
    if (!session) { ++loadId.current; setWorkspaces([]); setMembers([]); setActivities([]); setSelected(''); setInviteCode(''); setLoading(false); return; }
    void refresh();
    const handleFocus = () => { void refresh(); };
    window.addEventListener('focus', handleFocus);
    const timer = window.setInterval(handleFocus, 30000);
    return () => { ++loadId.current; window.removeEventListener('focus', handleFocus); clearInterval(timer); };
  }, [session, refresh]);

  async function action(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setError(''); setNotice('');
    try { await work(); } catch (e) { setError(friendlyError(e)); }
    finally { setBusy(false); }
  }
  async function createWorkspace(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = event.currentTarget; const data = new FormData(form);
    await action(async () => {
      const result = await client!.rpc('create_workspace', { workspace_name: String(data.get('name')).trim(), workspace_time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' });
      if (result.error) throw result.error;
      form.reset(); await refresh(result.data); setNotice('Your workspace is ready. Invite a teammate to get started.');
    });
  }
  async function acceptInvite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = event.currentTarget; const code = new FormData(form).get('code');
    await action(async () => {
      const result = await client!.rpc('accept_invitation', { invitation_code: String(code).trim() });
      if (result.error) throw result.error;
      form.reset(); await refresh(result.data); setNotice('You joined the workspace.');
    });
  }
  const feedback = <><div role="alert">{error && <p className="error">{error}</p>}</div><div role="status">{notice && <p className="notice">{notice}</p>}</div></>;

  if (initializing) return <Welcome><p role="status">Restoring your session…</p></Welcome>;
  if (!session) return <Welcome><span className="badge">{client ? 'WELCOME TO ROMP' : 'PHASE 2 · FOUNDATION BUILD'}</span><h2>Make room for<br />better teamwork.</h2><p className="muted">Sign in to create your company’s workspace or join your team.</p>{feedback}
    <SignInOptions auth={client?.auth ?? null} />
    <p className="fine"><a href="/privacy.html">How Romp handles your data</a></p>
    {!client && <p className="fine"><strong>First connections: Google Calendar + Gmail.</strong><br />Selected for development; not connected yet.</p>}
  </Welcome>;

  const workspace = workspaces.find(w => w.id === selected);
  const me = members.find(m => m.user_id === session.user.id && m.status === 'active');
  const admin = me?.role === 'owner' || me?.role === 'admin';
  return <div className="app"><aside className="sidebar">
    <img className="brand" src="/romp-logo.png" alt="Romp" />
    <label className="workspace-picker">Your workspace<select value={selected} disabled={loading || busy || !workspaces.length} onChange={e => { setInviteCode(''); setNotice(''); setError(''); setMembers([]); setActivities([]); void refresh(e.target.value); }}>
      {!workspaces.length && <option value="">No workspace yet</option>}{workspaces.map(w => <option value={w.id} key={w.id}>{w.name}</option>)}
    </select></label>
    <nav aria-label="Workspace">{([['activity','◉','Activity'],['inquiries','↗','Inquiries'],['work','✓','People & work'],['team','♙','Team'],['connections','⇄','Connections']] as const).map(([id, icon, label]) =>
      <button key={id} aria-current={tab === id ? 'page' : undefined} onClick={() => { setTab(id); setWorkFocus(null); setNotice(''); setInviteCode(''); }}><span aria-hidden="true">{icon}</span>{label}</button>)}</nav>
    <div className="sidebar-bottom"><p>A little more connected.</p><a className="privacy-link" href="/privacy.html">Privacy & data use</a><span className="account">{session.user.email}</span><button className="quiet" disabled={busy} onClick={() => void action(async () => { const { error: signOutError } = await client!.auth.signOut(); if (signOutError) throw signOutError; })}>Sign out</button></div>
  </aside><div className="content"><header><span>YOUR COMPANY, TOGETHER</span><button className="quiet" disabled={loading || busy} onClick={() => void refresh()}>{loading ? 'Refreshing…' : 'Refresh workspace'}</button></header>
    <main aria-busy={loading}><div className="page-heading"><p className="eyebrow">{workspace?.name ?? 'LET’S GET STARTED'}</p><h1>{!workspace ? 'A place to work together.' : tab === 'activity' ? 'Your shared story.' : tab === 'inquiries' ? 'Every request, accounted for.' : tab === 'work' ? 'Keep the next step clear.' : tab === 'team' ? 'Better, together.' : 'Bring your context along.'}</h1><p className="muted">{!workspace ? 'Create a workspace or use an invitation from your team.' : tab === 'activity' ? 'A shared record of what happens in your workspace.' : tab === 'inquiries' ? 'Capture the context your team needs to follow through.' : tab === 'work' ? 'People, follow-ups, notes, and shared context.' : tab === 'team' ? 'Manage the people who share this workspace.' : 'Your tools, connected with your permission.'}</p></div>
    {feedback}
    {workspace && tab === 'activity' && <>{admin && <SetupChecklist api={client!} workspaceId={selected} refreshKey={activities[0]?.id} onOpen={next => { setTab(next); setWorkFocus(null); setNotice(''); }} />}<div className="metrics"><div><strong>{members.filter(m => m.status === 'active').length}</strong><span>Teammates</span></div><div><strong>{activities.length}{activities.length === 30 ? '+' : ''}</strong><span>Recent workspace events</span></div></div><section className="panel"><h2>Latest activity</h2>{activities.length ? <ul className="feed">{activities.map(a => <li key={a.id}><span className="event-dot" aria-hidden="true">↗</span><div><b>{eventNames[a.event_type] ?? 'Workspace updated'}</b><time dateTime={a.recorded_at}>{new Date(a.recorded_at).toLocaleString()}</time></div></li>)}</ul> : <p className="muted">No activity to show yet.</p>}</section><div className="callout">Open an inquiry to assign follow-up, record notes, or update its status. People & work brings together tasks, lead context, search, and exports.</div></>}
    {workspace && tab === 'inquiries' && <InquiriesPanel key={`${session.user.id}:${selected}`} api={client!} workspaceId={selected} actorId={session.user.id} onOpenInquiry={id=>{setWorkFocus({kind:'inquiry',id});setTab('work');}} onSaved={() => { void refresh(); }} />}
    {workspace && tab === 'work' && <WorkPanel key={`${session.user.id}:${selected}`} api={client!} workspaceId={selected} actorId={session.user.id} admin={admin} initialFocus={workFocus} onChanged={()=>{void refresh();}}/>}
    {workspace && tab === 'team' && <><section className="panel"><h2>Workspace members</h2><ul className="member-list">{members.map(m => <li key={m.user_id}><span className="avatar" aria-hidden="true">{m.display_name.slice(0,1).toUpperCase()}</span><div><b>{m.display_name}{m.user_id === session.user.id ? ' (you)' : ''}</b><small>{m.role} · {m.status}</small></div>{admin && m.role !== 'owner' && <div className="member-actions">{m.status === 'active' ? <select aria-label={`Role for ${m.display_name}`} value={m.role} disabled={busy || loading} onChange={event => {
      const role = event.target.value;
      if (!window.confirm(`Change ${m.display_name} to ${role}? Administrators can manage teammates and connections.`)) return;
      void action(async () => { const result = await client!.rpc('change_member_role', { workspace: selected, member_user: m.user_id, new_role: role, expected_version: m.version }); if (result.error) throw result.error; await refresh(); setNotice('Member role updated.'); });
    }}><option value="member">Member</option><option value="admin">Administrator</option></select> : <button className="quiet" disabled={busy || loading} onClick={() => {
      if (!window.confirm(`Restore ${m.display_name} as a member? External connections will stay suspended until reauthorized.`)) return;
      void action(async () => { const result = await client!.rpc('restore_member', { workspace: selected, member_user: m.user_id, expected_version: m.version }); if (result.error) throw result.error; await refresh(); setNotice('Access restored as a member.'); });
    }}>Restore access</button>}</div>}{admin && m.role !== 'owner' && m.status === 'active' && <button className="quiet danger" disabled={busy || loading} onClick={() => {
      if (!window.confirm(`Revoke ${m.display_name}’s access? Their connections will be suspended and open tasks will need reassignment.`)) return;
      void action(async () => { const result = await client!.rpc('revoke_member', { workspace: selected, member_user: m.user_id, expected_version: m.version }); if (result.error) throw result.error; setInviteCode(''); await refresh(); setNotice('Member access revoked.'); });
    }}>Revoke access</button>}{me?.role === 'owner' && m.role !== 'owner' && m.status === 'active' && <button className="quiet" disabled={busy || loading} onClick={() => {
      if (!window.confirm(`Make ${m.display_name} the owner of this workspace? You will become an administrator, and only the new owner can transfer ownership again.`)) return;
      void action(async () => { const result = await client!.rpc('transfer_ownership', { workspace: selected, new_owner: m.user_id, expected_version: m.version }); if (result.error) throw result.error; await refresh(); setNotice(`${m.display_name} now owns this workspace.`); });
    }}>Make owner</button>}</li>)}</ul></section>{admin && <section className="panel"><h2>Invite a teammate</h2><p className="muted">Create a code for the email verified by their Google or company SSO account. Share it with them yourself; Romp does not send email yet.</p><form onSubmit={event => {
      event.preventDefault(); const form = event.currentTarget; const fields = new FormData(form);
      void action(async () => { const result = await client!.rpc('create_invitation', { workspace: selected, invite_email: fields.get('email'), invite_role: fields.get('role') }); if (result.error) throw result.error; setInviteCode(result.data); form.reset(); await refresh(); });
    }}><label>Email address<input name="email" type="email" required maxLength={254} autoComplete="email" /></label><label>Workspace role<select name="role"><option value="member">Member</option><option value="admin">Administrator</option></select></label><button className="primary" disabled={busy || loading}>Create invitation</button></form>{inviteCode && <div className="callout"><label>Invitation code — expires in 7 days<textarea readOnly value={inviteCode} onFocus={e => e.currentTarget.select()} /></label><p className="fine">Only the invited email address can use this code. Share it securely.</p></div>}</section>}{admin && <PendingInvitations api={client!} workspaceId={selected} refreshKey={inviteCode} onChanged={() => { void refresh(); }} />}</>}
    {workspace && tab === 'connections' && <ConnectionsPanel key={`${session.user.id}:${selected}`} api={client!} workspaceId={selected} admin={admin}/>}
    {(!workspace || tab === 'team') && <div className="onboarding-grid"><section className="panel"><h2>Create a workspace</h2><form onSubmit={createWorkspace}><label>Company or team name<input name="name" required maxLength={100} pattern=".*\S.*" placeholder="Your company" /></label><p className="fine">You’ll be the owner. Workspace data is shared with active members.</p><button className="primary" disabled={busy || loading}>Create workspace</button></form></section><section className="panel"><h2>Join your team</h2><form onSubmit={acceptInvite}><label>Invitation code<input name="code" required maxLength={72} autoComplete="off" spellCheck={false} /></label><p className="fine">Sign in with the email address your administrator invited.</p><button className="secondary" disabled={busy || loading}>Join workspace</button></form></section></div>}
    </main><footer>romp / A little more connected.</footer></div></div>;
}
