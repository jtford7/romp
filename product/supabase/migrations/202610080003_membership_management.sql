begin;
create function public.change_member_role(workspace uuid, member_user uuid, new_role text, expected_version integer)
returns void language plpgsql security definer set search_path='' as $$
declare target public.memberships; begin
  perform 1 from public.workspaces where id=workspace for update;
  if not private.has_role(workspace,array['owner','admin']) then raise exception 'access_denied'; end if;
  select * into target from public.memberships where workspace_id=workspace and user_id=member_user for update;
  if target.user_id is null or expected_version is null or target.version<>expected_version or target.status<>'active' then raise exception 'conflict'; end if;
  if target.role='owner' then raise exception 'owner protected'; end if;
  if new_role is null or new_role not in ('member','admin') then raise exception 'invalid role'; end if;
  if target.role=new_role then return; end if;
  update public.memberships set role=new_role,version=version+1,updated_at=now() where workspace_id=workspace and user_id=member_user;
  -- Removed administrative authority must not leave queued invitations usable.
  if new_role='member' then
    update private.invitations set expires_at=now() where workspace_id=workspace and created_by=member_user and accepted_at is null;
  end if;
  perform private.record_event(workspace,'member_role_changed',member_user,jsonb_build_object('old_role',target.role,'new_role',new_role));
end $$;

create function public.restore_member(workspace uuid, member_user uuid, expected_version integer)
returns void language plpgsql security definer set search_path='' as $$
declare target public.memberships; begin
  perform 1 from public.workspaces where id=workspace for update;
  if not private.has_role(workspace,array['owner','admin']) then raise exception 'access_denied'; end if;
  select * into target from public.memberships where workspace_id=workspace and user_id=member_user for update;
  if target.user_id is null or expected_version is null or target.version<>expected_version or target.status<>'revoked' then raise exception 'conflict'; end if;
  if target.role='owner' then raise exception 'owner protected'; end if;
  -- Restoration is deliberate and least-privilege. Promotion is a separate action.
  update public.memberships set role='member',status='active',version=version+1,updated_at=now() where workspace_id=workspace and user_id=member_user;
  -- Provider connections stay suspended until separately reauthorized.
  perform private.record_event(workspace,'member_restored',member_user,jsonb_build_object('role','member'));
end $$;

revoke all on function public.change_member_role(uuid,uuid,text,integer),public.restore_member(uuid,uuid,integer) from public,anon;
grant execute on function public.change_member_role(uuid,uuid,text,integer),public.restore_member(uuid,uuid,integer) to authenticated;
commit;
