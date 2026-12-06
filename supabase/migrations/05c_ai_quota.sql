-- =====================================================================
-- 05c: hạn mức AI theo ngày. Chạy SAU 05b. Chạy đúng 1 lần.
-- =====================================================================

create table public.ai_usage (
  user_id uuid not null references public.profiles(id) on delete cascade,
  day     date not null default ((now() at time zone 'Asia/Ho_Chi_Minh')::date),
  used    int  not null default 0 check (used >= 0),
  primary key (user_id, day)
);

alter table public.ai_usage enable row level security;
create policy ai_usage_select on public.ai_usage for select to authenticated
  using (user_id = (select auth.uid()));
revoke all on public.ai_usage from anon, authenticated;
grant select on public.ai_usage to authenticated;

update public.app_settings
   set value = value || '{"ai_student_per_day":20,"ai_teacher_per_day":100}'::jsonb, updated_at = now()
 where key = 'limits';

create function public.take_ai_quota() returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_lim int; v_used int;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if public.is_banned() then raise exception 'banned'; end if;
  v_lim := case when public.is_teacher() then public._limit('ai_teacher_per_day') else public._limit('ai_student_per_day') end;
  if v_lim <= 0 then raise exception 'quota_ai_reached'; end if;

  insert into public.ai_usage (user_id, day, used)
  values (v_uid, (now() at time zone 'Asia/Ho_Chi_Minh')::date, 1)
  on conflict (user_id, day) do update set used = public.ai_usage.used + 1
    where public.ai_usage.used < v_lim
  returning used into v_used;

  if v_used is null then raise exception 'quota_ai_reached'; end if;
  return jsonb_build_object('used', v_used, 'limit', v_lim);
end $$;

revoke all on function public.take_ai_quota() from public, anon, authenticated;
grant execute on function public.take_ai_quota() to authenticated;

create or replace function public.admin_set_limits(p_limits jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare k text; v jsonb;
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  if p_limits is null or jsonb_typeof(p_limits) <> 'object' then raise exception 'bad_limits'; end if;
  for k, v in select * from jsonb_each(p_limits) loop
    if k not in ('student_total', 'student_pending', 'teacher_total', 'teacher_pending', 'daily_submits', 'feedback_per_day',
                 'ai_student_per_day', 'ai_teacher_per_day')
       or jsonb_typeof(v) <> 'number' or (v #>> '{}') !~ '^[0-9]{1,4}$' then
      raise exception 'bad_limits';
    end if;
  end loop;
  update public.app_settings set value = value || p_limits, updated_at = now() where key = 'limits';
end $$;
