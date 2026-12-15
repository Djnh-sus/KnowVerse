-- 06v_ai_quota_security_and_bonus.sql
-- 1) Thu hồi quyền gọi refund_ai_quota() từ authenticated; thay bằng refund_ai_quota_for_user(uuid) chỉ dành cho service_role.
-- 2) Trả kèm user_id trong take_ai_quota() để api/convert.js hoàn lượt chính xác mà không tốn thêm 1 chặng mạng.
-- 3) Thêm take_subject_visuals_quota() giới hạn mode='subject_visuals' cho Admin hoặc Quản lý trường chưa bị khóa và trừ quota.
-- 4) Cập nhật my_quota() cộng lượt thưởng đóng góp trong ngày (_today_ai_bonus) vào ai_limit.

revoke all on function public.refund_ai_quota() from public, anon, authenticated;

create or replace function public.refund_ai_quota_for_user(p_user uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_used int;
begin
  if p_user is null then
    raise exception 'invalid_user';
  end if;

  update public.ai_usage
     set used = greatest(0, used - 1)
   where user_id = p_user
     and day = (now() at time zone 'Asia/Ho_Chi_Minh')::date
  returning used into v_used;

  return jsonb_build_object(
    'user_id', p_user,
    'used', coalesce(v_used, 0)
  );
end;
$$;

revoke all on function public.refund_ai_quota_for_user(uuid) from public, anon, authenticated;
grant execute on function public.refund_ai_quota_for_user(uuid) to service_role;

create or replace function public.take_ai_quota()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_base int;
  v_bonus int;
  v_lim int;
  v_used int;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if public.is_banned() then raise exception 'banned'; end if;

  if public.is_admin() then
    return jsonb_build_object(
      'user_id', v_uid,
      'used', 0,
      'limit', 9999,
      'base_limit', 9999,
      'bonus', 0,
      'unlimited', true
    );
  end if;

  v_base := case when public.is_teacher() then public._limit('ai_teacher_per_day') else public._limit('ai_student_per_day') end;
  v_bonus := public._today_ai_bonus(v_uid);
  v_lim := v_base + v_bonus;
  if v_lim <= 0 then raise exception 'quota_ai_reached'; end if;

  insert into public.ai_usage (user_id, day, used)
  values (v_uid, (now() at time zone 'Asia/Ho_Chi_Minh')::date, 1)
  on conflict (user_id, day) do update set used = public.ai_usage.used + 1
    where public.ai_usage.used < v_lim
  returning used into v_used;

  if v_used is null then raise exception 'quota_ai_reached'; end if;
  return jsonb_build_object(
    'user_id', v_uid,
    'used', v_used,
    'limit', v_lim,
    'base_limit', v_base,
    'bonus', v_bonus,
    'unlimited', false
  );
end;
$$;

revoke all on function public.take_ai_quota() from public, anon, authenticated;
grant execute on function public.take_ai_quota() to authenticated;

create or replace function public.take_subject_visuals_quota()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_allowed boolean;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if public.is_banned() then raise exception 'banned'; end if;

  v_allowed := public.is_admin()
    or exists (select 1 from public.school_managers sm where sm.user_id = v_uid);
  if not v_allowed then
    raise exception 'forbidden';
  end if;

  return public.take_ai_quota();
end;
$$;

revoke all on function public.take_subject_visuals_quota() from public, anon, authenticated;
grant execute on function public.take_subject_visuals_quota() to authenticated;

create or replace function public.my_quota()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_admin boolean;
  v_t boolean;
  v_total int;
  v_pending int;
  v_daily int;
  v_ai_used int;
  v_ai_base int;
  v_ai_bonus int;
  v_ai_limit int;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  v_admin := public.is_admin();
  v_t := public.is_teacher();

  select count(*) into v_total from public.contributions where author_id = v_uid and state <> 'deleted';
  select count(*) into v_pending from public.revisions r join public.contributions c on c.id = r.contribution_id
   where c.author_id = v_uid and r.status = 'pending';
  select count(*) into v_daily from public.revisions r join public.contributions c on c.id = r.contribution_id
   where c.author_id = v_uid
     and r.submitted_at >= (date_trunc('day', now() at time zone 'Asia/Ho_Chi_Minh') at time zone 'Asia/Ho_Chi_Minh');

  select coalesce((select u.used from public.ai_usage u
                    where u.user_id = v_uid and u.day = (now() at time zone 'Asia/Ho_Chi_Minh')::date), 0)
    into v_ai_used;

  v_ai_base := case
    when v_admin then 9999
    when v_t then public._limit('ai_teacher_per_day')
    else public._limit('ai_student_per_day')
  end;
  v_ai_bonus := case when v_admin then 0 else coalesce(public._today_ai_bonus(v_uid), 0) end;
  v_ai_limit := case when v_admin then 9999 else v_ai_base + v_ai_bonus end;

  return jsonb_build_object(
    'is_admin', v_admin,
    'total_used', v_total,     'total_limit',   case when v_t then public._limit('teacher_total')   else public._limit('student_total')   end,
    'pending_used', v_pending, 'pending_limit', case when v_t then public._limit('teacher_pending') else public._limit('student_pending') end,
    'daily_used', v_daily,     'daily_limit',   public._limit('daily_submits'),
    'ai_used', v_ai_used,      'ai_limit',      v_ai_limit,
    'ai_base_limit', v_ai_base,
    'ai_bonus_today', v_ai_bonus,
    'ai_unlimited', v_admin
  );
end;
$$;

revoke all on function public.my_quota() from public, anon, authenticated;
grant execute on function public.my_quota() to authenticated;
