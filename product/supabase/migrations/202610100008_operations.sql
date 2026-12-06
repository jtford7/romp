-- Phase 5 operations: backup records, alert state and administrator setup status.
-- Additive only, so the previous application release keeps working against this schema.
begin;
create table private.backup_runs (
  id uuid primary key default gen_random_uuid(),
  kind text not null check(kind in ('backup','restore_drill')),
  status text not null check(status in ('succeeded','failed')),
  schema_fingerprint text not null, archive_sha256 text, row_total bigint not null default 0,
  detail text, recorded_at timestamptz not null default now()
);
create index backup_runs_recent on private.backup_runs(kind,status,recorded_at desc);
-- One row per alert condition. Notifications are sent on state change, not on every check.
create table private.alert_state (
  alert_key text primary key, active boolean not null, severity text not null check(severity in ('warning','critical')),
  summary text not null, first_seen_at timestamptz not null default now(), changed_at timestamptz not null default now()
);

create function public.workspace_setup(workspace uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$begin
  if not private.has_role(workspace,array['owner','admin']) then raise exception 'access_denied'; end if;
  return jsonb_build_object(
    'active_members',(select count(*) from public.memberships where workspace_id=workspace and status='active'),
    'pending_invitations',(select count(*) from private.invitations where workspace_id=workspace and accepted_at is null and expires_at>now()),
    'connections',(select count(*) from public.connections where workspace_id=workspace and status<>'disconnected'),
    'synced_connections',(select count(*) from public.connections where workspace_id=workspace and last_successful_sync is not null and status in ('connected','stale')),
    'attention_connections',(select count(*) from public.connections where workspace_id=workspace and status in ('failed','suspended','stale')),
    'inquiries',(select count(*) from public.inquiries where workspace_id=workspace),
    'tasks',(select count(*) from public.tasks where workspace_id=workspace),
    'exported',exists(select 1 from public.audit_entries where workspace_id=workspace and action='workspace_exported'));
end$$;
revoke all on function public.workspace_setup(uuid) from public,anon;
grant execute on function public.workspace_setup(uuid) to authenticated;

-- Record administrator exports so setup can confirm the recovery copy step was exercised.
create function public.record_workspace_export(workspace uuid) returns void
language plpgsql security definer set search_path='' as $$begin
  if not private.has_role(workspace,array['owner','admin']) then raise exception 'access_denied'; end if;
  perform private.record_event(workspace,'workspace_exported',workspace);
end$$;
revoke all on function public.record_workspace_export(uuid) from public,anon;
grant execute on function public.record_workspace_export(uuid) to authenticated;
commit;
