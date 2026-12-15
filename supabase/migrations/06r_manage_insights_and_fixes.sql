-- 06r_manage_insights_and_fixes.sql — Bổ sung danh sách người đã xem cho my_contribution_insights và sửa lỗi đếm thiếu bài khi lớp chưa có nhiệm vụ.

create or replace function public.my_contribution_insights(p_contribution uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_c public.contributions%rowtype;
  v_attempts jsonb;
  v_views jsonb;
  v_ratings jsonb;
  v_reports jsonb;
  v_summary jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  select * into v_c from public.contributions where id = p_contribution;
  if not found then raise exception 'not_found'; end if;
  if v_c.author_id is distinct from v_uid and not public.is_admin() then
    raise exception 'forbidden';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'attempt_id', qa.id,
           'user_id', qa.user_id,
           'user_name', coalesce(p.display_name, 'Người dùng'),
           'score', qa.score,
           'correct_count', qa.correct_count,
           'question_count', qa.question_count,
           'duration_sec', qa.duration_sec,
           'submitted_at', qa.submitted_at,
           'tab_switch_count', qa.tab_switch_count
         ) order by qa.submitted_at desc), '[]'::jsonb)
    into v_attempts
    from (
      select * from public.quiz_attempts
       where contribution_id = p_contribution
          or revision_id in (select id from public.revisions where contribution_id = p_contribution)
       order by submitted_at desc
       limit 100
    ) qa
    left join public.profiles p on p.id = qa.user_id;

  select coalesce(jsonb_agg(jsonb_build_object(
           'user_id', v.user_id,
           'user_name', coalesce(p.display_name, 'Người dùng'),
           'view_days', v.view_days,
           'last_viewed_day', v.last_viewed_day
         ) order by v.last_viewed_day desc, coalesce(p.display_name, '') asc), '[]'::jsonb)
    into v_views
    from (
      select cv.user_id, count(*)::int as view_days, max(cv.day) as last_viewed_day
        from public.contribution_views cv
       where cv.contribution_id = p_contribution
       group by cv.user_id
       order by max(cv.day) desc
       limit 100
    ) v
    left join public.profiles p on p.id = v.user_id;

  select coalesce(jsonb_agg(jsonb_build_object(
           'user_id', rt.user_id,
           'user_name', coalesce(p.display_name, 'Người dùng'),
           'stars', rt.stars,
           'updated_at', rt.updated_at
         ) order by rt.updated_at desc), '[]'::jsonb)
    into v_ratings
    from (
      select * from public.contribution_ratings
       where contribution_id = p_contribution
       order by updated_at desc
       limit 100
    ) rt
    left join public.profiles p on p.id = rt.user_id;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', rp.id,
           'reason', rp.reason,
           'status', rp.status,
           'created_at', rp.created_at
         ) order by rp.created_at desc), '[]'::jsonb)
    into v_reports
    from (
      select * from public.reports
       where contribution_id = p_contribution
       order by created_at desc
       limit 50
    ) rp;

  select jsonb_build_object(
           'attempt_count', (
             select count(*) from public.quiz_attempts
              where contribution_id = p_contribution
                 or revision_id in (select id from public.revisions where contribution_id = p_contribution)
           ),
           'avg_score', (
             select round(avg(score), 2) from public.quiz_attempts
              where contribution_id = p_contribution
                 or revision_id in (select id from public.revisions where contribution_id = p_contribution)
           ),
           'tab_switches_total', (
             select coalesce(sum(tab_switch_count), 0) from public.quiz_attempts
              where contribution_id = p_contribution
                 or revision_id in (select id from public.revisions where contribution_id = p_contribution)
           ),
           'rating_avg', (select round(avg(stars), 2) from public.contribution_ratings where contribution_id = p_contribution),
           'rating_count', (select count(*) from public.contribution_ratings where contribution_id = p_contribution),
           'view_count', (select count(*) from public.contribution_views where contribution_id = p_contribution),
           'unique_viewers', (select count(distinct user_id) from public.contribution_views where contribution_id = p_contribution)
         )
    into v_summary;

  return jsonb_build_object(
    'summary', v_summary,
    'attempts', v_attempts,
    'views', v_views,
    'ratings', v_ratings,
    'reports', v_reports
  );
