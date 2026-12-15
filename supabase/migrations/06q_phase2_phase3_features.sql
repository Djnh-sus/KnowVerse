-- =====================================================================
-- 06q: Phase 2 & 3 — Mã 8 ký tự cho cả scope & unlisted, Quản lý bài cá nhân,
-- Thống kê phân quyền GVCN vs Giáo viên giao bài, Xem toàn bộ câu/đáp án,
-- Chống gian lận log chuyển tab và Thưởng +2 lượt AI mỗi 3 bài duyệt (tối đa +6/ngày).
-- =====================================================================

-- 1. Cột nhật ký chuyển tab chống gian lận trên quiz_attempts
alter table public.quiz_attempts
  add column if not exists tab_switch_count int not null default 0 check (tab_switch_count >= 0),
  add column if not exists tab_switch_events jsonb not null default '[]'::jsonb;

create index if not exists quiz_attempts_contrib_user_idx
  on public.quiz_attempts (contribution_id, user_id, submitted_at desc);

create or replace function public.save_attempt(p_attempt jsonb, p_answers jsonb)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
  v_n int;
  v_lesson uuid;
  v_contrib uuid;
  v_subject uuid;
  v_tab_count int;
  v_tab_events jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if p_answers is null or jsonb_typeof(p_answers) <> 'array' or jsonb_array_length(p_answers) = 0 then
    raise exception 'bad_answers';
  end if;

  v_n := jsonb_array_length(p_answers);
  v_lesson := nullif(p_attempt->>'lesson_id', '')::uuid;
  v_contrib := nullif(p_attempt->>'contribution_id', '')::uuid;
  v_subject := coalesce(
    nullif(p_attempt->>'subject_id', '')::uuid,
    (select l.subject_id from public.lessons l where l.id = v_lesson),
    (select c.subject_id from public.contributions c where c.id = v_contrib)
  );
  v_tab_count := greatest(0, coalesce(nullif(p_attempt->>'tab_switch_count', '')::int, 0));
  v_tab_events := case
    when jsonb_typeof(p_attempt->'tab_switch_events') = 'array' then p_attempt->'tab_switch_events'
    else '[]'::jsonb
  end;

  insert into public.quiz_attempts
    (user_id, subject_id, lesson_id, source, contribution_id, revision_id, question_count, correct_count, score,
     time_limit_sec, duration_sec, tab_switch_count, tab_switch_events)
  values (
    v_uid, v_subject, v_lesson, p_attempt->>'source',
    v_contrib, nullif(p_attempt->>'revision_id', '')::uuid,
    v_n,
    (select count(*) from jsonb_array_elements(p_answers) a where (a->>'is_correct')::boolean),
    (p_attempt->>'score')::numeric,
    nullif(p_attempt->>'time_limit_sec', '')::int,
    nullif(p_attempt->>'duration_sec', '')::int,
    v_tab_count,
    v_tab_events
  )
  returning id into v_id;

  insert into public.attempt_answers (attempt_id, question_id, question_key, position, response, is_correct, points)
  select v_id, q.id, q.question_key, a.ordinality::int, a.value->'response',
         (a.value->>'is_correct')::boolean,
         coalesce((a.value->>'points')::numeric, case when (a.value->>'is_correct')::boolean then 1 else 0 end)
    from jsonb_array_elements(p_answers) with ordinality as a(value, ordinality)
    join public.questions q on q.id = (a.value->>'question_id')::uuid;

  if (select count(*) from public.attempt_answers where attempt_id = v_id) <> v_n then
    raise exception 'unknown_question';
  end if;
  return v_id;
end $$;

-- 2. Mã 8 ký tự cho cả scope và unlisted (riêng tư giữ null)
create or replace function public._ensure_contrib_access_code()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.visibility in ('scope', 'unlisted') and (new.access_code is null or btrim(new.access_code) = '') then
    new.access_code := public._gen_code();
  elsif new.visibility = 'private' then
    new.access_code := null;
  end if;
  return new;
end $$;

drop trigger if exists contributions_ensure_code_trg on public.contributions;
create trigger contributions_ensure_code_trg
  before insert on public.contributions
  for each row execute function public._ensure_contrib_access_code();

update public.contributions
   set access_code = public._gen_code()
 where state <> 'deleted'
   and visibility in ('scope', 'unlisted')
   and (access_code is null or btrim(access_code) = '');

