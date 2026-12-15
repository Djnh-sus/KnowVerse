-- =====================================================================
-- 06t: Tính năng KHKT & Quản lý bài giao lớp
-- - Tách riêng bài giao của giáo viên (contributions.is_class_assignment)
-- - Giới hạn lượt làm (class_posts.max_attempts) + nhắc qua SMTP (last_reminded_at)
-- - Ghi nhận câu trả lời nhanh (quiz_attempts.fast_answer_count / fast_answer_events / class_post_id)
-- - Báo cáo sau bài giao + phân tích câu hỏi & phương án nhiễu (class_post_report_analytics)
-- - Điểm mạnh yếu theo bài học cho lớp & cá nhân (class_lesson_mastery / my_lesson_mastery)
-- - Xuất dữ liệu Excel bảo vệ RLS cho giáo viên lớp (export_class_post_excel_data)
-- - Nhắc học sinh chưa làm qua thông báo & SMTP (remind_missing_class_post_students)
-- - Ngân hàng câu hỏi theo môn học (list_subject_question_bank)
-- =====================================================================

-- 1. Cột mới & ràng buộc trên contributions, class_posts, quiz_attempts, mail_outbox
alter table public.contributions
  add column if not exists is_class_assignment boolean not null default false;

create index if not exists contributions_general_active_idx
  on public.contributions (subject_id, scope)
  where is_class_assignment = false and state = 'active';

-- Backfill an toàn: bài phạm vi 'class' do chính giáo viên tạo đính kèm bài giao lớp
update public.contributions c
   set is_class_assignment = true
 where c.scope = 'class'
   and c.is_class_assignment = false
   and exists (
     select 1
       from public.class_posts cp
      where cp.contribution_id = c.id
        and cp.author_id = c.author_id
        and cp.state = 'active'
   );

alter table public.class_posts
  add column if not exists max_attempts int null check (max_attempts is null or max_attempts >= 1),
  add column if not exists last_reminded_at timestamptz null;

alter table public.quiz_attempts
  add column if not exists fast_answer_count int not null default 0 check (fast_answer_count >= 0),
  add column if not exists fast_answer_events jsonb not null default '[]'::jsonb,
  add column if not exists class_post_id uuid null references public.class_posts(id) on delete set null;

create index if not exists quiz_attempts_class_post_idx
  on public.quiz_attempts (class_post_id, user_id, submitted_at desc);

alter table public.mail_outbox
  drop constraint if exists mail_outbox_event_check;

alter table public.mail_outbox
  add constraint mail_outbox_event_check
  check (event = any (array['review_requested'::text, 'review_result'::text, 'class_post_reminder'::text]));

-- 2. Helper trích văn bản gọn từ doc JSON hoặc chuỗi câu hỏi/phương án
create or replace function public._extract_doc_preview(p_doc jsonb, p_max int default 140)
returns text
language plpgsql
immutable
set search_path = public
as $$
declare
  v_raw text;
