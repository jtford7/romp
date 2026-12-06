begin;
create function public.list_native(workspace uuid, entity_kind text, page_number integer default 0)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb; begin
  if not private.has_role(workspace) then raise exception 'access_denied'; end if;
  if page_number is null or page_number<0 or page_number>10000 then raise exception 'invalid page'; end if;
  if entity_kind='task' then
    with rows as (
      select t.*,m.display_name owner_name,m.status owner_status from public.tasks t join public.memberships m on m.workspace_id=t.workspace_id and m.user_id=t.assignee_id where t.workspace_id=workspace
    ), page as (select * from rows order by status desc,due_date,id limit 25 offset page_number*25)
    select jsonb_build_object('total',(select count(*) from rows),'rows',coalesce((select jsonb_agg(to_jsonb(page)) from page),'[]'::jsonb)) into result;
  elsif entity_kind='person' then
    with rows as (
      select p.*,c.name company_name from public.people p left join public.companies c on c.workspace_id=p.workspace_id and c.id=p.company_id where p.workspace_id=workspace
    ), page as (select * from rows order by name,id limit 25 offset page_number*25)
    select jsonb_build_object('total',(select count(*) from rows),'rows',coalesce((select jsonb_agg(to_jsonb(page)) from page),'[]'::jsonb)) into result;
  elsif entity_kind='company' then
    with rows as (select * from public.companies where workspace_id=workspace), page as (select * from rows order by name,id limit 25 offset page_number*25)
    select jsonb_build_object('total',(select count(*) from rows),'rows',coalesce((select jsonb_agg(to_jsonb(page)) from page),'[]'::jsonb)) into result;
  else raise exception 'invalid entity'; end if;
  return result;
end $$;

create function public.native_context(workspace uuid, entity_kind text, entity_id uuid)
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
    'task_revisions',coalesce((select jsonb_agg(to_jsonb(t) order by recorded_at,id) from public.task_revisions t where t.workspace_id=workspace and t.task_id in (select id from related_tasks)),'[]'::jsonb),
    'notes',coalesce((select jsonb_agg(to_jsonb(n) order by created_at,id) from related_notes n),'[]'::jsonb),
    'note_revisions',coalesce((select jsonb_agg(to_jsonb(n) order by recorded_at,id) from public.note_revisions n where n.workspace_id=workspace and n.note_id in (select id from related_notes)),'[]'::jsonb),
    'members',coalesce((select jsonb_agg(to_jsonb(m) order by display_name,user_id) from public.memberships m where m.workspace_id=workspace),'[]'::jsonb),
    'activities',coalesce((select jsonb_agg(to_jsonb(a) order by recorded_at desc,id) from public.activities a where a.workspace_id=workspace and a.subject_id in (select id from subjects)),'[]'::jsonb)
  ) into result;
  return result;
end $$;
revoke all on function public.list_native(uuid,text,integer),public.native_context(uuid,text,uuid) from public,anon;
grant execute on function public.list_native(uuid,text,integer),public.native_context(uuid,text,uuid) to authenticated;
commit;