create or replace function public.set_contribution_visibility(p_contribution uuid, p_visibility text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_c public.contributions%rowtype;
  v_subject uuid;
  v_code text;
  v_new uuid;
  v_old uuid;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if public.is_banned() then raise exception 'banned'; end if;
  if p_visibility is null or p_visibility not in ('scope', 'unlisted', 'private') then raise exception 'bad_visibility'; end if;
  select * into v_c from public.contributions where id = p_contribution for update;
  if not found then raise exception 'not_found'; end if;
  if v_c.author_id is distinct from v_uid and not public.is_admin() then raise exception 'forbidden'; end if;
  if v_c.state <> 'active' then raise exception 'invalid_state'; end if;

  if p_visibility = v_c.visibility then
    if p_visibility in ('scope', 'unlisted') and (v_c.access_code is null or btrim(v_c.access_code) = '') then
      v_code := public._gen_code();
      update public.contributions set access_code = v_code where id = p_contribution;
      return v_code;
    end if;
    return v_c.access_code;
  end if;

  v_old := v_c.published_revision_id;
  if v_c.visibility = 'private' and v_old is not null
     and exists (select 1 from public.revisions r where r.id = v_old and r.review_note = 'Tự duyệt (riêng tư)') then
    v_subject := coalesce(v_c.subject_id, (select l.subject_id from public.lessons l where l.id = v_c.lesson_id));
    if not public._is_trusted_for(v_subject, v_c.scope, v_c.school_id, v_c.class_id) then
      update public.revisions set status = 'superseded', updated_at = now() where id = v_old;
      update public.contributions set published_revision_id = null where id = p_contribution;
      if not exists (select 1 from public.revisions r where r.contribution_id = p_contribution
                        and r.status in ('draft', 'pending', 'rejected')) then
        insert into public.revisions (contribution_id, rev_no, title, body, content_version, validation, has_errors)
        select r.contribution_id, (select max(x.rev_no) + 1 from public.revisions x where x.contribution_id = r.contribution_id),
               r.title, r.body, r.content_version, r.validation, r.has_errors
          from public.revisions r where r.id = v_old
        returning id into v_new;
        insert into public.questions (revision_id, question_key, position, qtype, content, options, answer, explain, no_shuffle, content_hash)
        select v_new, q.question_key, q.position, q.qtype, q.content, q.options, q.answer, q.explain, q.no_shuffle, q.content_hash
          from public.questions q where q.revision_id = v_old;
      end if;
    end if;
  end if;

  if p_visibility in ('scope', 'unlisted') then
    v_code := coalesce(nullif(btrim(v_c.access_code), ''), public._gen_code());
    if p_visibility <> 'unlisted' then
      delete from public.contribution_viewers where contribution_id = p_contribution;
    end if;
  else
    v_code := null;
    delete from public.contribution_viewers where contribution_id = p_contribution;
  end if;

  update public.contributions set visibility = p_visibility, access_code = v_code where id = p_contribution;
  return v_code;
end $$;

create or replace function public.contribution_regenerate_code(p_contribution uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_c public.contributions%rowtype;
  v_code text;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  select * into v_c from public.contributions where id = p_contribution for update;
  if not found then raise exception 'not_found'; end if;
  if v_c.author_id is distinct from v_uid and not public.is_admin() then raise exception 'forbidden'; end if;
  if v_c.visibility not in ('scope', 'unlisted') then raise exception 'not_unlisted'; end if;
  v_code := public._gen_code();
  update public.contributions set access_code = v_code where id = p_contribution;
  return v_code;
end $$;

create or replace function public.get_contribution_by_code(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_c public.contributions%rowtype;
  v_out jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if public.is_banned() then raise exception 'banned'; end if;

  select * into v_c from public.contributions
   where access_code = upper(btrim(coalesce(p_code, '')))
     and visibility in ('scope', 'unlisted')
     and state = 'active'
     and published_revision_id is not null;
  if not found then raise exception 'invalid_code'; end if;

  if v_c.visibility = 'scope' and v_c.author_id is distinct from v_uid then
    if not public._can_view_scope(v_c.scope, v_c.school_id, v_c.class_id) then
      raise exception 'forbidden';
    end if;
  elsif v_c.visibility = 'unlisted' and v_c.author_id is distinct from v_uid then
    insert into public.contribution_viewers (contribution_id, user_id, added_by)
    values (v_c.id, v_uid, v_uid)
    on conflict do nothing;
  end if;

  select jsonb_build_object(
           'contribution_id', v_c.id, 'revision_id', r.id, 'title', r.title, 'body', r.body,
           'content_version', r.content_version, 'kind', v_c.kind, 'scope', v_c.scope,
           'lesson_id', l.id, 'lesson_title', l.title, 'subject_id', s.id, 'subject_name', s.name, 'grade_id', s.grade_id,
           'author_name', p.display_name)
    into v_out
    from public.revisions r
    left join public.lessons l on l.id = v_c.lesson_id
    join public.subjects s on s.id = coalesce(v_c.subject_id, l.subject_id)
    left join public.profiles p on p.id = v_c.author_id
   where r.id = v_c.published_revision_id;
  return v_out;
end $$;

-- 3. Thống kê bài cá nhân cho tác giả (UI 1: Ai đã làm, Đánh giá, Báo lỗi)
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
       order by submitted_at desc
       limit 100
    ) qa
    left join public.profiles p on p.id = qa.user_id;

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
           'attempt_count', (select count(*) from public.quiz_attempts where contribution_id = p_contribution),
           'avg_score', (select round(avg(score), 2) from public.quiz_attempts where contribution_id = p_contribution),
           'tab_switches_total', (select coalesce(sum(tab_switch_count), 0) from public.quiz_attempts where contribution_id = p_contribution),
           'rating_avg', (select round(avg(stars), 2) from public.contribution_ratings where contribution_id = p_contribution),
           'rating_count', (select count(*) from public.contribution_ratings where contribution_id = p_contribution),
           'view_count', (select count(*) from public.contribution_views where contribution_id = p_contribution)
         )
    into v_summary;

  return jsonb_build_object(
    'summary', v_summary,
    'attempts', v_attempts,
    'ratings', v_ratings,
    'reports', v_reports
  );
end $$;

-- 4. UI 2 — Thống kê cho Quản lý lớp (GVCN): chỉ xem HS làm bài nào & hoàn thành đủ nhiệm vụ chưa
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
                  exists (select 1 from public.quiz_attempts qa where qa.user_id = r.student_id and qa.contribution_id = ct.contribution_id)
                  or exists (select 1 from public.contribution_views cv where cv.user_id = r.student_id and cv.contribution_id = ct.contribution_id)
                )
           ), '{}'::uuid[]) as done_post_ids,
           (
             select greatest(
               (select max(qa.submitted_at) from public.quiz_attempts qa where qa.user_id = r.student_id and qa.contribution_id in (select contribution_id from class_tasks where contribution_id is not null)),
               (select max(cv.day::timestamptz) from public.contribution_views cv where cv.user_id = r.student_id and cv.contribution_id in (select contribution_id from class_tasks where contribution_id is not null))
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
      'incomplete', greatest(0, coalesce(v_total_students, 0) - coalesce(v_full_done, 0))
    ),
    'tasks', v_tasks,
    'students', v_students
  );