begin
  if p_doc is null then return ''; end if;
  if jsonb_typeof(p_doc) = 'string' then
    v_raw := trim(both '"' from p_doc::text);
  else
    select string_agg(t #>> '{}', ' ')
      into v_raw
      from jsonb_path_query(p_doc, '$.**.text') t;
    if v_raw is null or btrim(v_raw) = '' then
      v_raw := coalesce(p_doc->>'text', p_doc->>'raw', p_doc->>'latex', '');
    end if;
  end if;
  v_raw := btrim(regexp_replace(coalesce(v_raw, ''), '\s+', ' ', 'g'));
  if char_length(v_raw) > greatest(20, coalesce(p_max, 140)) then
    return left(v_raw, greatest(20, coalesce(p_max, 140)) - 1) || '…';
  end if;
  return v_raw;
end $$;

-- 3. Cập nhật create_contribution_v2 (thêm p_is_class_assignment)
drop function if exists public.create_contribution_v2(uuid, uuid, content_kind, text, text, uuid, text);

create or replace function public.create_contribution_v2(
  p_subject uuid,
  p_lesson uuid default null::uuid,
  p_kind content_kind default 'knowledge'::content_kind,
  p_title text default 'Bản nháp mới'::text,
  p_scope text default 'public'::text,
  p_class uuid default null::uuid,
  p_visibility text default 'scope'::text,
  p_is_class_assignment boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_c uuid; v_r uuid;
  v_subject uuid; v_sgrade smallint; v_sschool uuid;
  v_lschool uuid;
  v_school uuid; v_class uuid;
  v_total int; v_lim int; v_code text;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if not exists (select 1 from public.profiles where id = v_uid) then raise exception 'profile_required'; end if;
  if public.is_banned() then raise exception 'banned'; end if;
  if p_visibility is null or p_visibility not in ('scope', 'unlisted', 'private') then raise exception 'bad_visibility'; end if;

  if p_lesson is not null then
    select s.id, s.grade_id, s.school_id, l.school_id
      into v_subject, v_sgrade, v_sschool, v_lschool
      from public.lessons l
      join public.subjects s on s.id = l.subject_id
      join public.grades g on g.id = s.grade_id
     where l.id = p_lesson and g.is_open and not s.is_hidden
       and (p_subject is null or s.id = p_subject);
    if v_subject is null then raise exception 'lesson_not_available'; end if;
  else
    select s.id, s.grade_id, s.school_id
      into v_subject, v_sgrade, v_sschool
      from public.subjects s
      join public.grades g on g.id = s.grade_id
     where s.id = p_subject and g.is_open and not s.is_hidden;
    if v_subject is null then raise exception 'not_found'; end if;
  end if;

  v_sschool := coalesce(v_sschool, v_lschool);
  if v_sschool is not null
     and v_sschool is distinct from public.my_school()
     and not public.is_school_manager(v_sschool)
     and not public.is_admin() then
    raise exception 'lesson_not_available';
  end if;

  if p_scope = 'public' then
    if v_sschool is not null then raise exception 'scope_not_allowed'; end if;
  elsif p_scope = 'school' then
    v_school := coalesce(v_sschool, public.my_school());
    if v_school is null then raise exception 'no_school'; end if;
    if v_school is distinct from public.my_school()
       and not public.is_school_manager(v_school)
       and not public.is_admin() then
      raise exception 'forbidden';
    end if;
  elsif p_scope = 'class' then
    v_class := coalesce(p_class, public.my_class());
    if v_class is null then raise exception 'no_class'; end if;
    if not (public.is_class_member(v_class) or public.is_class_staff(v_class)) then raise exception 'forbidden'; end if;
    select c.school_id into v_school
      from public.classes c
     where c.id = v_class and c.grade_id = v_sgrade and not c.is_archived;
    if v_school is null then raise exception 'grade_mismatch'; end if;
    if v_sschool is not null and v_sschool <> v_school then raise exception 'lesson_not_available'; end if;
    if not public._is_class_subject_enabled(v_class, v_subject) then
      raise exception 'subject_not_in_class';
    end if;
  else
    raise exception 'bad_scope';
  end if;

  if not public._is_trusted_for(v_subject, p_scope, v_school, v_class) then
    v_lim := case when public.is_teacher() then public._limit('teacher_total') else public._limit('student_total') end;
    select count(*) into v_total from public.contributions where author_id = v_uid and state <> 'deleted';
    if v_total >= v_lim then raise exception 'quota_total_reached'; end if;
  end if;

  v_code := case when p_visibility in ('scope', 'unlisted') then public._gen_code() else null end;
  insert into public.contributions
    (subject_id, lesson_id, author_id, kind, scope, school_id, class_id, visibility, access_code, is_class_assignment)
  values
    (v_subject, p_lesson, v_uid, p_kind, p_scope, v_school, v_class, p_visibility, v_code, coalesce(p_is_class_assignment, false))
  returning id into v_c;

  insert into public.revisions (contribution_id, rev_no, title)
  values (v_c, 1, p_title)
  returning id into v_r;

  return jsonb_build_object('contribution_id', v_c, 'revision_id', v_r, 'access_code', v_code);
end $$;

-- 4. Lọc bài giao lớp khỏi danh sách bài chung & ngân hàng luyện tập công khai
create or replace function public.list_contribution_cards(
  p_lesson uuid,
  p_kind content_kind,
  p_scope text default null::text,
  p_scope_id uuid default null::uuid
)
returns table(
  contribution_id uuid,
  revision_id uuid,
  title text,
  author_id uuid,
  author_name text,
  author_avatar_path text,
  rating_avg numeric,
  rating_count bigint,
  view_count bigint,
  score numeric,
  published_at timestamp with time zone,
  my_stars smallint,
  scope text,
  scope_school_id uuid,
  scope_class_id uuid
)
language sql
stable
security definer
set search_path = public
as $$
  select c.id, r.id, r.title, c.author_id, p.display_name, p.avatar_path,
         round(rt.avg_stars, 2), rt.n, vw.n,
         round((3 * 3.5 + coalesce(rt.sum_stars, 0)) / (3 + rt.n), 3),
         r.reviewed_at, my.stars, c.scope, c.school_id, c.class_id
    from public.contributions c
    join public.revisions r on r.id = c.published_revision_id
    left join public.profiles p on p.id = c.author_id
    left join lateral (
      select count(*) as n, sum(x.stars) as sum_stars, avg(x.stars) as avg_stars
        from public.contribution_ratings x where x.contribution_id = c.id) rt on true
    left join lateral (
      select count(*) as n from public.contribution_views v where v.contribution_id = c.id) vw on true
    left join public.contribution_ratings my on my.contribution_id = c.id and my.user_id = auth.uid()
   where c.lesson_id = p_lesson and c.kind = p_kind and c.state = 'active' and auth.uid() is not null
     and c.visibility = 'scope'
     and coalesce(c.is_class_assignment, false) = false
     and public._can_view_scope(c.scope, c.school_id, c.class_id)
     and (p_scope is null or c.scope = p_scope)
     and (p_scope_id is null or c.school_id = p_scope_id or c.class_id = p_scope_id)
   order by 10 desc, 9 desc, 11 desc;
$$;

create or replace function public.list_subject_contribution_cards(
  p_subject uuid,
  p_kind content_kind,
  p_scope text default null::text,
  p_scope_id uuid default null::uuid,
  p_unassigned_only boolean default true
)
returns table(
  contribution_id uuid,
  revision_id uuid,
  title text,
  author_id uuid,
  author_name text,
  author_avatar_path text,
  rating_avg numeric,
  rating_count bigint,
  view_count bigint,
  score numeric,
  published_at timestamp with time zone,
  my_stars smallint,
  scope text,
  scope_school_id uuid,
  scope_class_id uuid
)
language sql
stable
security definer
set search_path = public
as $$
  select c.id, r.id, r.title, c.author_id, p.display_name, p.avatar_path,
         round(rt.avg_stars, 2), rt.n, vw.n,
         round((3 * 3.5 + coalesce(rt.sum_stars, 0)) / (3 + rt.n), 3),
         r.reviewed_at, my.stars, c.scope, c.school_id, c.class_id
    from public.contributions c
    join public.revisions r on r.id = c.published_revision_id
    left join public.profiles p on p.id = c.author_id
    left join lateral (
      select count(*) as n, sum(x.stars) as sum_stars, avg(x.stars) as avg_stars
        from public.contribution_ratings x where x.contribution_id = c.id) rt on true
    left join lateral (
      select count(*) as n from public.contribution_views v where v.contribution_id = c.id) vw on true
    left join public.contribution_ratings my on my.contribution_id = c.id and my.user_id = auth.uid()
   where c.subject_id = p_subject
     and (not p_unassigned_only or c.lesson_id is null)
     and c.kind = p_kind and c.state = 'active' and auth.uid() is not null
     and c.visibility = 'scope'
     and coalesce(c.is_class_assignment, false) = false
     and public._can_view_scope(c.scope, c.school_id, c.class_id)
     and (p_scope is null or c.scope = p_scope)
     and (p_scope_id is null or c.school_id = p_scope_id or c.class_id = p_scope_id)
   order by 10 desc, 9 desc, 11 desc;
$$;

create or replace function public.pool_subject_questions(p_subject uuid)
returns setof public.questions
language sql
stable
set search_path = public
as $$
  select distinct on (coalesce(q.content_hash, q.id::text)) q.*
    from public.questions q
    join public.contributions c on c.published_revision_id = q.revision_id
   where c.subject_id = p_subject
     and c.kind = 'quiz'
     and c.state = 'active'
     and coalesce(c.is_class_assignment, false) = false
     and q.valid
     and not q.hidden
   order by coalesce(q.content_hash, q.id::text), q.created_at;
$$;

-- 5. Cập nhật create_class_post & update_class_post (thêm p_max_attempts)
drop function if exists public.create_class_post(uuid, uuid, text, text, jsonb, timestamp with time zone, uuid, text);

create or replace function public.create_class_post(
  p_class uuid,
  p_subject uuid,
  p_kind text,
  p_title text,
  p_body jsonb,
  p_due timestamp with time zone default null::timestamp with time zone,
  p_contribution uuid default null::uuid,
  p_section text default null::text,
  p_max_attempts int default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid; v_uid uuid := auth.uid(); v_ok boolean; v_cname text; v_sname text; v_sec text; v_kind text; m record;
  v_max_att int;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if public.is_banned() then raise exception 'banned'; end if;
  if not public._is_class_subject_enabled(p_class, p_subject) then
    raise exception 'subject_not_in_class';
  end if;

  v_ok := public.is_admin()
       or exists (select 1 from public.class_subject_teachers t
                   where t.class_id = p_class and t.subject_id = p_subject and t.teacher_id = v_uid)
       or exists (select 1 from public.classes c
                    join public.subjects s on s.grade_id = c.grade_id and (s.school_id is null or s.school_id = c.school_id)
                   where c.id = p_class and s.id = p_subject
                     and (c.homeroom_teacher_id = v_uid or public.is_school_manager(c.school_id)));
  if not v_ok then raise exception 'forbidden'; end if;

  v_sec := coalesce(nullif(btrim(p_section), ''), case when p_kind = 'notice' then 'ly-thuyet' else 'tu-luyen' end);
  if v_sec not in ('ly-thuyet', 'tu-luyen', 'tai-len') then v_sec := 'tu-luyen'; end if;
  v_kind := case when v_sec = 'ly-thuyet' and p_kind = 'notice' then 'notice' else coalesce(nullif(btrim(p_kind), ''), 'assignment') end;
  v_max_att := case when p_max_attempts is not null and p_max_attempts >= 1 then least(99, p_max_attempts) else null end;

  insert into public.class_posts (class_id, subject_id, author_id, kind, section, title, body, due_at, contribution_id, max_attempts)
  values (p_class, p_subject, v_uid, v_kind, v_sec, p_title, p_body, p_due, p_contribution, v_max_att)
  returning id into v_id;

  select name into v_cname from public.classes where id = p_class;
  select name into v_sname from public.subjects where id = p_subject;
  for m in select student_id from public.class_members where class_id = p_class and student_id <> v_uid loop
    perform public._notify(m.student_id, 'class_post',
      (case v_sec when 'ly-thuyet' then 'Bài lý thuyết mới' when 'tai-len' then 'Tóm tắt mới' else 'Bài tự luyện mới' end)
      || ' - ' || v_sname,
      p_title,
      jsonb_build_object('type', 'class_post', 'class_id', p_class, 'post_id', v_id, 'section', v_sec));
  end loop;
  return v_id;
end $$;

drop function if exists public.update_class_post(uuid, text, jsonb, timestamp with time zone, text);

create or replace function public.update_class_post(
  p_post uuid,
  p_title text,
  p_body jsonb,
  p_due timestamp with time zone default null::timestamp with time zone,
  p_section text default null::text,
  p_max_attempts int default -1
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sec text;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  v_sec := nullif(btrim(coalesce(p_section, '')), '');
  if v_sec is not null and v_sec not in ('ly-thuyet', 'tu-luyen', 'tai-len') then raise exception 'bad_section'; end if;
  update public.class_posts
     set title = p_title,
         body = p_body,
         due_at = p_due,
         section = coalesce(v_sec, section),
         kind = case when v_sec is null then kind when v_sec = 'ly-thuyet' then 'notice' else 'assignment' end,
         max_attempts = case
           when p_max_attempts is null or p_max_attempts = 0 then null
           when p_max_attempts < 0 then max_attempts
           else least(99, p_max_attempts)
         end,
         updated_at = now()
   where id = p_post and state = 'active'
     and (author_id = auth.uid() or public.is_admin() or public._is_class_manager(class_id));
  if not found then raise exception 'not_found'; end if;
end $$;

-- 6. Cập nhật save_attempt: lưu fast_answer_count / fast_answer_events / class_post_id & khóa hạn/lượt làm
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
  v_fast_count int;
  v_fast_events jsonb;
  v_class_post uuid;
  v_cp public.class_posts%rowtype;
  v_prev_attempts int;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if p_answers is null or jsonb_typeof(p_answers) <> 'array' or jsonb_array_length(p_answers) = 0 then
    raise exception 'bad_answers';
  end if;

  v_n := jsonb_array_length(p_answers);
  v_lesson := nullif(p_attempt->>'lesson_id', '')::uuid;
  v_contrib := nullif(p_attempt->>'contribution_id', '')::uuid;
  v_class_post := nullif(p_attempt->>'class_post_id', '')::uuid;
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
  v_fast_count := greatest(0, coalesce(nullif(p_attempt->>'fast_answer_count', '')::int, 0));
  v_fast_events := case
    when jsonb_typeof(p_attempt->'fast_answer_events') = 'array' then p_attempt->'fast_answer_events'
    else '[]'::jsonb
  end;

  if v_class_post is not null then
    select * into v_cp from public.class_posts where id = v_class_post and state = 'active';
    if found then
      if v_cp.due_at is not null and now() > v_cp.due_at then
        raise exception 'assignment_expired';
      end if;
      if v_cp.max_attempts is not null then
        select count(*) into v_prev_attempts
          from public.quiz_attempts qa
         where qa.user_id = v_uid
           and (
             qa.class_post_id = v_cp.id
             or (qa.class_post_id is null and v_cp.contribution_id is not null and qa.contribution_id = v_cp.contribution_id and qa.submitted_at >= v_cp.created_at)
           );
        if v_prev_attempts >= v_cp.max_attempts then
          raise exception 'max_attempts_reached';
        end if;
      end if;
    end if;
  end if;

  insert into public.quiz_attempts
    (user_id, subject_id, lesson_id, source, contribution_id, revision_id, question_count, correct_count, score,
     time_limit_sec, duration_sec, tab_switch_count, tab_switch_events, fast_answer_count, fast_answer_events, class_post_id)
  values (
    v_uid, v_subject, v_lesson, p_attempt->>'source',
    v_contrib, nullif(p_attempt->>'revision_id', '')::uuid,
    v_n,
    (select count(*) from jsonb_array_elements(p_answers) a where (a->>'is_correct')::boolean),
    (p_attempt->>'score')::numeric,
    nullif(p_attempt->>'time_limit_sec', '')::int,
    nullif(p_attempt->>'duration_sec', '')::int,
    v_tab_count,
    v_tab_events,
    v_fast_count,
    v_fast_events,
    v_class_post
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

-- 7. Cập nhật get_attempt_full_review trả thêm fast_answer_count & fast_answer_events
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
      'tab_switch_events', v_qa.tab_switch_events,
      'fast_answer_count', v_qa.fast_answer_count,
      'fast_answer_events', v_qa.fast_answer_events
    ),
    'questions', v_questions
  );
end $$;

-- 8. Báo cáo phân tích chi tiết sau bài giao (3 tầng + phân bố điểm + độ khó & phương án nhiễu)
create or replace function public.class_post_report_analytics(
  p_post uuid,
  p_anonymize boolean default false
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_cp public.class_posts%rowtype;
  v_class_name text;
  v_subject_name text;
  v_contrib_kind text;
  v_students jsonb;
  v_summary jsonb;
  v_qanalysis jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  select * into v_cp from public.class_posts where id = p_post and state = 'active';
  if not found then raise exception 'not_found'; end if;

  if not (
    public.is_admin()
    or public.is_class_staff(v_cp.class_id)
    or v_cp.author_id = v_uid
  ) then
    raise exception 'forbidden';
  end if;

  select name into v_class_name from public.classes where id = v_cp.class_id;
  select name into v_subject_name from public.subjects where id = v_cp.subject_id;
  if v_cp.contribution_id is not null then
    select kind::text into v_contrib_kind from public.contributions where id = v_cp.contribution_id;
  end if;

  with roster as (
    select cm.student_id,
           coalesce(p.display_name, 'Học sinh') as display_name,
           row_number() over (order by coalesce(p.display_name, ''), cm.student_id) as n
      from public.class_members cm
      left join public.profiles p on p.id = cm.student_id
     where cm.class_id = v_cp.class_id
  ),
  matched_attempts as (
    select qa.*,
           row_number() over (partition by qa.user_id order by qa.submitted_at asc) as attempt_no
      from public.quiz_attempts qa
      join roster r on r.student_id = qa.user_id
     where (
       qa.class_post_id = v_cp.id
       or (qa.class_post_id is null and v_cp.contribution_id is not null and qa.contribution_id = v_cp.contribution_id)
     )
  ),
  per_student as (
    select
      r.n,
      r.student_id,
      r.display_name,
      coalesce(agg.attempts_count, 0)::int as attempts_count,
      latest.id as latest_attempt_id,
      latest.score as latest_score,
      agg.best_score,
      latest.correct_count as latest_correct_count,
      latest.question_count as latest_question_count,
      latest.duration_sec as latest_duration_sec,
      latest.submitted_at as latest_submitted_at,
      coalesce(agg.max_tab, 0)::int as max_tab_switch_count,
      coalesce(agg.total_tab, 0)::int as total_tab_switches,
      coalesce(agg.max_fast, 0)::int as max_fast_answer_count,
      coalesce(agg.total_fast, 0)::int as total_fast_answers,
      coalesce(agg.attempts_json, '[]'::jsonb) as attempts_json,
      cv.day as viewed_day,
      case
        when v_contrib_kind = 'quiz' then
          case
            when latest.id is null then 'missing'
            when v_cp.due_at is not null and latest.submitted_at > v_cp.due_at then 'late'
            else 'submitted'
          end
        else
          case
            when cv.day is not null then 'submitted'
            else 'missing'
          end
      end as status
    from roster r
    left join lateral (
      select
        count(*) as attempts_count,
        max(ma.score) as best_score,
        max(ma.tab_switch_count) as max_tab,
        sum(ma.tab_switch_count) as total_tab,
        max(ma.fast_answer_count) as max_fast,
        sum(ma.fast_answer_count) as total_fast,
        jsonb_agg(
          jsonb_build_object(
            'attempt_id', ma.id,
            'attempt_no', ma.attempt_no,
            'score', ma.score,
            'correct_count', ma.correct_count,
            'question_count', ma.question_count,
            'duration_sec', ma.duration_sec,
            'submitted_at', ma.submitted_at,
            'tab_switch_count', ma.tab_switch_count,
            'tab_switch_events', ma.tab_switch_events,
            'fast_answer_count', ma.fast_answer_count,
            'fast_answer_events', ma.fast_answer_events
          ) order by ma.submitted_at desc
        ) as attempts_json
      from matched_attempts ma
      where ma.user_id = r.student_id
    ) agg on true
    left join lateral (
      select ma.*
        from matched_attempts ma
       where ma.user_id = r.student_id
       order by ma.submitted_at desc
       limit 1
    ) latest on true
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
      'attempts_count', ps.attempts_count,
      'latest_attempt_id', ps.latest_attempt_id,
      'latest_score', ps.latest_score,
      'best_score', ps.best_score,
      'correct_count', ps.latest_correct_count,
      'question_count', ps.latest_question_count,
      'latest_duration_sec', ps.latest_duration_sec,
      'latest_submitted_at', coalesce(ps.latest_submitted_at, ps.viewed_day::timestamptz),
      'max_tab_switch_count', ps.max_tab_switch_count,
      'total_tab_switches', ps.total_tab_switches,
      'max_fast_answer_count', ps.max_fast_answer_count,
      'total_fast_answers', ps.total_fast_answers,
      'has_warning', (ps.max_tab_switch_count > 0 or ps.max_fast_answer_count > 0),
      'attempts', ps.attempts_json
    ) order by ps.n), '[]'::jsonb),
    jsonb_build_object(
      'total_students', count(*),
      'submitted_count', count(*) filter (where ps.status = 'submitted'),
      'late_count', count(*) filter (where ps.status = 'late'),
      'missing_count', count(*) filter (where ps.status = 'missing'),
      'total_attempts', coalesce(sum(ps.attempts_count), 0),
      'avg_score', round(avg(ps.latest_score) filter (where ps.latest_score is not null), 2),
      'avg_duration_sec', round(avg(ps.latest_duration_sec) filter (where ps.latest_duration_sec is not null))::int,
      'tab_flag_students', count(*) filter (where ps.max_tab_switch_count > 0),
      'fast_flag_students', count(*) filter (where ps.max_fast_answer_count > 0),
      'warning_students', count(*) filter (where ps.max_tab_switch_count > 0 or ps.max_fast_answer_count > 0),
      'score_distribution', jsonb_build_object(
        'under_5', count(*) filter (where ps.latest_score is not null and ps.latest_score < 5),
        'from_5_to_65', count(*) filter (where ps.latest_score is not null and ps.latest_score >= 5 and ps.latest_score < 6.5),
        'from_65_to_8', count(*) filter (where ps.latest_score is not null and ps.latest_score >= 6.5 and ps.latest_score < 8),
        'from_8_to_10', count(*) filter (where ps.latest_score is not null and ps.latest_score >= 8)
      )
    )
  into v_students, v_summary
  from per_student ps;

  if v_contrib_kind = 'quiz' and v_cp.contribution_id is not null then
    with class_answers as (
      select aa.question_key, aa.position, aa.response, aa.is_correct, aa.points
        from public.attempt_answers aa
        join public.quiz_attempts qa on qa.id = aa.attempt_id
        join public.class_members cm on cm.student_id = qa.user_id and cm.class_id = v_cp.class_id
       where (
         qa.class_post_id = v_cp.id
         or (qa.class_post_id is null and qa.contribution_id = v_cp.contribution_id)
       )
    ),
    q_stats as (
      select
        ca.question_key,
        min(ca.position) as min_pos,
        count(*)::int as total_ans,
        count(*) filter (where ca.is_correct)::int as right_ans,
        count(*) filter (where not ca.is_correct)::int as wrong_ans,
        round(avg(ca.points)::numeric, 3) as avg_pts
      from class_answers ca
      group by ca.question_key
    ),
    q_enriched as (
      select
        gs.*,
        q.qtype::text as qtype,
        q.content,
        q.options,
        q.answer,
        case
          when q.qtype = 'mcq' then (
            select jsonb_build_object(
              'kind', 'mcq',
              'option_index', d.opt_idx,
              'option_letter', chr(65 + d.opt_idx),
              'label', public._extract_doc_preview(q.options -> d.opt_idx, 120),
              'picked_count', d.cnt,
              'picked_rate', round((d.cnt::numeric * 100.0) / greatest(1, gs.total_ans), 1),
              'wrong_share', round((d.cnt::numeric * 100.0) / greatest(1, gs.wrong_ans), 1)
            )
            from (
              select (ca.response->>'index')::int as opt_idx, count(*)::int as cnt
                from class_answers ca
               where ca.question_key = gs.question_key
                 and not ca.is_correct
                 and ca.response ? 'index'
                 and (ca.response->>'index') ~ '^[0-9]+$'
                 and (ca.response->>'index')::int <> coalesce((q.answer->>'index')::int, -1)
               group by (ca.response->>'index')::int
               order by cnt desc, opt_idx asc
               limit 1
            ) d
          )
          when q.qtype = 'tf' then (
            select jsonb_build_object(
              'kind', 'tf',
              'statement_index', d.stmt_idx,
              'statement_letter', chr(97 + d.stmt_idx),
              'label', public._extract_doc_preview(q.options -> d.stmt_idx, 120),
              'picked_count', d.wrong_cnt,
              'picked_rate', round((d.wrong_cnt::numeric * 100.0) / greatest(1, gs.total_ans), 1)
            )
            from (
              select idx as stmt_idx, count(*)::int as wrong_cnt
                from class_answers ca
                cross join generate_series(0, 3) as idx
               where ca.question_key = gs.question_key
                 and jsonb_typeof(ca.response->'values') = 'array'
                 and (
                   ca.response->'values'->idx is null
                   or jsonb_typeof(ca.response->'values'->idx) <> 'boolean'
                   or (ca.response->'values'->idx)::text <> coalesce((q.answer->'values'->idx)::text, '')
                 )
               group by idx
               order by wrong_cnt desc, idx asc
               limit 1
            ) d
            where d.wrong_cnt > 0
          )
          when q.qtype = 'short' then (
            select jsonb_build_object(
              'kind', 'short',
              'text', d.sample_text,
              'picked_count', d.cnt,
              'picked_rate', round((d.cnt::numeric * 100.0) / greatest(1, gs.total_ans), 1)
            )
            from (
              select lower(btrim(ca.response->>'text')) as norm_txt,
                     min(btrim(ca.response->>'text')) as sample_text,
                     count(*)::int as cnt
                from class_answers ca
               where ca.question_key = gs.question_key
                 and not ca.is_correct
                 and nullif(btrim(coalesce(ca.response->>'text', '')), '') is not null
               group by lower(btrim(ca.response->>'text'))
               order by cnt desc, norm_txt asc
               limit 1
            ) d
          )
          else null
        end as top_distractor
      from q_stats gs
      join lateral (
        select q2.qtype, q2.content, q2.options, q2.answer
          from public.questions q2
         where q2.question_key = gs.question_key
         order by q2.created_at desc
         limit 1
      ) q on true
    )
    select coalesce(jsonb_agg(jsonb_build_object(
      'question_key', qe.question_key,
      'position', qe.min_pos,
      'qtype', qe.qtype,
      'preview', public._extract_doc_preview(qe.content, 160),
      'answers_count', qe.total_ans,
      'correct_count', qe.right_ans,
      'wrong_count', qe.wrong_ans,
      'correct_rate', round((qe.right_ans::numeric * 100.0) / greatest(1, qe.total_ans), 1),
      'wrong_rate', round((qe.wrong_ans::numeric * 100.0) / greatest(1, qe.total_ans), 1),
      'avg_points', qe.avg_pts,
      'top_distractor', qe.top_distractor
    ) order by (qe.wrong_ans::numeric / greatest(1, qe.total_ans)) desc, qe.total_ans desc, qe.min_pos asc), '[]'::jsonb)
      into v_qanalysis
      from q_enriched qe;
  else
    v_qanalysis := '[]'::jsonb;
  end if;

  return jsonb_build_object(
    'post', jsonb_build_object(
      'post_id', v_cp.id,
      'class_id', v_cp.class_id,
      'class_name', coalesce(v_class_name, ''),
      'subject_id', v_cp.subject_id,
      'subject_name', coalesce(v_subject_name, ''),
      'title', v_cp.title,
      'kind', v_cp.kind,
      'contrib_kind', v_contrib_kind,
      'section', v_cp.section,
      'due_at', v_cp.due_at,
      'max_attempts', v_cp.max_attempts,
      'created_at', v_cp.created_at,
      'last_reminded_at', v_cp.last_reminded_at,
      'contribution_id', v_cp.contribution_id,
      'body', v_cp.body
    ),
    'summary', v_summary,
    'students', v_students,
    'question_analysis', coalesce(v_qanalysis, '[]'::jsonb)
  );
end $$;

-- 9. Điểm mạnh / yếu theo bài học của lớp hoặc từng học sinh
create or replace function public.class_lesson_mastery(
  p_class uuid,
  p_student uuid default null::uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_students jsonb;
  v_items jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if not (public.is_admin() or public.is_class_staff(p_class)) then
    raise exception 'forbidden';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'student_id', cm.student_id,
           'name', coalesce(p.display_name, 'Học sinh')
         ) order by coalesce(p.display_name, ''), cm.student_id), '[]'::jsonb)
    into v_students
    from public.class_members cm
    left join public.profiles p on p.id = cm.student_id
   where cm.class_id = p_class;

  with ans as (
    select
      coalesce(qa.subject_id, l.subject_id, c.subject_id) as subject_id,
      coalesce(qa.lesson_id, c.lesson_id) as lesson_id,
      qa.id as attempt_id,
      aa.is_correct,
      aa.points
    from public.attempt_answers aa
    join public.quiz_attempts qa on qa.id = aa.attempt_id
    join public.class_members cm on cm.student_id = qa.user_id and cm.class_id = p_class
    left join public.contributions c on c.id = qa.contribution_id
    left join public.lessons l on l.id = coalesce(qa.lesson_id, c.lesson_id)
   where (p_student is null or qa.user_id = p_student)
  ),
  grouped as (
    select
      a.subject_id,
      a.lesson_id,
      count(distinct a.attempt_id)::int as attempts_count,
      count(*)::int as answers_count,
      count(*) filter (where a.is_correct)::int as correct_count,
      round((avg(a.points) * 100.0)::numeric, 1) as accuracy_pct
    from ans a
    where a.subject_id is not null
    group by a.subject_id, a.lesson_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'subject_id', g.subject_id,
           'subject_name', coalesce(s.name, 'Môn học'),
           'lesson_id', g.lesson_id,
           'lesson_title', coalesce(l.title, 'Tổng hợp môn'),
           'attempts_count', g.attempts_count,
           'answers_count', g.answers_count,
           'correct_count', g.correct_count,
           'wrong_count', g.answers_count - g.correct_count,
           'accuracy_pct', g.accuracy_pct,
           'level', case
             when g.accuracy_pct < 50 then 'weak'
             when g.accuracy_pct < 80 then 'medium'
             else 'strong'
           end
         ) order by g.accuracy_pct asc, g.answers_count desc), '[]'::jsonb)
    into v_items
    from grouped g
    left join public.subjects s on s.id = g.subject_id
    left join public.lessons l on l.id = g.lesson_id;

  return jsonb_build_object(
    'scope', case when p_student is null then 'class' else 'student' end,
    'student_id', p_student,
    'students', v_students,
    'items', v_items
  );
