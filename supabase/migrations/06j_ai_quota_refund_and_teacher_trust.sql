-- 06j_ai_quota_refund_and_teacher_trust.sql
-- 1) Miễn giới hạn AI/ngày cho Admin trong take_ai_quota() & my_quota()
-- 2) Thêm refund_ai_quota() hoàn lượt nguyên tử khi Gemini lỗi hoặc timeout
-- 3) Bổ sung quyền tin cậy tự duyệt cho GVCN (homeroom_teacher_id) ở scope = 'class'

create or replace function public.take_ai_quota()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_lim int;
  v_used int;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if public.is_banned() then raise exception 'banned'; end if;

  if public.is_admin() then
    return jsonb_build_object('used', 0, 'limit', 9999, 'unlimited', true);
  end if;

  v_lim := case when public.is_teacher() then public._limit('ai_teacher_per_day') else public._limit('ai_student_per_day') end;
  if v_lim <= 0 then raise exception 'quota_ai_reached'; end if;

  insert into public.ai_usage (user_id, day, used)
  values (v_uid, (now() at time zone 'Asia/Ho_Chi_Minh')::date, 1)
  on conflict (user_id, day) do update set used = public.ai_usage.used + 1
    where public.ai_usage.used < v_lim
  returning used into v_used;

  if v_used is null then raise exception 'quota_ai_reached'; end if;
  return jsonb_build_object('used', v_used, 'limit', v_lim, 'unlimited', false);
end
$$;

create or replace function public.refund_ai_quota()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_lim int;
  v_used int;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;

  if public.is_admin() then
    return jsonb_build_object('used', 0, 'limit', 9999, 'unlimited', true);
  end if;

  v_lim := case when public.is_teacher() then public._limit('ai_teacher_per_day') else public._limit('ai_student_per_day') end;

  update public.ai_usage
     set used = greatest(0, used - 1)
   where user_id = v_uid
     and day = (now() at time zone 'Asia/Ho_Chi_Minh')::date
  returning used into v_used;

  return jsonb_build_object('used', coalesce(v_used, 0), 'limit', v_lim, 'unlimited', false);
end
$$;

revoke all on function public.take_ai_quota() from public, anon;
grant execute on function public.take_ai_quota() to authenticated;

revoke all on function public.refund_ai_quota() from public, anon;
grant execute on function public.refund_ai_quota() to authenticated;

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

  v_ai_limit := case
    when v_admin then 9999
    when v_t then public._limit('ai_teacher_per_day')
    else public._limit('ai_student_per_day')
  end;

  return jsonb_build_object(
    'is_admin', v_admin,
    'total_used', v_total,     'total_limit',   case when v_t then public._limit('teacher_total')   else public._limit('student_total')   end,
    'pending_used', v_pending, 'pending_limit', case when v_t then public._limit('teacher_pending') else public._limit('student_pending') end,
    'daily_used', v_daily,     'daily_limit',   public._limit('daily_submits'),
    'ai_used', v_ai_used,      'ai_limit',      v_ai_limit,
    'ai_unlimited', v_admin
  );
end
$$;

create or replace function public._is_trusted_for(p_subject uuid, p_scope text, p_school uuid, p_class uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_admin()
      or (p_scope = 'public' and public.is_subject_manager(p_subject))
      or (p_scope in ('school', 'class') and public.is_school_manager(p_school))
      or (p_scope = 'school' and exists (select 1 from public.school_subject_teachers t
            where t.school_id = p_school and t.subject_id = p_subject and t.teacher_id = auth.uid()))
      or (p_scope = 'class' and exists (select 1 from public.class_subject_teachers t
            where t.class_id = p_class and t.subject_id = p_subject and t.teacher_id = auth.uid()))
      or (p_scope = 'class' and exists (select 1 from public.classes c
            where c.id = p_class and c.homeroom_teacher_id = auth.uid() and not c.is_archived));
$$;
