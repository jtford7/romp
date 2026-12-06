begin;
create table private.mutation_receipts (
  workspace_id uuid not null references public.workspaces(id),
  actor_id uuid not null references auth.users(id),
  request_id uuid not null,
  operation text not null,
  input_hash bytea not null,
  result jsonb not null,
  created_at timestamptz not null default now(),
  primary key(workspace_id,actor_id,request_id)
);
revoke all on private.mutation_receipts from public,anon,authenticated;

create function public.capture_inquiry(
  workspace uuid, request_id uuid, contact_name text, contact_email text, inquiry_message text,
  identity_choice text default 'auto', chosen_person uuid default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  clean_name text:=btrim(contact_name);
  clean_email text:=nullif(lower(btrim(contact_email)),'');
  clean_message text:=btrim(inquiry_message);
  digest bytea; receipt private.mutation_receipts; result jsonb;
  matches integer; candidates jsonb; person public.people; inquiry_id uuid;
begin
  perform 1 from public.workspaces where id=workspace for update;
  if not private.has_role(workspace) then raise exception 'access_denied'; end if;
  if request_id is null then raise exception 'invalid request id'; end if;
  if clean_name is null or length(clean_name) not between 1 and 200 then raise exception 'invalid contact name'; end if;
  if clean_message is null or length(clean_message) not between 1 and 20000 then raise exception 'invalid inquiry message'; end if;
  if clean_email is not null and (length(clean_email)>254 or clean_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$') then raise exception 'invalid contact email'; end if;
  if identity_choice is null or identity_choice not in ('auto','existing','new') then raise exception 'invalid identity choice'; end if;
  if (identity_choice='existing' and chosen_person is null) or (identity_choice<>'existing' and chosen_person is not null) then raise exception 'invalid person selection'; end if;
  digest:=sha256(convert_to(jsonb_build_array(clean_name,clean_email,clean_message,identity_choice,chosen_person)::text,'UTF8'));
  select * into receipt from private.mutation_receipts r where r.workspace_id=workspace and r.actor_id=auth.uid() and r.request_id=capture_inquiry.request_id;
  if found then
    if receipt.operation<>'capture_inquiry' or receipt.input_hash<>digest then raise exception 'request conflict'; end if;
    return receipt.result;
  end if;

  if identity_choice='existing' then
    select * into person from public.people p where p.workspace_id=workspace and p.id=chosen_person;
    if person.id is null or clean_email is null or person.email is distinct from clean_email then raise exception 'invalid person selection'; end if;
  elsif identity_choice='auto' and clean_email is not null then
    select count(*) into matches from public.people p where p.workspace_id=workspace and p.email=clean_email;
    if matches=1 then
      select * into person from public.people p where p.workspace_id=workspace and p.email=clean_email;
    end if;
    if matches>1 or (matches=1 and lower(regexp_replace(person.name,'\s+',' ','g'))<>lower(regexp_replace(clean_name,'\s+',' ','g'))) then
      select coalesce(jsonb_agg(row_to_json(p)),'[]'::jsonb) into candidates from
        (select id,name,email from public.people where workspace_id=workspace and email=clean_email order by created_at,id limit 50) p;
      return jsonb_build_object('status','review_required','candidates',candidates,'match_count',matches);
    end if;
  end if;
  -- No email means no automatic name-based merge. Explicit 'new' also comes here.
  if person.id is null then
    insert into public.people(workspace_id,name,email) values(workspace,clean_name,clean_email) returning * into person;
  end if;
  insert into public.inquiries(workspace_id,person_id,company_id,message,created_by)
    values(workspace,person.id,person.company_id,clean_message,auth.uid()) returning id into inquiry_id;
  perform private.record_event(workspace,'inquiry_captured',inquiry_id,jsonb_build_object('person_id',person.id,'identity_choice',identity_choice));
  result:=jsonb_build_object('status','saved','inquiry_id',inquiry_id,'person_id',person.id);
  insert into private.mutation_receipts(workspace_id,actor_id,request_id,operation,input_hash,result)
    values(workspace,auth.uid(),request_id,'capture_inquiry',digest,result);
  return result;
end $$;

create function public.relink_inquiry_person(workspace uuid, inquiry uuid, person uuid, expected_version integer)
returns void language plpgsql security definer set search_path='' as $$
declare old_inquiry public.inquiries; target public.people; begin
  perform 1 from public.workspaces where id=workspace for update;
  if not private.has_role(workspace) then raise exception 'access_denied'; end if;
  select * into old_inquiry from public.inquiries where workspace_id=workspace and id=inquiry for update;
  if old_inquiry.id is null or expected_version is null or old_inquiry.version<>expected_version then raise exception 'conflict'; end if;
  select * into target from public.people where workspace_id=workspace and id=person;
  if target.id is null then raise exception 'invalid person selection'; end if;
  if old_inquiry.person_id=person then return; end if;
  update public.inquiries set person_id=person,company_id=target.company_id,version=version+1,updated_at=now() where id=inquiry;
  perform private.record_event(workspace,'inquiry_person_corrected',inquiry,
    jsonb_build_object('old_person_id',old_inquiry.person_id,'new_person_id',person));
end $$;

revoke all on function public.capture_inquiry(uuid,uuid,text,text,text,text,uuid),public.relink_inquiry_person(uuid,uuid,uuid,integer) from public,anon;
grant execute on function public.capture_inquiry(uuid,uuid,text,text,text,text,uuid),public.relink_inquiry_person(uuid,uuid,uuid,integer) to authenticated;
commit;
