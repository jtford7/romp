-- Phase 7 self-service administration: pending invitations and ownership transfer. Additive only.
begin;
create function public.list_invitations(workspace uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$begin
  if not private.has_role(workspace,array['owner','admin']) then raise exception 'access_denied'; end if;
  -- Token hashes never leave the database.
  return coalesce((select jsonb_agg(jsonb_build_object('id',i.id,'email',i.email,'role',i.role,'expires_at',i.expires_at,'created_by',m.display_name) order by i.expires_at)
    from private.invitations i join public.memberships m on m.workspace_id=i.workspace_id and m.user_id=i.created_by
    where i.workspace_id=workspace and i.accepted_at is null and i.expires_at>now()),'[]'::jsonb);
end$$;

-- Cancelling expires the code, matching how member revocation retires that member's invitations.
create function public.cancel_invitation(workspace uuid, invitation uuid) returns void
language plpgsql security definer set search_path='' as $$begin
  perform 1 from public.workspaces where id=workspace for update;
  if not private.has_role(workspace,array['owner','admin']) then raise exception 'access_denied'; end if;
  update private.invitations set expires_at=now() where id=invitation and workspace_id=workspace and accepted_at is null and expires_at>now();
  if not found then raise exception 'conflict'; end if;
  perform private.record_event(workspace,'invitation_cancelled',invitation);
end$$;

-- Exactly one owner at all times: the current owner hands over and becomes an administrator.
create function public.transfer_ownership(workspace uuid, new_owner uuid, expected_version integer) returns void
language plpgsql security definer set search_path='' as $$declare target public.memberships;begin
  perform 1 from public.workspaces where id=workspace for update;
  if not private.has_role(workspace,array['owner']) then raise exception 'access_denied'; end if;
  select * into target from public.memberships where workspace_id=workspace and user_id=new_owner for update;
  if target.user_id is null or target.status<>'active' or target.role='owner' or expected_version is null or target.version<>expected_version then raise exception 'conflict'; end if;
  update public.memberships set role='admin',version=version+1,updated_at=now() where workspace_id=workspace and user_id=auth.uid();
  update public.memberships set role='owner',version=version+1,updated_at=now() where workspace_id=workspace and user_id=new_owner;
  perform private.record_event(workspace,'ownership_transferred',new_owner);
end$$;
revoke all on function public.list_invitations(uuid),public.cancel_invitation(uuid,uuid),public.transfer_ownership(uuid,uuid,integer) from public,anon;
grant execute on function public.list_invitations(uuid),public.cancel_invitation(uuid,uuid),public.transfer_ownership(uuid,uuid,integer) to authenticated;
commit;
