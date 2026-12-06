begin;
alter table public.connections add column account_label text;
alter table public.connections add column last_error text;
alter table public.connections add column sharing_confirmed_at timestamptz;
alter table private.connection_credentials add column checkpoint text;
alter table private.connection_credentials add column selection jsonb;
alter table private.sync_jobs add column run_id uuid not null default gen_random_uuid();
alter table private.sync_jobs add column page_token text;
alter table private.sync_jobs add column processed_pages integer not null default 0;
alter table private.sync_jobs add column reconciliation boolean not null default false;
alter table private.sync_jobs add column checkpoint text;
alter table private.sync_jobs add column lease_token uuid;
alter table private.sync_jobs add column effective_selection jsonb;
create unique index one_live_sync on private.sync_jobs(connection_id) where status in ('pending','processing','retry_scheduled');
alter table public.source_objects add column seen_run uuid;
alter table public.source_objects add column provider_updated_at timestamptz;
alter table public.source_objects add column removed boolean not null default false;
alter table public.source_objects add column content_hash text;
-- Retain no provider content in history; deleted Gmail context must not survive in a revision table.
create table private.connector_oauth (
 state_hash text primary key, workspace_id uuid not null references public.workspaces(id),
 user_id uuid not null, session_id uuid not null, connector text not null check(connector in ('google-calendar','gmail')),
 connection_id uuid not null, verifier jsonb not null,
 expires_at timestamptz not null default now()+interval '10 minutes', consumed_at timestamptz,
 foreign key(workspace_id,user_id) references public.memberships(workspace_id,user_id)
);
revoke all on private.connector_oauth from public,anon,authenticated;
create function public.review_external_identity(workspace uuid, identity_id uuid, person uuid, expected_version integer)
returns void language plpgsql security definer set search_path='' as $$
declare identity public.external_identities; begin
 if not private.has_role(workspace) then raise exception 'access_denied'; end if;
 select * into identity from public.external_identities where workspace_id=workspace and id=identity_id for update;
 if not found then raise exception 'not_found'; end if;
 if expected_version is null or identity.version<>expected_version then raise exception 'version_conflict'; end if;
 if person is not null and not exists(select 1 from public.people where workspace_id=workspace and id=person) then raise exception 'access_denied'; end if;
 update public.external_identities set person_id=person,reviewed_by=case when person is not null then auth.uid() end,
 reviewed_at=case when person is not null then now() end,version=version+1,updated_at=now() where id=identity_id;
 perform private.record_event(workspace,'external_identity_reviewed',identity_id);