end $$;

create or replace function public.homeroom_class_task_progress(p_class uuid, p_anonymize boolean default false)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_tasks jsonb;
  v_students jsonb;
  v_total_tasks int;
  v_total_students int;
  v_full_done int;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if not (public.is_admin() or public._is_class_manager(p_class)) then
    raise exception 'forbidden';
  end if;

  with class_tasks as (
    select cp.id as post_id, cp.title, cp.section, cp.kind, cp.due_at, cp.created_at,
           cp.contribution_id, cp.subject_id, s.name as subject_name
      from public.class_posts cp
      left join public.subjects s on s.id = cp.subject_id
     where cp.class_id = p_class
       and cp.state = 'active'
       and (cp.contribution_id is not null or cp.kind = 'assignment')
     order by coalesce(cp.due_at, cp.created_at) desc
  ),
  roster as (
    select cm.student_id, p.display_name, row_number() over (order by p.display_name) as n
      from public.class_members cm
      join public.profiles p on p.id = cm.student_id
     where cm.class_id = p_class
  ),
  progress as (
    select r.student_id, r.display_name, r.n,
           coalesce((
             select array_agg(ct.post_id)
               from class_tasks ct
              where ct.contribution_id is not null
                and (
                  exists (
                    select 1 from public.quiz_attempts qa
                     where qa.user_id = r.student_id
                       and (
                         qa.contribution_id = ct.contribution_id
                         or qa.revision_id in (select rv.id from public.revisions rv where rv.contribution_id = ct.contribution_id)
                       )
                  )
                  or exists (
                    select 1 from public.contribution_views cv
                     where cv.user_id = r.student_id
                       and cv.contribution_id = ct.contribution_id
                  )
                )
           ), '{}'::uuid[]) as done_post_ids,
           (
             select greatest(
               (
                 select max(qa.submitted_at) from public.quiz_attempts qa
                  where qa.user_id = r.student_id
                    and qa.contribution_id in (select contribution_id from class_tasks where contribution_id is not null)
               ),
               (
                 select max(cv.day::timestamptz) from public.contribution_views cv
                  where cv.user_id = r.student_id
                    and cv.contribution_id in (select contribution_id from class_tasks where contribution_id is not null)
               )
             )
           ) as last_active
      from roster r
  )
  select
    (select count(*) from class_tasks),
    coalesce((select jsonb_agg(jsonb_build_object(
      'post_id', ct.post_id, 'title', ct.title, 'subject_name', coalesce(ct.subject_name, ''),
      'section', ct.section, 'kind', ct.kind, 'due_at', ct.due_at, 'contribution_id', ct.contribution_id
    )) from class_tasks ct), '[]'::jsonb),
    coalesce((select jsonb_agg(jsonb_build_object(
      'student_id', case when p_anonymize then null else pr.student_id end,
      'name', case when p_anonymize then 'HS ' || pr.n else pr.display_name end,
      'done_post_ids', to_jsonb(pr.done_post_ids),
      'done_count', coalesce(array_length(pr.done_post_ids, 1), 0),
      'last_active', pr.last_active
    ) order by pr.n) from progress pr), '[]'::jsonb),
    (select count(*) from roster),
    (select count(*) from progress pr where coalesce(array_length(pr.done_post_ids, 1), 0) >= (select count(*) from class_tasks) and (select count(*) from class_tasks) > 0)
  into v_total_tasks, v_tasks, v_students, v_total_students, v_full_done;

  return jsonb_build_object(
    'summary', jsonb_build_object(
      'students', coalesce(v_total_students, 0),
      'total_tasks', coalesce(v_total_tasks, 0),
      'full_completed', coalesce(v_full_done, 0),
      'incomplete', case
        when coalesce(v_total_tasks, 0) = 0 then 0
        else greatest(0, coalesce(v_total_students, 0) - coalesce(v_full_done, 0))
      end
    ),
    'tasks', v_tasks,
    'students', v_students
  );
end $$;

revoke all on function
  public.my_contribution_insights(uuid),
  public.homeroom_class_task_progress(uuid, boolean)
from public, anon, authenticated;

grant execute on function
  public.my_contribution_insights(uuid),
  public.homeroom_class_task_progress(uuid, boolean)
to authenticated;