end $$;

-- 5. UI 2 — Danh sách từng bài đã giao của Giáo viên (bấm từng bài mới xem chi tiết bài đó)
create or replace function public.teacher_class_assignments_stats(p_class uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_total_students int;
  v_out jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if not public.is_class_staff(p_class) then raise exception 'forbidden'; end if;

  select count(*) into v_total_students from public.class_members where class_id = p_class;

  select coalesce(jsonb_agg(jsonb_build_object(
           'post_id', cp.id,
           'title', cp.title,
           'kind', cp.kind,
           'section', cp.section,
           'due_at', cp.due_at,
           'created_at', cp.created_at,
           'contribution_id', cp.contribution_id,
           'contrib_kind', c.kind,
           'subject_id', cp.subject_id,
           'subject_name', coalesce(s.name, ''),
           'lesson_title', coalesce(l.title, ''),
           'total_students', coalesce(v_total_students, 0),
           'done_count', coalesce(st.done_cnt, 0),
           'avg_score', st.avg_score,
           'question_count', coalesce(st.q_cnt, 0)
         ) order by cp.created_at desc), '[]'::jsonb)
    into v_out
    from public.class_posts cp
    left join public.contributions c on c.id = cp.contribution_id
    left join public.subjects s on s.id = coalesce(cp.subject_id, c.subject_id)
    left join public.lessons l on l.id = c.lesson_id
    left join lateral (
      select
        case
          when cp.contribution_id is null then 0
          when c.kind = 'quiz' then (
            select count(distinct qa.user_id)
              from public.quiz_attempts qa
              join public.class_members cm on cm.student_id = qa.user_id and cm.class_id = p_class
             where qa.contribution_id = cp.contribution_id
          )
          else (
            select count(distinct cv.user_id)
              from public.contribution_views cv
              join public.class_members cm on cm.student_id = cv.user_id and cm.class_id = p_class
             where cv.contribution_id = cp.contribution_id
          )
        end as done_cnt,
        (
          select round(avg(latest.score), 2)
            from (
              select distinct on (qa.user_id) qa.score
                from public.quiz_attempts qa
                join public.class_members cm on cm.student_id = qa.user_id and cm.class_id = p_class
               where qa.contribution_id = cp.contribution_id
               order by qa.user_id, qa.submitted_at desc
            ) latest
        ) as avg_score,
        (
          select count(*) from public.questions q where q.revision_id = c.published_revision_id
        ) as q_cnt
    ) st on true
   where cp.class_id = p_class
     and cp.state = 'active'
     and (cp.author_id = v_uid or public.is_admin());

  return v_out;
end $$;

-- 6. UI 2 — Chi tiết thống kê của RIÊNG 1 bài giao cụ thể
create or replace function public.teacher_assignment_detail_stats(p_post uuid, p_anonymize boolean default false)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_cp public.class_posts%rowtype;
  v_contrib_kind text;
  v_subject_name text;
  v_students jsonb;
  v_hardest jsonb;
  v_summary jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  select * into v_cp from public.class_posts where id = p_post and state = 'active';
  if not found then raise exception 'not_found'; end if;
  if v_cp.author_id is distinct from v_uid and not public.is_admin() then
    raise exception 'forbidden';
  end if;

  select c.kind::text, s.name
    into v_contrib_kind, v_subject_name
    from public.contributions c
    left join public.subjects s on s.id = coalesce(v_cp.subject_id, c.subject_id)
   where c.id = v_cp.contribution_id;

  with roster as (
    select cm.student_id, p.display_name, row_number() over (order by p.display_name) as n
      from public.class_members cm
      join public.profiles p on p.id = cm.student_id
     where cm.class_id = v_cp.class_id
  ),
  per_student as (
    select r.student_id, r.display_name, r.n,
           qa.id as attempt_id,
           qa.score,
           qa.correct_count,
           qa.question_count,
           qa.duration_sec,
           qa.submitted_at,
           coalesce(qa.tab_switch_count, 0) as tab_switch_count,
           coalesce(qa.tab_switch_events, '[]'::jsonb) as tab_switch_events,
           cv.day as viewed_day,
           case
             when qa.id is not null and v_cp.due_at is not null and qa.submitted_at > v_cp.due_at then 'late'
             when qa.id is not null then 'submitted'
             when cv.day is not null then 'submitted'
             else 'missing'
           end as status
      from roster r
      left join lateral (
        select *
          from public.quiz_attempts a
         where a.user_id = r.student_id
           and v_cp.contribution_id is not null
           and a.contribution_id = v_cp.contribution_id
         order by a.submitted_at desc
         limit 1
      ) qa on true
      left join lateral (
        select max(v.day) as day
          from public.contribution_views v
         where v.user_id = r.student_id
           and v_cp.contribution_id is not null
           and v.contribution_id = v_cp.contribution_id
      ) cv on true
  )
  select
    coalesce(jsonb_agg(jsonb_build_object(
      'student_id', case when p_anonymize then null else ps.student_id end,
      'name', case when p_anonymize then 'HS ' || ps.n else ps.display_name end,
      'status', ps.status,
      'attempt_id', ps.attempt_id,
      'score', ps.score,
      'correct_count', ps.correct_count,
      'question_count', ps.question_count,
      'duration_sec', ps.duration_sec,
      'submitted_at', coalesce(ps.submitted_at, ps.viewed_day::timestamptz),
      'tab_switch_count', ps.tab_switch_count,
      'tab_switch_events', ps.tab_switch_events
    ) order by ps.n), '[]'::jsonb),
    jsonb_build_object(
      'total_students', count(*),
      'submitted_count', count(*) filter (where ps.status = 'submitted'),
      'late_count', count(*) filter (where ps.status = 'late'),
      'missing_count', count(*) filter (where ps.status = 'missing'),
      'avg_score', round(avg(ps.score) filter (where ps.score is not null), 2),
      'tab_flag_students', count(*) filter (where ps.tab_switch_count > 0)
    )
  into v_students, v_summary
  from per_student ps;

  if v_cp.contribution_id is not null then
    select coalesce(jsonb_agg(row_obj order by (row_obj->>'wrong_rate')::numeric desc, (row_obj->>'answers')::int desc), '[]'::jsonb)
      into v_hardest
      from (
        select jsonb_build_object(
                 'question_key', g.question_key,
                 'position', g.min_pos,
                 'answers', g.total,
                 'wrong_count', g.wrong,
                 'wrong_rate', round(g.wrong::numeric / g.total, 2),
                 'preview', left(coalesce((select string_agg(t #>> '{}', ' ') from jsonb_path_query(q.content, '$.**.text') t), ''), 160)
               ) as row_obj
          from (
            select aa.question_key, min(aa.position) as min_pos, count(*) as total, count(*) filter (where not aa.is_correct) as wrong
              from public.attempt_answers aa
              join public.quiz_attempts qa on qa.id = aa.attempt_id
              join public.class_members cm on cm.student_id = qa.user_id and cm.class_id = v_cp.class_id
             where qa.contribution_id = v_cp.contribution_id
             group by aa.question_key
          ) g
          join lateral (
            select content from public.questions where question_key = g.question_key order by created_at desc limit 1
          ) q on true
         where g.wrong > 0
         order by g.wrong::numeric / g.total desc, g.total desc
         limit 20
      ) sub;
  else
    v_hardest := '[]'::jsonb;
  end if;

  return jsonb_build_object(
    'post', jsonb_build_object(
      'post_id', v_cp.id,
      'title', v_cp.title,
      'kind', v_cp.kind,
      'contrib_kind', v_contrib_kind,
      'section', v_cp.section,
      'due_at', v_cp.due_at,
      'subject_name', coalesce(v_subject_name, ''),
      'contribution_id', v_cp.contribution_id
    ),
    'summary', v_summary,
    'students', v_students,
    'hardest_questions', coalesce(v_hardest, '[]'::jsonb)
  );
end $$;

-- 7. UI 2 — Xem toàn bộ các câu hỏi cùng đáp án học sinh chọn và đáp án chuẩn của 1 lần làm bài
create or replace function public.get_attempt_full_review(p_attempt uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_qa public.quiz_attempts%rowtype;
  v_author_id uuid;
  v_can_view boolean := false;
  v_questions jsonb;
  v_student_name text;
  v_title text;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  select * into v_qa from public.quiz_attempts where id = p_attempt;
  if not found then raise exception 'not_found'; end if;

  if v_qa.contribution_id is not null then
    select c.author_id into v_author_id from public.contributions c where c.id = v_qa.contribution_id;
  end if;

  v_can_view := (
    v_qa.user_id = v_uid
    or v_author_id = v_uid
    or public.is_admin()
    or exists (
      select 1 from public.class_members cm
       where cm.student_id = v_qa.user_id
         and public.is_class_staff(cm.class_id)
    )
  );
  if not v_can_view then raise exception 'forbidden'; end if;

  select display_name into v_student_name from public.profiles where id = v_qa.user_id;
  select coalesce(r.title, l.title, 'Bài tự luyện')
    into v_title
    from public.quiz_attempts qa
    left join public.revisions r on r.id = qa.revision_id
    left join public.lessons l on l.id = qa.lesson_id
   where qa.id = p_attempt;

  select coalesce(jsonb_agg(jsonb_build_object(
           'question_id', q.id,
           'question_key', q.question_key,
           'position', aa.position,
           'qtype', q.qtype,
           'content', q.content,
           'options', q.options,
           'answer', q.answer,
           'explain', q.explain,
           'response', aa.response,
           'is_correct', aa.is_correct,
           'points', aa.points
         ) order by aa.position), '[]'::jsonb)
    into v_questions
    from public.attempt_answers aa
    join public.questions q on q.id = aa.question_id
   where aa.attempt_id = p_attempt;

  return jsonb_build_object(
    'attempt', jsonb_build_object(
      'attempt_id', v_qa.id,
      'user_id', v_qa.user_id,
      'student_name', coalesce(v_student_name, 'Học sinh'),
      'title', v_title,
      'score', v_qa.score,
      'correct_count', v_qa.correct_count,
      'question_count', v_qa.question_count,
      'duration_sec', v_qa.duration_sec,
      'submitted_at', v_qa.submitted_at,
      'tab_switch_count', v_qa.tab_switch_count,
      'tab_switch_events', v_qa.tab_switch_events
    ),
    'questions', v_questions
  );
end $$;

-- 8. UI 4 — Phần thưởng đóng góp: mỗi 3 bài không riêng tư được duyệt cộng +2 lượt AI (tối đa +6 lượt/ngày)
create table if not exists public.contributor_reward_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  contribution_id uuid unique references public.contributions(id) on delete set null,
  bonus_ai int not null default 2 check (bonus_ai > 0),
  approved_total_at int not null default 0,
  day date not null default ((now() at time zone 'Asia/Ho_Chi_Minh')::date),
  created_at timestamptz not null default now()
);

create index if not exists contributor_reward_events_user_day_idx
  on public.contributor_reward_events (user_id, day desc, created_at desc);

alter table public.contributor_reward_events enable row level security;
drop policy if exists contributor_reward_events_select on public.contributor_reward_events;
create policy contributor_reward_events_select
  on public.contributor_reward_events for select to authenticated
  using (user_id = (select auth.uid()));
revoke all on public.contributor_reward_events from anon, authenticated;
grant select on public.contributor_reward_events to authenticated;

create or replace function public._today_ai_bonus(p_user uuid)
returns int
language sql
stable
security definer
set search_path = public
as $$
  select least(6, coalesce(sum(bonus_ai), 0))::int
    from public.contributor_reward_events
   where user_id = p_user
     and day = (now() at time zone 'Asia/Ho_Chi_Minh')::date;
$$;

create or replace function public._maybe_grant_contributor_reward(p_author uuid, p_contribution uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_approved_cnt int;
  v_today_bonus int;
begin
  if p_author is null or p_contribution is null then return; end if;
  if exists (select 1 from public.contributor_reward_events where contribution_id = p_contribution) then
    return;
  end if;

  select count(*) into v_approved_cnt
    from public.contributions
   where author_id = p_author
     and state = 'active'
     and visibility <> 'private'
     and published_revision_id is not null;

  if v_approved_cnt <= 0 or mod(v_approved_cnt, 3) <> 0 then
    return;
  end if;

  v_today_bonus := public._today_ai_bonus(p_author);
  if v_today_bonus >= 6 then
    return;
  end if;

  insert into public.contributor_reward_events (user_id, contribution_id, bonus_ai, approved_total_at)
  values (p_author, p_contribution, least(2, 6 - v_today_bonus), v_approved_cnt)
  on conflict (contribution_id) do nothing;
end $$;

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
    return jsonb_build_object('used', 0, 'limit', 9999, 'bonus', 0, 'unlimited', true);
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
  return jsonb_build_object('used', v_used, 'limit', v_lim, 'base_limit', v_base, 'bonus', v_bonus, 'unlimited', false);
end $$;

create or replace function public._apply_review(p_revision uuid, p_approve boolean, p_note text, p_by uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rev public.revisions%rowtype;
  v_c public.contributions%rowtype;
  v_was_unpublished boolean;
begin
  select * into v_rev from public.revisions where id = p_revision for update;
  if not found then raise exception 'not_found'; end if;
  if v_rev.status <> 'pending' then raise exception 'invalid_state'; end if;
  select * into v_c from public.contributions where id = v_rev.contribution_id for update;
  if v_c.state <> 'active' then raise exception 'contribution_inactive'; end if;

  v_was_unpublished := (v_c.published_revision_id is null);

  if p_approve then
    if v_c.published_revision_id is not null then
      update public.revisions set status = 'superseded', updated_at = now() where id = v_c.published_revision_id;
    end if;
    update public.revisions
       set status = 'approved', reviewed_by = p_by, reviewed_at = now(), review_note = p_note, updated_at = now()
     where id = p_revision;
    update public.contributions set published_revision_id = p_revision where id = v_c.id;

    if v_was_unpublished and v_c.visibility <> 'private' then
      perform public._maybe_grant_contributor_reward(v_c.author_id, v_c.id);
    end if;
  else
    if p_note is null or btrim(p_note) = '' then raise exception 'note_required'; end if;
    update public.revisions
       set status = 'rejected', reviewed_by = p_by, reviewed_at = now(), review_note = p_note, updated_at = now()
     where id = p_revision;
  end if;

  if v_c.author_id is not null and v_c.author_id <> p_by then
    perform public._enqueue_mail('review_result', v_c.author_id, jsonb_build_object(
      'revision_id', p_revision, 'contribution_id', v_c.id, 'title', v_rev.title,
      'approved', p_approve, 'note', p_note));
    perform public._notify(v_c.author_id, 'review_result',
      case when p_approve then 'Bài của bạn đã được duyệt' else 'Bài của bạn chưa được duyệt' end,
      v_rev.title || case when p_note is not null and btrim(p_note) <> '' then ' - ' || p_note else '' end,
      jsonb_build_object('type', 'revision', 'contribution_id', v_c.id, 'revision_id', p_revision, 'approved', p_approve));
  end if;
end $$;

create or replace function public.my_contributor_rewards()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_approved int;
  v_bonus_today int;
  v_base int;
  v_used int;
  v_hist jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;

  select count(*) into v_approved
    from public.contributions
   where author_id = v_uid
     and state = 'active'
     and visibility <> 'private'
     and published_revision_id is not null;

  v_bonus_today := public._today_ai_bonus(v_uid);
  v_base := case when public.is_admin() then 9999
                 when public.is_teacher() then public._limit('ai_teacher_per_day')
                 else public._limit('ai_student_per_day') end;

  select coalesce(used, 0) into v_used
    from public.ai_usage
   where user_id = v_uid
     and day = (now() at time zone 'Asia/Ho_Chi_Minh')::date;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', e.id,
           'bonus_ai', e.bonus_ai,
           'approved_total_at', e.approved_total_at,
           'day', e.day,
           'created_at', e.created_at
         ) order by e.created_at desc), '[]'::jsonb)
    into v_hist
    from (
      select * from public.contributor_reward_events
       where user_id = v_uid
       order by created_at desc
       limit 20
    ) e;

  return jsonb_build_object(
    'approved_count', coalesce(v_approved, 0),
    'cycle_progress', mod(coalesce(v_approved, 0), 3),
    'cycle_target', 3,
    'bonus_per_cycle', 2,
    'daily_bonus_cap', 6,
    'bonus_today', coalesce(v_bonus_today, 0),
    'base_ai_limit', v_base,
    'effective_ai_limit', case when public.is_admin() then 9999 else v_base + coalesce(v_bonus_today, 0) end,
    'ai_used_today', coalesce(v_used, 0),
    'is_admin', public.is_admin(),
    'history', v_hist
  );
end $$;

revoke all on function
  public._ensure_contrib_access_code(),
  public.save_attempt(jsonb, jsonb),
  public.set_contribution_visibility(uuid, text),
  public.contribution_regenerate_code(uuid),
  public.get_contribution_by_code(text),
  public.my_contribution_insights(uuid),
  public.homeroom_class_task_progress(uuid, boolean),
  public.teacher_class_assignments_stats(uuid),
  public.teacher_assignment_detail_stats(uuid, boolean),
  public.get_attempt_full_review(uuid),
  public._today_ai_bonus(uuid),
  public._maybe_grant_contributor_reward(uuid, uuid),
  public.take_ai_quota(),
  public.my_contributor_rewards()
from public, anon, authenticated;

grant execute on function
  public.save_attempt(jsonb, jsonb),
  public.set_contribution_visibility(uuid, text),
  public.contribution_regenerate_code(uuid),
  public.get_contribution_by_code(text),
  public.my_contribution_insights(uuid),
  public.homeroom_class_task_progress(uuid, boolean),
  public.teacher_class_assignments_stats(uuid),
  public.teacher_assignment_detail_stats(uuid, boolean),
  public.get_attempt_full_review(uuid),
  public.take_ai_quota(),
  public.my_contributor_rewards()
to authenticated;
