-- Workspace foundation. All browser mutations go through checked transactions.
begin;
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 100),
  time_zone text not null default 'UTC',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1
);
create table public.memberships (
  workspace_id uuid not null references public.workspaces(id),
  user_id uuid not null references auth.users(id),
  display_name text not null check (length(display_name) between 1 and 120),
  role text not null check (role in ('owner','admin','member')),
  status text not null default 'active' check (status in ('active','revoked')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  primary key (workspace_id, user_id)
);
create index memberships_user on public.memberships(user_id, status);
create function private.has_role(w uuid, roles text[] default array['owner','admin','member'])
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.memberships
    where workspace_id=w and user_id=auth.uid() and status='active' and role=any(roles));
$$;
-- Needed for RLS execution; private is not exposed through the Data API.
grant usage on schema private to authenticated;
grant execute on function private.has_role(uuid,text[]) to authenticated;

create table public.companies (
  id uuid primary key default gen_random_uuid(), workspace_id uuid not null references public.workspaces(id),
  name text not null check (length(btrim(name)) between 1 and 200), domain text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), version integer not null default 1,
  unique(workspace_id,id)
);
create table public.people (
  id uuid primary key default gen_random_uuid(), workspace_id uuid not null references public.workspaces(id),
  name text not null check (length(btrim(name)) between 1 and 200), email text, phone text, company_id uuid,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), version integer not null default 1,
  check(email is null or email=lower(btrim(email))), unique(workspace_id,id),
  foreign key(workspace_id,company_id) references public.companies(workspace_id,id)
);
create index people_email on public.people(workspace_id,email);
create table public.connections (
  id uuid primary key default gen_random_uuid(), workspace_id uuid not null references public.workspaces(id),
  provider text not null, adapter_version text not null, connected_by uuid not null,
  status text not null default 'pending' check(status in ('pending','connected','stale','failed','suspended','disconnected')),
  last_successful_sync timestamptz,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), version integer not null default 1,
  unique(workspace_id,id), foreign key(workspace_id,connected_by) references public.memberships(workspace_id,user_id)
);
-- Account, resource and scope details are intentionally not exposed in the member summary.
create table private.connection_credentials (
  connection_id uuid primary key references public.connections(id),
  encrypted_tokens bytea not null, key_version text not null, expires_at timestamptz,
  external_account_id text not null, granted_scopes text[] not null,
  selected_resources jsonb not null default '[]', sharing_confirmed_at timestamptz,
  import_window jsonb
);
create table public.source_objects (
  id uuid primary key default gen_random_uuid(), workspace_id uuid not null references public.workspaces(id),
  connection_id uuid not null, object_type text not null, source_id text not null,
  source_version text, source_time timestamptz, imported_at timestamptz not null default now(), source_url text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), version integer not null default 1,
  unique(workspace_id,id), unique(connection_id,object_type,source_id),
  foreign key(workspace_id,connection_id) references public.connections(workspace_id,id)
);
create table public.inquiries (
  id uuid primary key default gen_random_uuid(), workspace_id uuid not null references public.workspaces(id),
  person_id uuid, company_id uuid, source_object_id uuid, message text not null check(length(btrim(message)) between 1 and 20000),
  status text not null default 'new' check(status in ('new','in_progress','closed')), disposition text,
  occurred_at timestamptz, created_by uuid not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), version integer not null default 1,
  unique(workspace_id,id), check(status<>'closed' or length(btrim(disposition))>0 and disposition is not null),
  foreign key(workspace_id,person_id) references public.people(workspace_id,id),
  foreign key(workspace_id,company_id) references public.companies(workspace_id,id),
  foreign key(workspace_id,source_object_id) references public.source_objects(workspace_id,id),
  foreign key(workspace_id,created_by) references public.memberships(workspace_id,user_id)
);
create table public.tasks (
  id uuid primary key default gen_random_uuid(), workspace_id uuid not null references public.workspaces(id),
  inquiry_id uuid, person_id uuid, title text not null check(length(btrim(title)) between 1 and 200),
  assignee_id uuid not null, due_date date not null,
  status text not null default 'open' check(status in ('open','completed')),
  completed_by uuid, completed_at timestamptz, completion_note text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), version integer not null default 1,
  unique(workspace_id,id),
  check((status='open' and completed_by is null and completed_at is null and completion_note is null) or
    (status='completed' and completed_by is not null and completed_at is not null and completion_note is not null and length(btrim(completion_note))>0)),
  foreign key(workspace_id,inquiry_id) references public.inquiries(workspace_id,id),
  foreign key(workspace_id,person_id) references public.people(workspace_id,id),
  foreign key(workspace_id,assignee_id) references public.memberships(workspace_id,user_id),
  foreign key(workspace_id,completed_by) references public.memberships(workspace_id,user_id)
);
create table public.notes (
  id uuid primary key default gen_random_uuid(), workspace_id uuid not null references public.workspaces(id),
  inquiry_id uuid, person_id uuid, author_id uuid not null, body text not null check(length(btrim(body)) between 1 and 20000),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), version integer not null default 1,
  unique(workspace_id,id), check(num_nonnulls(inquiry_id,person_id)=1),
  foreign key(workspace_id,inquiry_id) references public.inquiries(workspace_id,id),
  foreign key(workspace_id,person_id) references public.people(workspace_id,id),
  foreign key(workspace_id,author_id) references public.memberships(workspace_id,user_id)
);
create table public.activities (
  id uuid primary key default gen_random_uuid(), workspace_id uuid not null references public.workspaces(id),
  actor_id uuid, event_type text not null, subject_id uuid not null,
  occurred_at timestamptz not null default now(), recorded_at timestamptz not null default now(),
  foreign key(workspace_id,actor_id) references public.memberships(workspace_id,user_id)
);
create index activities_feed on public.activities(workspace_id,recorded_at desc);
create table public.audit_entries (
  id uuid primary key default gen_random_uuid(), workspace_id uuid not null references public.workspaces(id),
  actor_id uuid, action text not null, subject_id uuid not null, safe_details jsonb not null default '{}',
  correlation_id uuid not null default gen_random_uuid(), recorded_at timestamptz not null default now(),
  foreign key(workspace_id,actor_id) references public.memberships(workspace_id,user_id)
);
create table private.invitations (
  id uuid primary key default gen_random_uuid(), workspace_id uuid not null references public.workspaces(id),
  email text not null, role text not null check(role in ('admin','member')),
  token_hash bytea not null unique, created_by uuid not null,
  expires_at timestamptz not null default now()+interval '7 days', accepted_at timestamptz,
  foreign key(workspace_id,created_by) references public.memberships(workspace_id,user_id)
);
create table private.deliveries (
  id uuid primary key default gen_random_uuid(), connection_id uuid not null references public.connections(id),
  delivery_id text not null, verified_at timestamptz not null, received_at timestamptz not null default now(),
  payload jsonb not null, status text not null default 'pending' check(status in ('pending','processed','failed')),
  unique(connection_id,delivery_id)
);
create table private.sync_jobs (
  id uuid primary key default gen_random_uuid(), connection_id uuid not null references public.connections(id),
  status text not null default 'pending' check(status in ('pending','processing','retry_scheduled','succeeded','failed')),
  cursor jsonb, attempts integer not null default 0 check(attempts>=0), lease_expires_at timestamptz,
  next_run_at timestamptz not null default now(), sanitized_failure text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);

