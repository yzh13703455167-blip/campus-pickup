begin;

-- Share the courier row lock with password changes and admin resets. A login
-- verified against an old hash cannot create a session after a password change.
create or replace function public.start_courier_session(
  p_courier_id uuid,p_password_hash text,p_token_hash text,p_expires_at timestamptz
) returns boolean language plpgsql security invoker set search_path='' as $$
begin
  perform 1 from public.couriers where id=p_courier_id and enabled and password_hash=p_password_hash for update;
  if not found then return false; end if;
  delete from public.courier_sessions where courier_id=p_courier_id and expires_at<=now();
  insert into public.courier_sessions(token_hash,courier_id,expires_at) values(p_token_hash,p_courier_id,p_expires_at);
  return true;
end $$;

create or replace function public.change_courier_password(
  p_courier_id uuid,p_expected_hash text,p_new_hash text,p_session_hash text
) returns boolean language plpgsql security invoker set search_path='' as $$
begin
  perform 1 from public.couriers where id=p_courier_id and enabled and password_hash=p_expected_hash for update;
  if not found then return false; end if;
  perform 1 from public.courier_sessions
    where token_hash=p_session_hash and courier_id=p_courier_id and expires_at>clock_timestamp() for update;
  if not found then return false; end if;
  update public.couriers set password_hash=p_new_hash where id=p_courier_id;
  delete from public.courier_sessions where courier_id=p_courier_id;
  return true;
end $$;

revoke all on function public.start_courier_session(uuid,text,text,timestamptz) from public,anon,authenticated;
revoke all on function public.change_courier_password(uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.start_courier_session(uuid,text,text,timestamptz) to service_role;
grant execute on function public.change_courier_password(uuid,text,text,text) to service_role;
commit;
