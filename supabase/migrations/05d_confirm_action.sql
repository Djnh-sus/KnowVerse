-- =====================================================================
-- 05d: hỗ trợ Edge Function confirm-action. Chạy SAU 05c. Chạy đúng 1 lần.
-- =====================================================================

create function public._confirm_begin(p_user uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r public.action_confirmations%rowtype;
begin
  insert into public.action_confirmations (user_id) values (p_user) on conflict (user_id) do nothing;
  select * into r from public.action_confirmations where user_id = p_user for update;

  if r.locked_until is not null and r.locked_until > now() then
    return jsonb_build_object('locked', true,
      'retry_after_sec', greatest(1, ceil(extract(epoch from (r.locked_until - now())))::int));
  end if;
  if r.locked_until is not null then r.failed_count := 0; end if;

  if r.failed_count >= 5 then
    update public.action_confirmations
       set locked_until = now() + interval '15 minutes', failed_count = 0 where user_id = p_user;
    return jsonb_build_object('locked', true, 'retry_after_sec', 900);
  end if;

  update public.action_confirmations
     set failed_count = r.failed_count + 1, locked_until = null where user_id = p_user;
  return jsonb_build_object('locked', false, 'attempt', r.failed_count + 1);
end $$;

create function public._confirm_fail(p_user uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r public.action_confirmations%rowtype;
begin
  select * into r from public.action_confirmations where user_id = p_user for update;
  if not found then return jsonb_build_object('locked', false, 'attempts_left', 4); end if;
  if r.locked_until is not null and r.locked_until > now() then
    return jsonb_build_object('locked', true,
      'retry_after_sec', greatest(1, ceil(extract(epoch from (r.locked_until - now())))::int));
  end if;
  if r.failed_count >= 5 then
    update public.action_confirmations
       set locked_until = now() + interval '15 minutes', failed_count = 0 where user_id = p_user;
    return jsonb_build_object('locked', true, 'retry_after_sec', 900);
  end if;
  return jsonb_build_object('locked', false, 'attempts_left', 5 - r.failed_count);
end $$;

create function public._confirm_ok(p_user uuid) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare v timestamptz;
begin
  update public.action_confirmations
     set confirmed_until = now() + interval '5 minutes', failed_count = 0, locked_until = null
   where user_id = p_user
  returning confirmed_until into v;
  if v is null then raise exception 'not_found'; end if;
  return v;
end $$;

revoke all on function public._confirm_begin(uuid), public._confirm_fail(uuid), public._confirm_ok(uuid)
  from public, anon, authenticated;
grant execute on function public._confirm_begin(uuid), public._confirm_fail(uuid), public._confirm_ok(uuid)
  to service_role;

create function public._confirm_refund(p_user uuid) returns void
language sql security definer set search_path = public as $$
  update public.action_confirmations set failed_count = greatest(failed_count - 1, 0) where user_id = p_user;
$$;
revoke all on function public._confirm_refund(uuid) from public, anon, authenticated;
grant execute on function public._confirm_refund(uuid) to service_role;