-- Default deny. Browser gets read access only; RPCs own the write transaction.
do $$ declare t text; begin
  foreach t in array array['workspaces','memberships','companies','people','connections','source_objects','inquiries','tasks','notes','activities','audit_entries'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from anon, authenticated',t);
    execute format('grant select on public.%I to authenticated',t);
    if t='workspaces' then
      execute 'create policy workspace_read on public.workspaces for select to authenticated using (private.has_role(id))';
    elsif t='audit_entries' then
      execute 'create policy audit_read on public.audit_entries for select to authenticated using (private.has_role(workspace_id,array[''owner'',''admin'']))';
    else
      execute format('create policy member_read on public.%I for select to authenticated using (private.has_role(workspace_id))',t);
    end if;
  end loop;
end $$;
revoke all on all tables in schema private from public, anon, authenticated;

create function private.record_event(w uuid, action_name text, subject uuid, details jsonb default '{}')
returns void language plpgsql set search_path='' as $$ begin
  insert into public.activities(workspace_id,actor_id,event_type,subject_id) values(w,auth.uid(),action_name,subject);
  insert into public.audit_entries(workspace_id,actor_id,action,subject_id,safe_details) values(w,auth.uid(),action_name,subject,details);
end $$;

create function public.create_workspace(workspace_name text, workspace_time_zone text default 'UTC')
returns uuid language plpgsql security definer set search_path='' as $$
declare w uuid; user_name text; begin
  if auth.uid() is null then raise exception 'access_denied'; end if;
  if not exists(select 1 from pg_timezone_names where name=workspace_time_zone) then raise exception 'invalid time zone'; end if;
  select left(coalesce(nullif(raw_user_meta_data->>'full_name',''),email,'Teammate'),120) into user_name from auth.users where id=auth.uid();
  insert into public.workspaces(name,time_zone) values(btrim(workspace_name),workspace_time_zone) returning id into w;
  insert into public.memberships(workspace_id,user_id,display_name,role) values(w,auth.uid(),user_name,'owner');
  perform private.record_event(w,'workspace_created',w);
  return w;
end $$;

create function public.create_invitation(workspace uuid, invite_email text, invite_role text default 'member')
returns text language plpgsql security definer set search_path='' as $$
declare token text; begin
  -- Serialize administration per workspace, including concurrent revocation.
  perform 1 from public.workspaces where id=workspace for update;
  if not private.has_role(workspace,array['owner','admin']) then raise exception 'access_denied'; end if;
  if invite_role not in ('admin','member') or invite_role is null then raise exception 'invalid role'; end if;
  if invite_email is null or length(invite_email)>254 or btrim(invite_email) !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then raise exception 'invalid email'; end if;
  token:=gen_random_uuid()::text || gen_random_uuid()::text;
  insert into private.invitations(workspace_id,email,role,token_hash,created_by)
    values(workspace,lower(btrim(invite_email)),invite_role,sha256(convert_to(token,'UTF8')),auth.uid());
  perform private.record_event(workspace,'invitation_created',workspace,jsonb_build_object('role',invite_role));
  return token;
end $$;

create function public.accept_invitation(invitation_code text)
returns uuid language plpgsql security definer set search_path='' as $$
declare invitation private.invitations; user_email text; user_name text; w uuid; begin
  if auth.uid() is null then raise exception 'access_denied'; end if;
  select workspace_id into w from private.invitations where token_hash=sha256(convert_to(invitation_code,'UTF8'));
  perform 1 from public.workspaces where id=w for update;
  select * into invitation from private.invitations where token_hash=sha256(convert_to(invitation_code,'UTF8')) for update;
  select lower(email),left(coalesce(nullif(raw_user_meta_data->>'full_name',''),email,'Teammate'),120)
    into user_email,user_name from auth.users where id=auth.uid() and email_confirmed_at is not null;
  if invitation.id is null or invitation.accepted_at is not null or invitation.expires_at<=now()
    or user_email is null or invitation.email<>user_email
    or not exists(select 1 from public.memberships where workspace_id=w and user_id=invitation.created_by and status='active' and role in ('owner','admin'))
    then raise exception 'invalid invitation'; end if;
  -- An invite cannot overwrite an existing membership or restore revoked access.
  if exists(select 1 from public.memberships where workspace_id=w and user_id=auth.uid()) then raise exception 'invalid invitation'; end if;
  insert into public.memberships(workspace_id,user_id,display_name,role) values(w,auth.uid(),user_name,invitation.role);
  update private.invitations set accepted_at=now() where id=invitation.id;
  perform private.record_event(w,'member_joined',auth.uid());
  return w;
end $$;

create function public.revoke_member(workspace uuid, member_user uuid, expected_version integer)
returns void language plpgsql security definer set search_path='' as $$
declare target public.memberships; begin
  perform 1 from public.workspaces where id=workspace for update;
  if not private.has_role(workspace,array['owner','admin']) then raise exception 'access_denied'; end if;
  select * into target from public.memberships where workspace_id=workspace and user_id=member_user for update;
  if target.user_id is null or expected_version is null or target.version<>expected_version then raise exception 'conflict'; end if;
  if target.role='owner' then raise exception 'owner protected'; end if;
  if target.status<>'active' then raise exception 'conflict'; end if;
  update public.memberships set status='revoked',version=version+1,updated_at=now() where workspace_id=workspace and user_id=member_user;
  update public.connections set status='suspended',version=version+1,updated_at=now()
    where workspace_id=workspace and connected_by=member_user and status<>'disconnected';
  update private.invitations set expires_at=now() where workspace_id=workspace and created_by=member_user and accepted_at is null;
  perform private.record_event(workspace,'member_revoked',member_user);
end $$;

-- PostgreSQL gives PUBLIC execution by default; explicitly close every new function.
revoke all on function private.has_role(uuid,text[]) from public,anon;
revoke all on function private.record_event(uuid,text,uuid,jsonb) from public,anon,authenticated;
revoke all on function public.create_workspace(text,text) from public,anon;
revoke all on function public.create_invitation(uuid,text,text) from public,anon;
revoke all on function public.accept_invitation(text) from public,anon;
revoke all on function public.revoke_member(uuid,uuid,integer) from public,anon;
grant execute on function public.create_workspace(text,text), public.create_invitation(uuid,text,text),
  public.accept_invitation(text), public.revoke_member(uuid,uuid,integer) to authenticated;
commit;