end $$;

-- 10. Điểm mạnh / yếu cá nhân của chính học sinh
create or replace function public.my_lesson_mastery()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_items jsonb;
  v_total int;
  v_overall numeric;
  v_weak int;
  v_med int;
  v_strong int;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;

  with ans as (
    select
      coalesce(qa.subject_id, l.subject_id, c.subject_id) as subject_id,
      coalesce(qa.lesson_id, c.lesson_id) as lesson_id,
      qa.id as attempt_id,
      aa.is_correct,
      aa.points
    from public.attempt_answers aa
    join public.quiz_attempts qa on qa.id = aa.attempt_id
    left join public.contributions c on c.id = qa.contribution_id
    left join public.lessons l on l.id = coalesce(qa.lesson_id, c.lesson_id)
   where qa.user_id = v_uid
  ),
  grouped as (
    select
      a.subject_id,
      a.lesson_id,
      count(distinct a.attempt_id)::int as attempts_count,
      count(*)::int as answers_count,
      count(*) filter (where a.is_correct)::int as correct_count,
      round((avg(a.points) * 100.0)::numeric, 1) as accuracy_pct
    from ans a
    where a.subject_id is not null
    group by a.subject_id, a.lesson_id
  )
  select
    coalesce(jsonb_agg(jsonb_build_object(
      'subject_id', g.subject_id,
      'subject_name', coalesce(s.name, 'Môn học'),
      'lesson_id', g.lesson_id,
      'lesson_title', coalesce(l.title, 'Tổng hợp môn'),
      'attempts_count', g.attempts_count,
      'answers_count', g.answers_count,
      'correct_count', g.correct_count,
      'wrong_count', g.answers_count - g.correct_count,
      'accuracy_pct', g.accuracy_pct,
      'level', case
        when g.accuracy_pct < 50 then 'weak'
        when g.accuracy_pct < 80 then 'medium'
        else 'strong'
      end
    ) order by g.accuracy_pct asc, g.answers_count desc), '[]'::jsonb),
    coalesce(sum(g.answers_count), 0)::int,
    round(coalesce(avg(g.accuracy_pct), 0), 1),
    count(*) filter (where g.accuracy_pct < 50)::int,
    count(*) filter (where g.accuracy_pct >= 50 and g.accuracy_pct < 80)::int,
    count(*) filter (where g.accuracy_pct >= 80)::int
  into v_items, v_total, v_overall, v_weak, v_med, v_strong
  from grouped g
  left join public.subjects s on s.id = g.subject_id
  left join public.lessons l on l.id = g.lesson_id;

  return jsonb_build_object(
    'total_answers', v_total,
    'overall_accuracy_pct', v_overall,
    'weak_count', v_weak,
    'medium_count', v_med,
    'strong_count', v_strong,
    'items', v_items
  );