end $$;
revoke all on function public.review_external_identity(uuid,uuid,uuid,integer) from public,anon;
grant execute on function public.review_external_identity(uuid,uuid,uuid,integer) to authenticated;
create function public.connection_sync_health(workspace uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$declare result jsonb;begin
 if not private.has_role(workspace) then raise exception 'access_denied';end if;
 select coalesce(jsonb_agg(jsonb_build_object('connection_id',c.id,'status',j.status,'processed_pages',j.processed_pages,'next_run_at',case when j.status='retry_scheduled' then j.next_run_at end)),'[]'::jsonb)
 into result from public.connections c left join lateral (select status,processed_pages,next_run_at from private.sync_jobs where connection_id=c.id order by created_at desc,id desc limit 1) j on true where c.workspace_id=workspace;
 return result;end$$;
revoke all on function public.connection_sync_health(uuid) from public,anon;
grant execute on function public.connection_sync_health(uuid) to authenticated;
-- Stop queued and leased work whenever connection authorization becomes unusable.
create function private.stop_connection_jobs() returns trigger language plpgsql set search_path='' as $$begin
 if new.status in ('suspended','disconnected','pending') then
  update private.sync_jobs set status='failed',lease_token=null,lease_expires_at=null,sanitized_failure='Connection authorization changed.' where connection_id=new.id and status in ('pending','processing','retry_scheduled');
 end if;return new;end$$;
create trigger stop_connection_jobs after update of status on public.connections for each row execute function private.stop_connection_jobs();
create function private.suspend_connector_membership() returns trigger language plpgsql set search_path='' as $$begin
 if new.status<>'active' or new.role not in ('owner','admin') then
  update public.connections set status='suspended',version=version+1,updated_at=now() where workspace_id=new.workspace_id and connected_by=new.user_id and status not in ('suspended','disconnected');
 end if;return new;end$$;
create trigger suspend_connector_membership after update of role,status on public.memberships for each row execute function private.suspend_connector_membership();
revoke all on function private.stop_connection_jobs(),private.suspend_connector_membership() from public,anon,authenticated;
-- Revisions sharing a transaction timestamp remain in revision order.
create or replace function public.native_context(workspace uuid, entity_kind text, entity_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
<<ctx>>
declare record jsonb; person_id uuid; inquiry_id uuid; company_id uuid; result jsonb; begin
  if not private.has_role(workspace) then raise exception 'access_denied'; end if;
  if entity_kind='inquiry' then
    select to_jsonb(t),t.person_id,t.id,coalesce(t.company_id,(select p.company_id from public.people p where p.workspace_id=workspace and p.id=t.person_id)) into record,person_id,inquiry_id,company_id from public.inquiries t where t.workspace_id=workspace and t.id=entity_id;
  elsif entity_kind='person' then
    select to_jsonb(t),t.id,t.company_id into record,person_id,company_id from public.people t where t.workspace_id=workspace and t.id=entity_id;
  elsif entity_kind='company' then
    select to_jsonb(t),t.id into record,company_id from public.companies t where t.workspace_id=workspace and t.id=entity_id;
  else raise exception 'invalid entity'; end if;
  if record is null then raise exception 'record not found'; end if;
  with related_inquiries as (
    select t.* from public.inquiries t where t.workspace_id=workspace and
      (t.id=inquiry_id or (entity_kind='person' and t.person_id=ctx.person_id) or (entity_kind='company' and (t.company_id=ctx.company_id or t.person_id in (select p.id from public.people p where p.workspace_id=workspace and p.company_id=ctx.company_id))))
  ), related_tasks as (
    select t.* from public.tasks t where t.workspace_id=workspace and t.inquiry_id in (select id from related_inquiries)
  ), related_notes as (
    select n.* from public.notes n where n.workspace_id=workspace and (n.inquiry_id in (select id from related_inquiries) or n.person_id=ctx.person_id)
  ), subjects as (
    select entity_id id union select id from related_inquiries union select id from related_tasks union select id from related_notes
  ) select jsonb_build_object(
    'record',record,
    'person',(select to_jsonb(p) from public.people p where p.workspace_id=workspace and p.id=ctx.person_id),
    'company',(select to_jsonb(c) from public.companies c where c.workspace_id=workspace and c.id=ctx.company_id),
    'people',coalesce((select jsonb_agg(to_jsonb(p) order by name,id) from public.people p where p.workspace_id=workspace and entity_kind='company' and p.company_id=ctx.company_id),'[]'::jsonb),
    'inquiries',coalesce((select jsonb_agg(to_jsonb(t) order by created_at desc,id) from related_inquiries t),'[]'::jsonb),
    'tasks',coalesce((select jsonb_agg(to_jsonb(t) order by due_date,id) from related_tasks t),'[]'::jsonb),
    'task_revisions',coalesce((select jsonb_agg(to_jsonb(t) order by recorded_at,version,id) from public.task_revisions t where t.workspace_id=workspace and t.task_id in (select id from related_tasks)),'[]'::jsonb),
    'notes',coalesce((select jsonb_agg(to_jsonb(n) order by created_at,id) from related_notes n),'[]'::jsonb),
    'note_revisions',coalesce((select jsonb_agg(to_jsonb(n) order by recorded_at,version,id) from public.note_revisions n where n.workspace_id=workspace and n.note_id in (select id from related_notes)),'[]'::jsonb),
    'members',coalesce((select jsonb_agg(to_jsonb(m) order by display_name,user_id) from public.memberships m where m.workspace_id=workspace),'[]'::jsonb),
    'activities',coalesce((select jsonb_agg(to_jsonb(a) order by recorded_at desc,id) from public.activities a where a.workspace_id=workspace and a.subject_id in (select id from subjects)),'[]'::jsonb)
  ) into result;
  return result;
end $$;

commit;
