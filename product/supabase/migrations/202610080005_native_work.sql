begin;
alter table public.people add column lead_status text not null default 'new'
  check(lead_status in ('new','contacted','qualified','customer','not_a_fit'));
alter table public.inquiries add column follow_up_waiver text;
create table public.note_revisions (
  id uuid primary key default gen_random_uuid(), workspace_id uuid not null references public.workspaces(id),
  note_id uuid not null, version integer not null, body text not null, edited_by uuid not null,
  recorded_at timestamptz not null default now(), unique(note_id,version),
  foreign key(workspace_id,note_id) references public.notes(workspace_id,id),
  foreign key(workspace_id,edited_by) references public.memberships(workspace_id,user_id)
);
insert into public.note_revisions(workspace_id,note_id,version,body,edited_by)
select workspace_id,id,version,body,author_id from public.notes;
alter table public.note_revisions enable row level security;
revoke all on public.note_revisions from public,anon,authenticated;
grant select on public.note_revisions to authenticated;
create policy member_read on public.note_revisions for select to authenticated using(private.has_role(workspace_id));
create index on public.note_revisions(workspace_id,note_id);
create index on public.tasks(workspace_id,inquiry_id,due_date);
create index on public.notes(workspace_id,inquiry_id);
create index on public.inquiries(workspace_id,person_id,created_at desc);

create table public.task_revisions (
  id uuid primary key default gen_random_uuid(), workspace_id uuid not null references public.workspaces(id),
  task_id uuid not null, version integer not null, state jsonb not null, edited_by uuid not null,
  recorded_at timestamptz not null default now(), unique(task_id,version),
  foreign key(workspace_id,task_id) references public.tasks(workspace_id,id),
  foreign key(workspace_id,edited_by) references public.memberships(workspace_id,user_id)
);
alter table public.task_revisions enable row level security;
revoke all on public.task_revisions from public,anon,authenticated;
grant select on public.task_revisions to authenticated;
create policy member_read on public.task_revisions for select to authenticated using(private.has_role(workspace_id));
create index on public.task_revisions(workspace_id,task_id);