end $$;

-- 11. Xuất dữ liệu Excel (.xlsx) bảo vệ RLS nghiêm ngặt cho giáo viên/quản lý lớp
create or replace function public.export_class_post_excel_data(p_post uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_cp public.class_posts%rowtype;
  v_report jsonb;
  v_history jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  select * into v_cp from public.class_posts where id = p_post and state = 'active';
  if not found then raise exception 'not_found'; end if;

  if not (public.is_admin() or public.is_class_staff(v_cp.class_id)) then
    raise exception 'forbidden';
  end if;

  v_report := public.class_post_report_analytics(p_post, false);

  select coalesce(jsonb_agg(jsonb_build_object(
           'student_name', coalesce(p.display_name, 'Học sinh'),
           'attempt_no', sub.attempt_no,
           'score', sub.score,
           'correct_count', sub.correct_count,
           'question_count', sub.question_count,
           'duration_sec', sub.duration_sec,
           'submitted_at', sub.submitted_at,
           'tab_switch_count', sub.tab_switch_count,
           'fast_answer_count', sub.fast_answer_count
         ) order by coalesce(p.display_name, ''), sub.attempt_no asc), '[]'::jsonb)
    into v_history
    from (
      select qa.*,
             row_number() over (partition by qa.user_id order by qa.submitted_at asc) as attempt_no
        from public.quiz_attempts qa
        join public.class_members cm on cm.student_id = qa.user_id and cm.class_id = v_cp.class_id
       where (
         qa.class_post_id = v_cp.id
         or (qa.class_post_id is null and v_cp.contribution_id is not null and qa.contribution_id = v_cp.contribution_id)
       )
    ) sub
    left join public.profiles p on p.id = sub.user_id;

  return jsonb_build_object(
    'post', v_report->'post',
    'summary', v_report->'summary',
    'gradebook', v_report->'students',
    'attempt_history', v_history,
    'question_analysis', v_report->'question_analysis'
  );
end $$;

-- 12. Nhắc học sinh chưa làm qua thông báo web & SMTP (cooldown 30 phút)
create or replace function public.remind_missing_class_post_students(p_post uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_cp public.class_posts%rowtype;
  v_contrib_kind text;
  v_class_name text;
  v_subject_name text;
  v_teacher_name text;
  v_reminded int := 0;
  v_queued int := 0;
  m record;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if public.is_banned() then raise exception 'banned'; end if;
  select * into v_cp from public.class_posts where id = p_post and state = 'active' for update;
  if not found then raise exception 'not_found'; end if;

  if not (public.is_admin() or public.is_class_staff(v_cp.class_id) or v_cp.author_id = v_uid) then
    raise exception 'forbidden';
  end if;

  if v_cp.last_reminded_at is not null and v_cp.last_reminded_at > now() - interval '30 minutes' then
    raise exception 'reminder_cooldown';
  end if;

  select name into v_class_name from public.classes where id = v_cp.class_id;
  select name into v_subject_name from public.subjects where id = v_cp.subject_id;
  select display_name into v_teacher_name from public.profiles where id = v_uid;
  if v_cp.contribution_id is not null then
    select kind::text into v_contrib_kind from public.contributions where id = v_cp.contribution_id;
  end if;

  for m in
    select cm.student_id
      from public.class_members cm
     where cm.class_id = v_cp.class_id
       and cm.student_id <> v_uid
       and (
         (v_contrib_kind = 'quiz' and not exists (
           select 1 from public.quiz_attempts qa
            where qa.user_id = cm.student_id
              and (qa.class_post_id = v_cp.id or (qa.class_post_id is null and qa.contribution_id = v_cp.contribution_id))
         ))
         or (coalesce(v_contrib_kind, '') <> 'quiz' and not exists (
           select 1 from public.contribution_views cv
            where cv.user_id = cm.student_id
              and v_cp.contribution_id is not null
              and cv.contribution_id = v_cp.contribution_id
         ))
       )
  loop
    v_reminded := v_reminded + 1;
    perform public._notify(
      m.student_id,
      'class_post',
      'Nhắc hoàn thành bài - ' || coalesce(v_subject_name, 'Lớp học'),
      v_cp.title,
      jsonb_build_object('type', 'class_post', 'class_id', v_cp.class_id, 'post_id', v_cp.id, 'section', v_cp.section)
    );
    if public._pref_on(m.student_id, 'email', 'class_posts') then
      insert into public.mail_outbox (event, to_user_id, payload)
      values (
        'class_post_reminder',
        m.student_id,
        jsonb_build_object(
          'post_id', v_cp.id,
          'class_id', v_cp.class_id,
          'class_name', coalesce(v_class_name, ''),
          'subject_name', coalesce(v_subject_name, ''),
          'title', v_cp.title,
          'due_at', v_cp.due_at,
          'teacher_name', coalesce(v_teacher_name, 'Giáo viên')
        )
      );
      v_queued := v_queued + 1;
    end if;
  end loop;

  if v_reminded > 0 then
    update public.class_posts set last_reminded_at = now() where id = v_cp.id;
  end if;

  return jsonb_build_object(
    'reminded_count', v_reminded,
    'queued_emails', v_queued,
    'last_reminded_at', case when v_reminded > 0 then now() else v_cp.last_reminded_at end
  );
end $$;

-- 13. Ngân hàng câu hỏi theo môn học để giáo viên nhặt câu giao bài theo bài học
create or replace function public.list_subject_question_bank(p_subject uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_rows jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if public.is_banned() then raise exception 'banned'; end if;

  select coalesce(jsonb_agg(sub.obj), '[]'::jsonb)
    into v_rows
    from (
      select jsonb_build_object(
        'id', q.id,
        'question_key', q.question_key,
        'qtype', q.qtype,
        'content', q.content,
        'options', q.options,
        'answer', q.answer,
        'explain', q.explain,
        'no_shuffle', q.no_shuffle,
        'lesson_id', q.lesson_id,
        'lesson_title', coalesce(l.title, 'Chung cả môn'),
        'contribution_title', coalesce(r.title, 'Bộ đề'),
        'preview', public._extract_doc_preview(q.content, 160)
      ) as obj
      from (
        select distinct on (coalesce(q0.content_hash, q0.id::text))
               q0.*, c0.lesson_id
          from public.questions q0
          join public.contributions c0 on c0.published_revision_id = q0.revision_id
         where c0.subject_id = p_subject
           and c0.kind = 'quiz'
           and c0.state = 'active'
           and q0.valid
           and not q0.hidden
           and (
             c0.author_id = v_uid
             or (
               c0.visibility = 'scope'
               and coalesce(c0.is_class_assignment, false) = false
               and public._can_view_scope(c0.scope, c0.school_id, c0.class_id)
             )
           )
         order by coalesce(q0.content_hash, q0.id::text), q0.created_at desc
         limit 400
      ) q
      left join public.revisions r on r.id = q.revision_id
      left join public.lessons l on l.id = q.lesson_id
      order by coalesce(l.sort, 9999) asc, coalesce(l.title, 'zzz') asc, q.position asc
    ) sub;

  return v_rows;
end $$;

-- 14. Thu hồi quyền anon / public và chỉ cấp cho authenticated trên toàn bộ RPC mới & cập nhật
revoke all on function public._extract_doc_preview(jsonb, int) from public, anon, authenticated;
grant execute on function public._extract_doc_preview(jsonb, int) to authenticated;

revoke all on function public.create_contribution_v2(uuid, uuid, content_kind, text, text, uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.create_contribution_v2(uuid, uuid, content_kind, text, text, uuid, text, boolean) to authenticated;

revoke all on function public.list_contribution_cards(uuid, content_kind, text, uuid) from public, anon, authenticated;
grant execute on function public.list_contribution_cards(uuid, content_kind, text, uuid) to authenticated;

revoke all on function public.list_subject_contribution_cards(uuid, content_kind, text, uuid, boolean) from public, anon, authenticated;
grant execute on function public.list_subject_contribution_cards(uuid, content_kind, text, uuid, boolean) to authenticated;

revoke all on function public.pool_subject_questions(uuid) from public, anon, authenticated;
grant execute on function public.pool_subject_questions(uuid) to authenticated;

revoke all on function public.create_class_post(uuid, uuid, text, text, jsonb, timestamp with time zone, uuid, text, int) from public, anon, authenticated;
grant execute on function public.create_class_post(uuid, uuid, text, text, jsonb, timestamp with time zone, uuid, text, int) to authenticated;

revoke all on function public.update_class_post(uuid, text, jsonb, timestamp with time zone, text, int) from public, anon, authenticated;
grant execute on function public.update_class_post(uuid, text, jsonb, timestamp with time zone, text, int) to authenticated;

revoke all on function public.save_attempt(jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.save_attempt(jsonb, jsonb) to authenticated;

revoke all on function public.get_attempt_full_review(uuid) from public, anon, authenticated;
grant execute on function public.get_attempt_full_review(uuid) to authenticated;

revoke all on function public.class_post_report_analytics(uuid, boolean) from public, anon, authenticated;
grant execute on function public.class_post_report_analytics(uuid, boolean) to authenticated;

revoke all on function public.class_lesson_mastery(uuid, uuid) from public, anon, authenticated;
grant execute on function public.class_lesson_mastery(uuid, uuid) to authenticated;

revoke all on function public.my_lesson_mastery() from public, anon, authenticated;
grant execute on function public.my_lesson_mastery() to authenticated;

revoke all on function public.export_class_post_excel_data(uuid) from public, anon, authenticated;
grant execute on function public.export_class_post_excel_data(uuid) to authenticated;

revoke all on function public.remind_missing_class_post_students(uuid) from public, anon, authenticated;
grant execute on function public.remind_missing_class_post_students(uuid) to authenticated;

revoke all on function public.list_subject_question_bank(uuid) from public, anon, authenticated;
grant execute on function public.list_subject_question_bank(uuid) to authenticated;
