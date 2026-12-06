begin;
-- Type-aware source links prevent an email being attached as a calendar event.
alter table public.source_objects add constraint source_objects_typed_key unique(workspace_id,id,object_type);

create table public.appointments (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id),
  source_object_id uuid not null unique,
  source_type text not null default 'event' check(source_type='event'),
  person_id uuid,
  title text,
  status text not null check(status in ('confirmed','tentative','cancelled')),
  all_day boolean not null default false,
  start_at timestamptz, end_at timestamptz,
  start_date date, end_date date,
  original_start_zone text, original_end_zone text, calendar_time_zone text,
  recurring_event_id text, original_instance_start jsonb,
  organizer_email text, attendee_emails text[] not null default '{}',
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), version integer not null default 1,
  unique(workspace_id,id),
  foreign key(workspace_id,source_object_id,source_type) references public.source_objects(workspace_id,id,object_type),
  foreign key(workspace_id,person_id) references public.people(workspace_id,id),
  check(
    (status='cancelled' and num_nonnulls(start_at,end_at,start_date,end_date)=0) or
    (all_day and start_date is not null and end_date is not null and end_date>start_date and start_at is null and end_at is null) or
    (not all_day and start_at is not null and end_at is not null and end_at>start_at and start_date is null and end_date is null)
  )
);
create table public.message_contexts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id),
  source_object_id uuid not null unique,
  source_type text not null default 'message' check(source_type='message'),
  person_id uuid,
  state text not null default 'active' check(state in ('active','removed')),
  thread_id text, label_ids text[], subject text, sender text, recipient_to text[], recipient_cc text[],
  date_header text, message_id_header text, snippet text check(length(snippet)<=500),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), version integer not null default 1,
  unique(workspace_id,id),
  foreign key(workspace_id,source_object_id,source_type) references public.source_objects(workspace_id,id,object_type),
  foreign key(workspace_id,person_id) references public.people(workspace_id,id),
  check((state='active' and thread_id is not null and label_ids is not null) or
    (state='removed' and num_nonnulls(thread_id,label_ids,subject,sender,recipient_to,recipient_cc,date_header,message_id_header,snippet)=0))
);
create table public.external_identities (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id),
  connection_id uuid not null, provider_subject_id text not null,
  person_id uuid, reviewed_by uuid, reviewed_at timestamptz,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), version integer not null default 1,
  unique(workspace_id,id), unique(connection_id,provider_subject_id),
  foreign key(workspace_id,connection_id) references public.connections(workspace_id,id),
  foreign key(workspace_id,person_id) references public.people(workspace_id,id),
  foreign key(workspace_id,reviewed_by) references public.memberships(workspace_id,user_id),
  check((person_id is null and reviewed_by is null and reviewed_at is null) or
    (person_id is not null and reviewed_by is not null and reviewed_at is not null))
);

create table private.oauth_states (
  id uuid primary key default gen_random_uuid(),
  state_hash bytea not null unique,
  workspace_id uuid not null references public.workspaces(id),
  initiating_user_id uuid not null,
  initiating_session_id uuid not null,
  connector text not null check(connector in ('google-calendar','gmail')),
  encrypted_pkce_verifier bytea not null,
  key_version text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now()+interval '10 minutes',
  consumed_at timestamptz,
  foreign key(workspace_id,initiating_user_id) references public.memberships(workspace_id,user_id),
  check(octet_length(state_hash)=32),
  check(expires_at>created_at and expires_at<=created_at+interval '10 minutes')
);
revoke all on private.oauth_states from public,anon,authenticated;

do $$ declare t text; begin
  foreach t in array array['appointments','message_contexts','external_identities'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from public,anon,authenticated',t);
    execute format('grant select on public.%I to authenticated',t);
    execute format('create policy member_read on public.%I for select to authenticated using (private.has_role(workspace_id))',t);
    execute format('create index on public.%I(workspace_id)',t);
  end loop;
end $$;

-- Native tasks remain visible if an assignee is later revoked. New assignments
-- must target an active member; subsequent reassignment uses the same rule.
create function private.check_active_assignee() returns trigger
language plpgsql set search_path='' as $$ begin
  if not exists(select 1 from public.memberships where workspace_id=new.workspace_id and user_id=new.assignee_id and status='active') then
    raise exception 'assignee must be an active workspace member';
  end if;
  return new;
end $$;
revoke all on function private.check_active_assignee() from public,anon,authenticated;
create trigger active_task_assignee before insert or update of workspace_id,assignee_id on public.tasks
  for each row execute function private.check_active_assignee();
commit;