-- Explicit field allowlists below are the only native write surface. The
-- workspace lock serializes writes with membership revocation and closure.
create function public.save_native(workspace uuid, request_id uuid, entity_kind text, entity_id uuid, expected_version integer, payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  receipt private.mutation_receipts; digest bytea; result jsonb; record_id uuid:=entity_id; next_version integer;
  old_task public.tasks; old_note public.notes; old_person public.people; old_company public.companies; old_inquiry public.inquiries;
  event_name text; details jsonb:='{}'; status_value text; body_value text; name_value text; email_value text;
  assignee uuid; inquiry_link uuid; person_link uuid; company_link uuid; due date; completed_time timestamptz; completed_actor uuid;
begin
  perform 1 from public.workspaces where id=workspace for update;
  if not private.has_role(workspace) then raise exception 'access_denied'; end if;
  if request_id is null or payload is null or jsonb_typeof(payload)<>'object' then raise exception 'invalid command'; end if;
  if entity_kind is null or entity_kind not in ('task','note','person','company','inquiry') then raise exception 'invalid entity'; end if;
  if entity_id is null and expected_version is not null then raise exception 'conflict'; end if;
  digest:=sha256(convert_to(jsonb_build_array(entity_kind,entity_id,expected_version,payload)::text,'UTF8'));
  select * into receipt from private.mutation_receipts r where r.workspace_id=workspace and r.actor_id=auth.uid() and r.request_id=save_native.request_id;
  if found then
    if receipt.operation<>'save_native' or receipt.input_hash<>digest then raise exception 'request conflict'; end if;
    return receipt.result;
  end if;

  if entity_kind='task' then
    if entity_id is not null then
      select * into old_task from public.tasks where workspace_id=workspace and id=entity_id;
      if old_task.id is null or expected_version is null or old_task.version<>expected_version then raise exception 'conflict'; end if;
    end if;
    name_value:=btrim(payload->>'title'); due:=(payload->>'due_date')::date;
    assignee:=(payload->>'assignee_id')::uuid; inquiry_link:=(payload->>'inquiry_id')::uuid;
    status_value:=coalesce(payload->>'status','open');
    if name_value is null or length(name_value) not between 1 and 200 or due is null or assignee is null then raise exception 'task requires title owner and due date'; end if;
    if not exists(select 1 from public.memberships where workspace_id=workspace and user_id=assignee and status='active') then raise exception 'assignee must be active'; end if;
    if not exists(select 1 from public.inquiries where workspace_id=workspace and id=inquiry_link) then raise exception 'invalid inquiry'; end if;
    if entity_id is not null and old_task.inquiry_id is distinct from inquiry_link then raise exception 'task inquiry cannot change'; end if;
    if status_value not in ('open','completed') then raise exception 'invalid task status'; end if;
    if status_value='open' and exists(select 1 from public.inquiries where workspace_id=workspace and id=inquiry_link and status='closed') then raise exception 'reopen inquiry before adding open work'; end if;
    if status_value='completed' then
      body_value:=nullif(btrim(payload->>'completion_note'),'');
      if body_value is null or length(body_value)>20000 then raise exception 'completion note required'; end if;
      if entity_id is null then raise exception 'create an open task first'; end if;
      if old_task.status='completed' then raise exception 'reopen task before editing'; end if;
      completed_actor:=auth.uid(); completed_time:=now();
    end if;
    if entity_id is null then
      insert into public.tasks(workspace_id,inquiry_id,title,assignee_id,due_date) values(workspace,inquiry_link,name_value,assignee,due) returning id,version into record_id,next_version;
      event_name:='task_created';
    else
      update public.tasks set title=name_value,assignee_id=assignee,due_date=due,status=status_value,completion_note=body_value,
        completed_by=completed_actor,completed_at=completed_time,updated_at=now(),version=version+1 where id=entity_id returning version into next_version;
      event_name:=case when status_value='completed' then 'task_completed' when old_task.status='completed' then 'task_reopened' else 'task_updated' end;
    end if;
    insert into public.task_revisions(workspace_id,task_id,version,state,edited_by) select workspace,id,version,to_jsonb(t),auth.uid() from public.tasks t where t.workspace_id=workspace and t.id=record_id;
    details:=jsonb_build_object('inquiry_id',inquiry_link,'assignee_id',assignee,'due_date',due,'old_status',old_task.status,'new_status',status_value);

  elsif entity_kind='note' then
    body_value:=btrim(payload->>'body'); inquiry_link:=(payload->>'inquiry_id')::uuid; person_link:=(payload->>'person_id')::uuid;
    if body_value is null or length(body_value) not between 1 and 20000 then raise exception 'note text required'; end if;
    if num_nonnulls(inquiry_link,person_link)<>1 then raise exception 'select one note subject'; end if;
    if (inquiry_link is not null and not exists(select 1 from public.inquiries where workspace_id=workspace and id=inquiry_link)) or
       (person_link is not null and not exists(select 1 from public.people where workspace_id=workspace and id=person_link)) then raise exception 'invalid note subject'; end if;
    if entity_id is null then
      insert into public.notes(workspace_id,inquiry_id,person_id,author_id,body) values(workspace,inquiry_link,person_link,auth.uid(),body_value) returning id,version into record_id,next_version;
      event_name:='note_added';
    else
      select * into old_note from public.notes where workspace_id=workspace and id=entity_id;
      if old_note.id is null or expected_version is null or old_note.version<>expected_version then raise exception 'conflict'; end if;
      if old_note.inquiry_id is distinct from inquiry_link or old_note.person_id is distinct from person_link then raise exception 'note subject cannot change'; end if;
      update public.notes set body=body_value,updated_at=now(),version=version+1 where id=entity_id returning version into next_version;
      event_name:='note_edited';
    end if;
    insert into public.note_revisions(workspace_id,note_id,version,body,edited_by) values(workspace,record_id,next_version,body_value,auth.uid());
    details:=jsonb_build_object('inquiry_id',inquiry_link,'person_id',person_link,'version',next_version);

  elsif entity_kind='company' then
    name_value:=btrim(payload->>'name');
    if name_value is null or length(name_value) not between 1 and 200 then raise exception 'company name required'; end if;
    if length(coalesce(payload->>'domain',''))>253 then raise exception 'invalid company domain'; end if;
    if entity_id is null then
      insert into public.companies(workspace_id,name,domain) values(workspace,name_value,nullif(lower(btrim(payload->>'domain')),'')) returning id,version into record_id,next_version;
      event_name:='company_created';
    else
      select * into old_company from public.companies where workspace_id=workspace and id=entity_id;
      if old_company.id is null or expected_version is null or old_company.version<>expected_version then raise exception 'conflict'; end if;
      update public.companies set name=name_value,domain=nullif(lower(btrim(payload->>'domain')),''),updated_at=now(),version=version+1 where id=entity_id returning version into next_version;
      event_name:='company_updated';
    end if;

  elsif entity_kind='person' then
    select * into old_person from public.people where workspace_id=workspace and id=entity_id;
    if old_person.id is null or expected_version is null or old_person.version<>expected_version then raise exception 'conflict'; end if;
    name_value:=btrim(payload->>'name'); email_value:=nullif(lower(btrim(payload->>'email')),''); company_link:=(payload->>'company_id')::uuid;
    status_value:=payload->>'lead_status';
    if name_value is null or length(name_value) not between 1 and 200 then raise exception 'person name required'; end if;
    if email_value is not null and (length(email_value)>254 or email_value !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$') then raise exception 'invalid contact email'; end if;
    if length(coalesce(payload->>'phone',''))>100 then raise exception 'invalid phone'; end if;
    if company_link is not null and not exists(select 1 from public.companies where workspace_id=workspace and id=company_link) then raise exception 'invalid company'; end if;
    if status_value is null or status_value not in ('new','contacted','qualified','customer','not_a_fit') then raise exception 'invalid lead status'; end if;
    update public.people set name=name_value,email=email_value,phone=nullif(btrim(payload->>'phone'),''),company_id=company_link,lead_status=status_value,updated_at=now(),version=version+1 where id=entity_id returning version into next_version;
    event_name:='person_updated'; details:=jsonb_build_object('old_lead_status',old_person.lead_status,'new_lead_status',status_value,'old_company_id',old_person.company_id,'new_company_id',company_link);

  elsif entity_kind='inquiry' then
    select * into old_inquiry from public.inquiries where workspace_id=workspace and id=entity_id;
    if old_inquiry.id is null or expected_version is null or old_inquiry.version<>expected_version then raise exception 'conflict'; end if;
    status_value:=payload->>'status'; name_value:=null; body_value:=null;
    if status_value is null or status_value not in ('new','in_progress','closed') then raise exception 'invalid inquiry status'; end if;
    if status_value='closed' then
      name_value:=nullif(btrim(payload->>'disposition'),''); body_value:=nullif(btrim(payload->>'follow_up_waiver'),'');
      if name_value is null or length(name_value)>2000 or length(body_value)>2000 then raise exception 'closure disposition required'; end if;
      if body_value is null and (exists(select 1 from public.tasks where workspace_id=workspace and inquiry_id=entity_id and status='open') or
        not exists(select 1 from public.tasks where workspace_id=workspace and inquiry_id=entity_id and status='completed')) then raise exception 'complete follow-up or explain closure'; end if;
    end if;
    update public.inquiries set status=status_value,disposition=name_value,follow_up_waiver=body_value,updated_at=now(),version=version+1 where id=entity_id returning version into next_version;
    event_name:='inquiry_status_changed'; details:=jsonb_build_object('old_status',old_inquiry.status,'new_status',status_value);
  end if;
  perform private.record_event(workspace,event_name,record_id,details);
  result:=jsonb_build_object('id',record_id,'version',next_version);
  insert into private.mutation_receipts(workspace_id,actor_id,request_id,operation,input_hash,result) values(workspace,auth.uid(),request_id,'save_native',digest,result);
  return result;
end $$;

create function public.search_workspace(workspace uuid, search_text text, page_number integer default 0, entity_filter text default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb; needle text:=lower(btrim(search_text)); begin
  if not private.has_role(workspace) then raise exception 'access_denied'; end if;
  if needle is null or length(needle) not between 1 and 200 or page_number is null or page_number<0 or page_number>10000 then raise exception 'invalid search'; end if;
  if entity_filter is not null and entity_filter not in ('person','company','inquiry','task') then raise exception 'invalid entity'; end if;
  with candidates as (
    select 'person' kind,id,name title,coalesce(email,'') detail,id target_id from public.people where workspace_id=workspace and strpos(lower(name||' '||coalesce(email,'')||' '||coalesce(phone,'')),needle)>0
    union all select 'company',id,name,coalesce(domain,''),id from public.companies where workspace_id=workspace and strpos(lower(name||' '||coalesce(domain,'')),needle)>0
    union all select 'inquiry',id,left(message,100),status,id from public.inquiries where workspace_id=workspace and strpos(lower(message),needle)>0
    union all select 'task',id,title,status,inquiry_id from public.tasks where workspace_id=workspace and strpos(lower(title),needle)>0
  ), matches as (select * from candidates where entity_filter is null or kind=entity_filter), page as (select * from matches order by kind,title,id limit 25 offset page_number*25)
  select jsonb_build_object('total',(select count(*) from matches),'results',coalesce((select jsonb_agg(to_jsonb(page)) from page),'[]'::jsonb)) into result;
  return result;
end $$;

-- STABLE and one SQL expression give the export a consistent read snapshot.
-- Table allowlist excludes private credentials, state, deliveries, jobs and receipts.
create function public.export_workspace(workspace uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb; begin
  if not private.has_role(workspace,array['owner','admin']) then raise exception 'access_denied'; end if;
  select jsonb_build_object('format_version',1,'exported_at',now(),
    'workspace',(select to_jsonb(w) from public.workspaces w where id=workspace),
    'memberships',coalesce((select jsonb_agg(to_jsonb(t) order by user_id) from public.memberships t where workspace_id=workspace),'[]'::jsonb),
    'companies',coalesce((select jsonb_agg(to_jsonb(t) order by id) from public.companies t where workspace_id=workspace),'[]'::jsonb),
    'people',coalesce((select jsonb_agg(to_jsonb(t) order by id) from public.people t where workspace_id=workspace),'[]'::jsonb),
    'inquiries',coalesce((select jsonb_agg(to_jsonb(t) order by id) from public.inquiries t where workspace_id=workspace),'[]'::jsonb),
    'tasks',coalesce((select jsonb_agg(to_jsonb(t) order by id) from public.tasks t where workspace_id=workspace),'[]'::jsonb),
    'task_revisions',coalesce((select jsonb_agg(to_jsonb(t) order by id) from public.task_revisions t where workspace_id=workspace),'[]'::jsonb),
    'notes',coalesce((select jsonb_agg(to_jsonb(t) order by id) from public.notes t where workspace_id=workspace),'[]'::jsonb),
    'note_revisions',coalesce((select jsonb_agg(to_jsonb(t) order by id) from public.note_revisions t where workspace_id=workspace),'[]'::jsonb),
    'activities',coalesce((select jsonb_agg(to_jsonb(t) order by id) from public.activities t where workspace_id=workspace),'[]'::jsonb),
    'audit_entries',coalesce((select jsonb_agg(to_jsonb(t) order by id) from public.audit_entries t where workspace_id=workspace),'[]'::jsonb),
    'connections',coalesce((select jsonb_agg(to_jsonb(t) order by id) from public.connections t where workspace_id=workspace),'[]'::jsonb),
    'source_objects',coalesce((select jsonb_agg(to_jsonb(t) order by id) from public.source_objects t where workspace_id=workspace),'[]'::jsonb),
    'appointments',coalesce((select jsonb_agg(to_jsonb(t) order by id) from public.appointments t where workspace_id=workspace),'[]'::jsonb),
    'message_contexts',coalesce((select jsonb_agg(to_jsonb(t) order by id) from public.message_contexts t where workspace_id=workspace),'[]'::jsonb),
    'external_identities',coalesce((select jsonb_agg(to_jsonb(t) order by id) from public.external_identities t where workspace_id=workspace),'[]'::jsonb)
  ) into result;
  return result;
end $$;
revoke all on function public.save_native(uuid,uuid,text,uuid,integer,jsonb),public.search_workspace(uuid,text,integer,text),public.export_workspace(uuid) from public,anon;
grant execute on function public.save_native(uuid,uuid,text,uuid,integer,jsonb),public.search_workspace(uuid,text,integer,text),public.export_workspace(uuid) to authenticated;
commit;
