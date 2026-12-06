-- =====================================================================
-- 06i: Cô lập bài học theo trường (lessons.school_id), cho phép đăng bài
--      không gắn bài học (contributions.subject_id + lesson_id nullable),
--      sửa my_scopes(), lọc khối ở school_subject_stats(), và vá các lỗi 06h.
-- =====================================================================

-- 1. Mở rộng lessons.school_id + unique index & RLS cô lập theo trường
alter table public.lessons
  add column if not exists school_id uuid references public.schools(id) on delete cascade;

create index if not exists lessons_subject_school_idx
  on public.lessons (subject_id, school_id);

alter table public.lessons
  drop constraint if exists lessons_subject_id_slug_key;

create unique index if not exists lessons_global_subject_slug_uidx
  on public.lessons (subject_id, slug)
  where school_id is null;

create unique index if not exists lessons_school_subject_slug_uidx
  on public.lessons (subject_id, school_id, slug)
  where school_id is not null;

update public.lessons l
   set school_id = s.school_id
  from public.subjects s
 where l.subject_id = s.id
   and s.school_id is not null
   and l.school_id is null;

drop policy if exists lessons_select on public.lessons;
create policy lessons_select on public.lessons
  for select to authenticated
  using (
    exists (select 1 from public.subjects s where s.id = lessons.subject_id)
    and (
      school_id is null
      or school_id = public.my_school()
      or public.is_school_manager(school_id)
      or exists (
        select 1 from public.school_subject_teachers t
         where t.school_id = lessons.school_id and t.teacher_id = (select auth.uid())
      )
      or (select public.is_admin())
    )
  );

-- 2. Mở rộng contributions.subject_id & quiz_attempts.subject_id, cho phép lesson_id nullable
alter table public.contributions
  add column if not exists subject_id uuid references public.subjects(id);

update public.contributions c
   set subject_id = l.subject_id
  from public.lessons l
 where c.lesson_id = l.id
   and c.subject_id is null;

alter table public.contributions
  alter column subject_id set not null;

alter table public.contributions
  alter column lesson_id drop not null;

create index if not exists contributions_subject_kind_idx
  on public.contributions (subject_id, kind);

create index if not exists contributions_subject_unassigned_idx
  on public.contributions (subject_id, kind)
  where lesson_id is null;

alter table public.quiz_attempts
  add column if not exists subject_id uuid references public.subjects(id);

update public.quiz_attempts qa
   set subject_id = l.subject_id
  from public.lessons l
 where qa.lesson_id = l.id
   and qa.subject_id is null;

alter table public.quiz_attempts
  alter column lesson_id drop not null;

create index if not exists quiz_attempts_subject_user_idx
  on public.quiz_attempts (subject_id, user_id);

-- 3. Sửa my_scopes(): chỉ trả trường/lớp thực sự thuộc hoặc trực tiếp quản lý/dạy
create or replace function public.my_scopes()
returns table (scope text, scope_id uuid, name text, grade_id smallint)
language sql stable security definer set search_path = public as $$
  select 'public'::text, null::uuid, 'Cộng đồng'::text, null::smallint
  union all
  select 'school'::text, s.id, s.name, null::smallint
    from public.schools s
   where s.id = public.my_school()
      or public.is_school_manager(s.id)
      or exists (
           select 1 from public.school_subject_teachers t
            where t.school_id = s.id and t.teacher_id = auth.uid()
         )
  union all
  select 'class'::text, c.id, c.name, c.grade_id
    from public.classes c
   where not c.is_archived
     and (
       c.id = public.my_class()
       or c.homeroom_teacher_id = auth.uid()
       or exists (
            select 1 from public.class_subject_teachers t
             where t.class_id = c.id and t.teacher_id = auth.uid()
          )
     );
$$;

-- 4. Sửa school_subject_stats(): lọc đúng grade_id của p_subject
create or replace function public.school_subject_stats(
  p_school uuid, p_subject uuid, p_anonymize boolean default false
) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_grade_id smallint;
  v_members jsonb;
  v_classes jsonb;
  v_wrong jsonb;
  v_total jsonb;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if not (public.is_admin() or public.is_school_manager(p_school)
          or exists (select 1 from public.school_subject_teachers t
                      where t.school_id = p_school and t.subject_id = p_subject and t.teacher_id = auth.uid())) then
    raise exception 'forbidden';
  end if;

  select s.grade_id into v_grade_id
    from public.subjects s
   where s.id = p_subject and (s.school_id is null or s.school_id = p_school);
  if v_grade_id is null then raise exception 'not_found'; end if;

  with grade_students as (
    select cm.student_id, p.display_name, c.id as class_id, c.name as class_name,
           row_number() over (order by c.name, p.display_name) as n
      from public.class_members cm
      join public.classes c on c.id = cm.class_id
       and c.school_id = p_school and c.grade_id = v_grade_id and not c.is_archived
      join public.profiles p on p.id = cm.student_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'student_id', case when p_anonymize then null else s.student_id end,
           'name', case when p_anonymize then 'HS ' || s.n else s.display_name end,
           'class', s.class_name,
           'attempts', coalesce(x.cnt, 0),
           'avg_score', x.avg_score,
           'last_active', x.last_at
         ) order by s.n), '[]'::jsonb)
    into v_members
    from grade_students s
    left join lateral (
      select count(*) as cnt, round(avg(qa.score), 2) as avg_score, max(qa.submitted_at) as last_at
        from public.quiz_attempts qa
        left join public.lessons l on l.id = qa.lesson_id
       where qa.user_id = s.student_id
         and coalesce(qa.subject_id, l.subject_id) = p_subject
    ) x on true;

  select coalesce(jsonb_agg(jsonb_build_object(
           'class_id', c.id,
           'name', c.name,
           'grade_id', c.grade_id,
           'members', (select count(*) from public.class_members m where m.class_id = c.id),
           'attempts', y.cnt,
           'avg_score', y.avg_score
         ) order by c.grade_id, c.name), '[]'::jsonb)
    into v_classes
    from public.classes c
    left join lateral (
      select count(*) as cnt, round(avg(qa.score), 2) as avg_score
        from public.quiz_attempts qa
        left join public.lessons l on l.id = qa.lesson_id
       where coalesce(qa.subject_id, l.subject_id) = p_subject
         and qa.user_id in (select m2.student_id from public.class_members m2 where m2.class_id = c.id)
    ) y on true
   where c.school_id = p_school and c.grade_id = v_grade_id and not c.is_archived;

  select coalesce(jsonb_agg(top.w order by (top.w ->> 'wrong_rate')::numeric desc, (top.w ->> 'answers')::int desc), '[]'::jsonb)
    into v_wrong
    from (
      select jsonb_build_object(
               'question_key', g.question_key,
               'answers', g.total,
               'wrong_rate', round(g.wrong::numeric / g.total, 2),
               'preview', left((select string_agg(t #>> '{}', ' ') from jsonb_path_query(q.content, '$.**.text') t), 140)
             ) as w
        from (
          select aa.question_key, count(*) as total, count(*) filter (where not aa.is_correct) as wrong
            from public.attempt_answers aa
            join public.quiz_attempts qa on qa.id = aa.attempt_id
            left join public.lessons l on l.id = qa.lesson_id
           where coalesce(qa.subject_id, l.subject_id) = p_subject
             and qa.user_id in (
               select cm.student_id
                 from public.class_members cm
                 join public.classes c on c.id = cm.class_id
                where c.school_id = p_school and c.grade_id = v_grade_id and not c.is_archived
             )
           group by aa.question_key having count(*) >= 3
        ) g
        join lateral (select content from public.questions where question_key = g.question_key order by created_at desc limit 1) q on true
       order by g.wrong::numeric / g.total desc, g.total desc
       limit 10
    ) top;

  select jsonb_build_object(
           'classes', (select count(*) from public.classes where school_id = p_school and grade_id = v_grade_id and not is_archived),
           'members', (select count(*) from public.class_members cm join public.classes c on c.id = cm.class_id where c.school_id = p_school and c.grade_id = v_grade_id and not c.is_archived),
           'attempts', count(*),
           'avg_score', round(avg(qa.score), 2)
         )
    into v_total
    from public.quiz_attempts qa
    left join public.lessons l on l.id = qa.lesson_id
   where coalesce(qa.subject_id, l.subject_id) = p_subject
     and qa.user_id in (
       select cm.student_id
         from public.class_members cm
         join public.classes c on c.id = cm.class_id
        where c.school_id = p_school and c.grade_id = v_grade_id and not c.is_archived
     );

  return jsonb_build_object('summary', v_total, 'classes', v_classes, 'members', v_members, 'hardest_questions', v_wrong);
end $$;

-- 5. RPC bài học theo trường & hệ thống
create or replace function public.create_lesson(
  p_subject uuid, p_title text, p_slug text, p_sort int default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_sub_school uuid;
begin
  if not public._can_edit_subject(p_subject) then raise exception 'forbidden'; end if;
  if p_title is null or btrim(p_title) = '' then raise exception 'name_required'; end if;
  if p_slug is null or p_slug !~ '^[a-z0-9-]+$' then raise exception 'bad_slug'; end if;
  select school_id into v_sub_school from public.subjects where id = p_subject;
  if not found then raise exception 'not_found'; end if;
  insert into public.lessons (subject_id, school_id, title, slug, sort)
  values (
    p_subject, v_sub_school, btrim(p_title), p_slug,
    coalesce(p_sort, (
      select coalesce(max(sort), 0) + 1 from public.lessons
       where subject_id = p_subject and school_id is not distinct from v_sub_school
    ))
  )
  returning id into v_id;
  return v_id;
exception when unique_violation then raise exception 'slug_taken';
end $$;

create or replace function public.create_school_lesson(
  p_school uuid, p_subject uuid, p_title text, p_slug text, p_sort int default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_sub_school uuid;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if public.is_banned() then raise exception 'banned'; end if;
  if p_school is null then raise exception 'no_school'; end if;
  if p_title is null or btrim(p_title) = '' then raise exception 'name_required'; end if;
  if p_slug is null or p_slug !~ '^[a-z0-9-]+$' then raise exception 'bad_slug'; end if;
  select school_id into v_sub_school from public.subjects where id = p_subject;
  if not found then raise exception 'not_found'; end if;
  if v_sub_school is not null and v_sub_school <> p_school then raise exception 'forbidden'; end if;
  if not (public.is_admin() or public.is_school_manager(p_school)
          or exists (select 1 from public.school_subject_teachers t
                      where t.school_id = p_school and t.subject_id = p_subject and t.teacher_id = auth.uid())) then
    raise exception 'forbidden';
  end if;

  insert into public.lessons (subject_id, school_id, title, slug, sort)
  values (
    p_subject, p_school, btrim(p_title), p_slug,
    coalesce(p_sort, (
      select coalesce(max(sort), 0) + 1 from public.lessons
       where subject_id = p_subject and (school_id is null or school_id = p_school)
    ))
  )
  returning id into v_id;
  return v_id;
exception when unique_violation then raise exception 'slug_taken';
end $$;

revoke all on function public.create_school_lesson(uuid, uuid, text, text, int) from public, anon, authenticated;
grant execute on function public.create_school_lesson(uuid, uuid, text, text, int) to authenticated;

create or replace function public.update_lesson(p_lesson uuid, p_title text, p_sort int)
returns void language plpgsql security definer set search_path = public as $$
declare v_subject uuid; v_school uuid;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  select subject_id, school_id into v_subject, v_school from public.lessons where id = p_lesson;
  if not found then raise exception 'not_found'; end if;
  if v_school is not null then
    if not (public.is_admin() or public.is_school_manager(v_school)
            or exists (select 1 from public.school_subject_teachers t
                        where t.school_id = v_school and t.subject_id = v_subject and t.teacher_id = auth.uid())) then
      raise exception 'forbidden';
    end if;
  else
    if not public._can_edit_subject(v_subject) then raise exception 'forbidden'; end if;
  end if;
  update public.lessons
     set title = coalesce(nullif(btrim(p_title), ''), title),
         sort = coalesce(p_sort, sort)
   where id = p_lesson;
end $$;

create or replace function public.delete_lesson(p_lesson uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_subject uuid; v_school uuid;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  select subject_id, school_id into v_subject, v_school from public.lessons where id = p_lesson;
  if not found then raise exception 'not_found'; end if;
  if v_school is not null then
    if not (public.is_admin() or public.is_school_manager(v_school)
            or exists (select 1 from public.school_subject_teachers t
                        where t.school_id = v_school and t.subject_id = v_subject and t.teacher_id = auth.uid())) then
      raise exception 'forbidden';
    end if;
  else
    if not public._can_edit_subject(v_subject) then raise exception 'forbidden'; end if;
  end if;
  if exists (select 1 from public.contributions where lesson_id = p_lesson) then
    raise exception 'lesson_has_content';
  end if;
  delete from public.lessons where id = p_lesson;
end $$;

-- 6. Vá admin_remove_school_manager, trigger đổi trường, create_class_post & update_class_post
create or replace function public.admin_remove_school_manager(p_school uuid, p_user uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  delete from public.school_managers where school_id = p_school and user_id = p_user;
end $$;

revoke all on function public.admin_remove_school_manager(uuid, uuid) from public, anon, authenticated;
grant execute on function public.admin_remove_school_manager(uuid, uuid) to authenticated;

create or replace function public.admin_set_school_manager(p_school uuid, p_user uuid, p_on boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_on then
    perform public.admin_assign_school_manager(p_school, p_user);
  else
    perform public.admin_remove_school_manager(p_school, p_user);
  end if;
end $$;

create or replace function public._sync_teacher_on_school_change()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.school_id is distinct from old.school_id then
    new.is_teacher := false;
    if old.school_id is not null then
      delete from public.school_managers where school_id = old.school_id and user_id = old.id;
      delete from public.school_subject_teachers where school_id = old.school_id and teacher_id = old.id;
      delete from public.class_subject_teachers t
       using public.classes c
       where t.class_id = c.id and c.school_id = old.school_id and t.teacher_id = old.id;
      update public.classes
         set homeroom_teacher_id = null
       where school_id = old.school_id and homeroom_teacher_id = old.id;
    end if;
  end if;
  return new;
end $$;

drop function if exists public.create_class_post(uuid, uuid, text, text, jsonb, timestamptz, uuid);
drop function if exists public.create_class_post(uuid, uuid, text, text, jsonb, timestamptz, uuid, text);

create or replace function public.create_class_post(
  p_class uuid,
  p_subject uuid,
  p_kind text,
  p_title text,
  p_body jsonb,
  p_due timestamptz default null,
  p_contribution uuid default null,
  p_section text default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id uuid; v_uid uuid := auth.uid(); v_ok boolean; v_cname text; v_sname text; v_sec text; v_kind text; m record;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if public.is_banned() then raise exception 'banned'; end if;
  v_ok := public.is_admin()
       or exists (select 1 from public.class_subject_teachers t
                   where t.class_id = p_class and t.subject_id = p_subject and t.teacher_id = v_uid)
       or exists (select 1 from public.classes c
                    join public.subjects s on s.grade_id = c.grade_id and (s.school_id is null or s.school_id = c.school_id)
                   where c.id = p_class and s.id = p_subject
                     and (c.homeroom_teacher_id = v_uid or public.is_school_manager(c.school_id)));
  if not v_ok then raise exception 'forbidden'; end if;

  v_sec := coalesce(nullif(btrim(coalesce(p_section, '')), ''), case when p_kind = 'notice' then 'ly-thuyet' else 'tu-luyen' end);
  if v_sec not in ('ly-thuyet', 'tu-luyen', 'tai-len') then v_sec := 'tu-luyen'; end if;
  v_kind := case when v_sec = 'ly-thuyet' then 'notice' else 'assignment' end;

  insert into public.class_posts (class_id, subject_id, author_id, kind, section, title, body, due_at, contribution_id)
  values (p_class, p_subject, v_uid, v_kind, v_sec, p_title, p_body, p_due, p_contribution)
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

revoke all on function public.create_class_post(uuid, uuid, text, text, jsonb, timestamptz, uuid, text) from public, anon, authenticated;
grant execute on function public.create_class_post(uuid, uuid, text, text, jsonb, timestamptz, uuid, text) to authenticated;

drop function if exists public.update_class_post(uuid, text, jsonb, timestamptz);
drop function if exists public.update_class_post(uuid, text, jsonb, timestamptz, text);

create or replace function public.update_class_post(
  p_post uuid,
  p_title text,
  p_body jsonb,
  p_due timestamptz default null,
  p_section text default null
) returns void language plpgsql security definer set search_path = public as $$
declare v_sec text;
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
         updated_at = now()
   where id = p_post and state = 'active'
     and (author_id = auth.uid() or public.is_admin() or public._is_class_manager(class_id));
  if not found then raise exception 'not_found'; end if;
end $$;

revoke all on function public.update_class_post(uuid, text, jsonb, timestamptz, text) from public, anon, authenticated;
grant execute on function public.update_class_post(uuid, text, jsonb, timestamptz, text) to authenticated;

-- 7. Tạo bài đóng góp hỗ trợ lesson_id NULL & toàn bộ RPC phụ thuộc
create or replace function public.create_contribution_v2(
  p_subject uuid,
  p_lesson uuid default null,
  p_kind public.content_kind default 'knowledge',
  p_title text default 'Bản nháp mới',
  p_scope text default 'public',
  p_class uuid default null,
  p_visibility text default 'scope'
) returns jsonb
language plpgsql security definer set search_path = public as $$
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
  else
    raise exception 'bad_scope';
  end if;

  if not public._is_trusted_for(v_subject, p_scope, v_school, v_class) then
    v_lim := case when public.is_teacher() then public._limit('teacher_total') else public._limit('student_total') end;
    select count(*) into v_total from public.contributions where author_id = v_uid and state <> 'deleted';
    if v_total >= v_lim then raise exception 'quota_total_reached'; end if;
  end if;

  v_code := case when p_visibility = 'unlisted' then public._gen_code() end;
  insert into public.contributions (subject_id, lesson_id, author_id, kind, scope, school_id, class_id, visibility, access_code)
    values (v_subject, p_lesson, v_uid, p_kind, p_scope, v_school, v_class, p_visibility, v_code)
    returning id into v_c;
  insert into public.revisions (contribution_id, rev_no, title)
    values (v_c, 1, p_title)
    returning id into v_r;
  return jsonb_build_object('contribution_id', v_c, 'revision_id', v_r, 'access_code', v_code);
end $$;

revoke all on function public.create_contribution_v2(uuid, uuid, public.content_kind, text, text, uuid, text) from public, anon, authenticated;
grant execute on function public.create_contribution_v2(uuid, uuid, public.content_kind, text, text, uuid, text) to authenticated;

create or replace function public.create_contribution(
  p_lesson uuid,
  p_kind public.content_kind,
  p_title text,
  p_scope text default 'public',
  p_class uuid default null,
  p_visibility text default 'scope'
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_subject uuid;
begin
  select l.subject_id into v_subject from public.lessons l where l.id = p_lesson;
  if v_subject is null then raise exception 'lesson_not_available'; end if;
  return public.create_contribution_v2(v_subject, p_lesson, p_kind, p_title, p_scope, p_class, p_visibility);
end $$;

create or replace function public.list_subject_contribution_cards(
  p_subject uuid,
  p_kind public.content_kind,
  p_scope text default null,
  p_scope_id uuid default null,
  p_unassigned_only boolean default true
) returns table (
  contribution_id uuid, revision_id uuid, title text, author_id uuid, author_name text, author_avatar_path text,
  rating_avg numeric, rating_count bigint, view_count bigint, score numeric,
  published_at timestamptz, my_stars smallint, scope text, scope_school_id uuid, scope_class_id uuid
) language sql stable security definer set search_path = public as $$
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
     and public._can_view_scope(c.scope, c.school_id, c.class_id)
     and (p_scope is null or c.scope = p_scope)
     and (p_scope_id is null or c.school_id = p_scope_id or c.class_id = p_scope_id)
   order by 10 desc, 9 desc, 11 desc;
$$;

revoke all on function public.list_subject_contribution_cards(uuid, public.content_kind, text, uuid, boolean) from public, anon, authenticated;
grant execute on function public.list_subject_contribution_cards(uuid, public.content_kind, text, uuid, boolean) to authenticated;

create or replace function public.pool_subject_questions(p_subject uuid)
returns setof public.questions
language sql stable set search_path = public as $$
  select distinct on (coalesce(q.content_hash, q.id::text)) q.*
    from public.questions q
    join public.contributions c on c.published_revision_id = q.revision_id
   where c.subject_id = p_subject and c.kind = 'quiz' and c.state = 'active' and q.valid and not q.hidden
   order by coalesce(q.content_hash, q.id::text), q.created_at;
$$;

revoke all on function public.pool_subject_questions(uuid) from public, anon, authenticated;
grant execute on function public.pool_subject_questions(uuid) to authenticated;

create or replace function public.my_wrong_subject_questions(p_subject uuid default null)
returns setof public.questions
language sql stable set search_path = public as $$
  with last_ans as (
    select distinct on (aa.question_key) aa.question_key, aa.is_correct
      from public.attempt_answers aa
      join public.quiz_attempts a on a.id = aa.attempt_id
      left join public.lessons l on l.id = a.lesson_id
     where a.user_id = auth.uid()
       and (p_subject is null or coalesce(a.subject_id, l.subject_id) = p_subject)
     order by aa.question_key, a.submitted_at desc
  )
  select q.*
    from last_ans la
    join public.questions q on q.question_key = la.question_key
    join public.contributions c on c.published_revision_id = q.revision_id
   where not la.is_correct and c.state = 'active' and q.valid and not q.hidden
   order by q.created_at;
$$;

revoke all on function public.my_wrong_subject_questions(uuid) from public, anon, authenticated;
grant execute on function public.my_wrong_subject_questions(uuid) to authenticated;

create or replace function public.submit_revision(p_revision uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_rev public.revisions%rowtype;
  v_c public.contributions%rowtype;
  v_subject uuid; v_name text; v_reviewer uuid; v_trusted boolean;
  v_pending int; v_daily int; v_lim int;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if public.is_banned() then raise exception 'banned'; end if;
  select r.* into v_rev
    from public.revisions r join public.contributions c on c.id = r.contribution_id
   where r.id = p_revision and c.author_id = v_uid and c.state = 'active'
   for update of r;
  if not found then raise exception 'not_found'; end if;
  if v_rev.status <> 'draft' then raise exception 'invalid_state'; end if;
  select * into v_c from public.contributions where id = v_rev.contribution_id;

  if v_c.visibility = 'private' then
    update public.revisions set status = 'pending', submitted_at = now(), updated_at = now() where id = p_revision;
    perform public._apply_review(p_revision, true, 'Tự duyệt (riêng tư)', v_uid);
    return;
  end if;

  if not public.has_recent_confirmation() then raise exception 'confirmation_required'; end if;
  v_subject := coalesce(v_c.subject_id, (select l.subject_id from public.lessons l where l.id = v_c.lesson_id));
  v_trusted := public._is_trusted_for(v_subject, v_c.scope, v_c.school_id, v_c.class_id);

  if not v_trusted then
    select count(*) into v_pending
      from public.revisions r join public.contributions c on c.id = r.contribution_id
     where c.author_id = v_uid and r.status = 'pending';
    v_lim := case when public.is_teacher() then public._limit('teacher_pending') else public._limit('student_pending') end;
    if v_pending >= v_lim then raise exception 'quota_pending_reached'; end if;
    select count(*) into v_daily
      from public.revisions r join public.contributions c on c.id = r.contribution_id
     where c.author_id = v_uid
       and r.submitted_at >= (date_trunc('day', now() at time zone 'Asia/Ho_Chi_Minh') at time zone 'Asia/Ho_Chi_Minh');
    if v_daily >= public._limit('daily_submits') then raise exception 'quota_daily_reached'; end if;
  end if;

  update public.revisions set status = 'pending', submitted_at = now(), updated_at = now() where id = p_revision;

  if v_trusted then
    perform public._apply_review(p_revision, true, 'Tự duyệt', v_uid);
    return;
  end if;

  v_reviewer := public._pick_reviewer(v_uid, v_subject, v_c.scope, v_c.school_id, v_c.class_id);
  update public.revisions set reviewer_id = v_reviewer where id = p_revision;
  select display_name into v_name from public.profiles where id = v_uid;
  perform public._enqueue_mail('review_requested', v_reviewer, jsonb_build_object(
    'revision_id', p_revision, 'contribution_id', v_c.id, 'kind', v_c.kind, 'title', v_rev.title,
    'author_name', v_name, 'has_errors', v_rev.has_errors, 'is_edit', v_c.published_revision_id is not null));
  perform public._notify(v_reviewer, 'review_assigned', 'Có bài cần bạn duyệt',
    coalesce(v_name, 'Một thành viên') || ' vừa nộp "' || v_rev.title || '"',
    jsonb_build_object('type', 'review', 'revision_id', p_revision, 'contribution_id', v_c.id));
end $$;

create or replace function public.review_revision(p_revision uuid, p_approve boolean, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_rev public.revisions%rowtype; v_c public.contributions%rowtype; v_subject uuid;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if public.is_banned() then raise exception 'banned'; end if;
  select * into v_rev from public.revisions where id = p_revision;
  if not found then raise exception 'not_found'; end if;
  select * into v_c from public.contributions where id = v_rev.contribution_id;
  if v_c.visibility = 'private' then raise exception 'not_found'; end if;
  v_subject := coalesce(v_c.subject_id, (select l.subject_id from public.lessons l where l.id = v_c.lesson_id));
  if not (public.is_admin() or v_rev.reviewer_id = v_uid
          or public._can_moderate(v_c.scope, v_c.school_id, v_c.class_id, v_subject)) then
    raise exception 'forbidden';
  end if;
  if v_c.author_id = v_uid then raise exception 'self_review'; end if;
  perform public._apply_review(p_revision, p_approve, p_note, v_uid);
end $$;

create or replace function public.delete_contribution(p_contribution uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_c public.contributions%rowtype; v_subject uuid;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  select * into v_c from public.contributions where id = p_contribution for update;
  if not found then raise exception 'not_found'; end if;
  v_subject := coalesce(v_c.subject_id, (select l.subject_id from public.lessons l where l.id = v_c.lesson_id));
  if v_c.author_id is distinct from v_uid and not public._can_moderate(v_c.scope, v_c.school_id, v_c.class_id, v_subject) then
    raise exception 'forbidden';
  end if;
  if v_c.author_id = v_uid and v_c.visibility <> 'private' and not public.has_recent_confirmation() then
    raise exception 'confirmation_required';
  end if;
  update public.contributions set state = 'deleted' where id = p_contribution;
end $$;

create or replace function public.set_contribution_state(p_contribution uuid, p_state public.content_state)
returns void language plpgsql security definer set search_path = public as $$
declare v_scope text; v_school uuid; v_class uuid; v_subject uuid;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  select c.scope, c.school_id, c.class_id, coalesce(c.subject_id, l.subject_id)
    into v_scope, v_school, v_class, v_subject
    from public.contributions c
    left join public.lessons l on l.id = c.lesson_id
   where c.id = p_contribution;
  if not found then raise exception 'not_found'; end if;
  if not public._can_moderate(v_scope, v_school, v_class, v_subject) then raise exception 'forbidden'; end if;
  update public.contributions set state = p_state where id = p_contribution;
end $$;

create or replace function public.set_contribution_visibility(p_contribution uuid, p_visibility text)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid(); v_c public.contributions%rowtype; v_subject uuid; v_code text; v_new uuid; v_old uuid;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if public.is_banned() then raise exception 'banned'; end if;
  if p_visibility is null or p_visibility not in ('scope', 'unlisted', 'private') then raise exception 'bad_visibility'; end if;
  select * into v_c from public.contributions where id = p_contribution for update;
  if not found then raise exception 'not_found'; end if;
  if v_c.author_id is distinct from v_uid and not public.is_admin() then raise exception 'forbidden'; end if;
  if v_c.state <> 'active' then raise exception 'invalid_state'; end if;
  if p_visibility = v_c.visibility then return v_c.access_code; end if;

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

  if p_visibility = 'unlisted' then
    v_code := public._gen_code();
  else
    v_code := null;
    delete from public.contribution_viewers where contribution_id = p_contribution;
  end if;
  update public.contributions set visibility = p_visibility, access_code = v_code where id = p_contribution;
  return v_code;
end $$;

create or replace function public.set_question_hidden(p_question uuid, p_hidden boolean)
returns void language plpgsql security definer set search_path = public as $$
declare v_scope text; v_school uuid; v_class uuid; v_subject uuid;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  select c.scope, c.school_id, c.class_id, coalesce(c.subject_id, l.subject_id)
    into v_scope, v_school, v_class, v_subject
    from public.questions q
    join public.revisions rv on rv.id = q.revision_id
    join public.contributions c on c.id = rv.contribution_id
    left join public.lessons l on l.id = c.lesson_id
   where q.id = p_question;
  if not found then raise exception 'not_found'; end if;
  if not public._can_moderate(v_scope, v_school, v_class, v_subject) then raise exception 'forbidden'; end if;
  update public.questions set hidden = p_hidden where id = p_question;
end $$;

create or replace function public.handle_report(
  p_report uuid, p_status public.report_status, p_note text default null, p_hide_question boolean default false
) returns void language plpgsql security definer set search_path = public as $$
declare v_r public.reports%rowtype; v_cid uuid; v_scope text; v_school uuid; v_class uuid; v_subject uuid;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  select * into v_r from public.reports where id = p_report for update;
  if not found then raise exception 'not_found'; end if;
  select c.id, c.scope, c.school_id, c.class_id, coalesce(c.subject_id, l.subject_id)
    into v_cid, v_scope, v_school, v_class, v_subject
    from public.contributions c
    left join public.lessons l on l.id = c.lesson_id
   where c.id = coalesce(v_r.contribution_id,
           (select rv.contribution_id from public.questions q join public.revisions rv on rv.id = q.revision_id
             where q.id = v_r.question_id));
  if not (public.is_admin() or (v_cid is not null and public._can_moderate(v_scope, v_school, v_class, v_subject))) then
    raise exception 'forbidden';
  end if;
  if p_hide_question and v_r.question_id is null then raise exception 'no_question'; end if;
  update public.reports set status = p_status, admin_note = p_note, handled_by = auth.uid(), handled_at = now()
   where id = p_report;
  if p_hide_question then update public.questions set hidden = true where id = v_r.question_id; end if;
end $$;

create or replace function public.list_reports(
  p_status public.report_status default 'open', p_school uuid default null, p_class uuid default null
) returns table (
  report_id uuid, status public.report_status, reason text, created_at timestamptz, handled_at timestamptz, admin_note text,
  reporter_id uuid, reporter_name text, question_id uuid, question_preview text,
  contribution_id uuid, contribution_title text, kind public.content_kind,
  lesson_id uuid, lesson_title text, subject_id uuid, subject_name text,
  scope text, school_id uuid, class_id uuid
) language sql stable security definer set search_path = public as $$
  select rp.id, rp.status, rp.reason, rp.created_at, rp.handled_at, rp.admin_note, rp.reporter_id, pr.display_name,
         rp.question_id,
         left((select string_agg(t #>> '{}', ' ') from jsonb_path_query(q.content, '$.**.text') t), 140),
         c.id, rv.title, c.kind, l.id, l.title, s.id, s.name, c.scope, c.school_id, c.class_id
    from public.reports rp
    left join public.questions q on q.id = rp.question_id
    left join public.revisions qrv on qrv.id = q.revision_id
    left join public.contributions c on c.id = coalesce(rp.contribution_id, qrv.contribution_id)
    left join public.lessons l on l.id = c.lesson_id
    left join public.subjects s on s.id = coalesce(c.subject_id, l.subject_id)
    left join public.revisions rv on rv.id = coalesce(c.published_revision_id, qrv.id)
    left join public.profiles pr on pr.id = rp.reporter_id
   where rp.status = p_status and auth.uid() is not null
     and ((c.id is null and public.is_admin())
          or (c.id is not null and public._can_moderate(c.scope, c.school_id, c.class_id, s.id)))
     and (p_school is null or c.school_id = p_school)
     and (p_class is null or c.class_id = p_class)
   order by rp.created_at desc
   limit 200;
$$;

create or replace function public.delete_subject(p_subject uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_school uuid;
begin
  select school_id into v_school from public.subjects where id = p_subject;
  if not found then raise exception 'not_found'; end if;
  if not (public.is_admin() or public.is_school_manager(v_school)) then raise exception 'forbidden'; end if;
  if exists (select 1 from public.contributions c where c.subject_id = p_subject) then
    raise exception 'subject_has_content';
  end if;
  delete from public.subjects where id = p_subject;
end $$;

create or replace function public.get_contribution_by_code(p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_c public.contributions%rowtype; v_out jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if public.is_banned() then raise exception 'banned'; end if;
  select * into v_c from public.contributions
   where access_code = upper(btrim(coalesce(p_code, ''))) and visibility = 'unlisted'
     and state = 'active' and published_revision_id is not null;
  if not found then raise exception 'invalid_code'; end if;
  if v_c.author_id is distinct from v_uid then
    insert into public.contribution_viewers (contribution_id, user_id, added_by) values (v_c.id, v_uid, v_uid)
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

create or replace function public.my_favorites(p_limit integer default 30, p_offset integer default 0)
returns table (
  contribution_id uuid, revision_id uuid, title text, kind public.content_kind,
  lesson_id uuid, lesson_title text, subject_id uuid, subject_name text, grade_id smallint,
  author_name text, rating_avg numeric, created_at timestamptz
) language sql stable security definer set search_path = public as $$
  select c.id, r.id, r.title, c.kind, l.id, l.title, s.id, s.name, s.grade_id, p.display_name,
         (select round(avg(x.stars), 2) from public.contribution_ratings x where x.contribution_id = c.id),
         f.created_at
    from public.favorites f
    join public.contributions c on c.id = f.contribution_id
    join public.revisions r on r.id = c.published_revision_id
    left join public.lessons l on l.id = c.lesson_id
    join public.subjects s on s.id = coalesce(c.subject_id, l.subject_id)
    left join public.profiles p on p.id = c.author_id
   where f.user_id = auth.uid() and auth.uid() is not null and c.state = 'active'
     and (c.author_id = auth.uid() or public._can_view_c(c.visibility, c.scope, c.school_id, c.class_id, c.id))
   order by f.created_at desc
   limit greatest(1, least(coalesce(p_limit, 30), 100)) offset greatest(coalesce(p_offset, 0), 0);
$$;

create or replace function public.my_view_history(p_limit integer default 30, p_offset integer default 0)
returns table (
  contribution_id uuid, title text, kind public.content_kind, subject_name text, lesson_title text, last_day date
) language sql stable security definer set search_path = public as $$
  select c.id, r.title, c.kind, s.name, l.title, max(v.day)
    from public.contribution_views v
    join public.contributions c on c.id = v.contribution_id and c.state = 'active' and c.published_revision_id is not null
    join public.revisions r on r.id = c.published_revision_id
    left join public.lessons l on l.id = c.lesson_id
    join public.subjects s on s.id = coalesce(c.subject_id, l.subject_id)
   where v.user_id = auth.uid() and auth.uid() is not null
     and public._can_view_c(c.visibility, c.scope, c.school_id, c.class_id, c.id)
   group by c.id, r.title, c.kind, s.name, l.title
   order by max(v.day) desc, c.id
   limit greatest(1, least(coalesce(p_limit, 30), 100)) offset greatest(coalesce(p_offset, 0), 0);
$$;

create or replace function public.save_attempt(p_attempt jsonb, p_answers jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid; v_n int;
  v_lesson uuid; v_contrib uuid; v_subject uuid;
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

  insert into public.quiz_attempts
    (user_id, subject_id, lesson_id, source, contribution_id, revision_id, question_count, correct_count, score,
     time_limit_sec, duration_sec)
  values (
    v_uid, v_subject, v_lesson, p_attempt->>'source',
    v_contrib, nullif(p_attempt->>'revision_id', '')::uuid,
    v_n,
    (select count(*) from jsonb_array_elements(p_answers) a where (a->>'is_correct')::boolean),
    (p_attempt->>'score')::numeric,
    nullif(p_attempt->>'time_limit_sec', '')::int,
    nullif(p_attempt->>'duration_sec', '')::int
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

create or replace function public.class_stats(p_class uuid, p_subject uuid default null, p_anonymize boolean default false)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_members jsonb; v_wrong jsonb; v_total jsonb;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if not public.is_class_staff(p_class) then raise exception 'forbidden'; end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'student_id', case when p_anonymize then null else m.student_id end,
           'name', case when p_anonymize then 'HS ' || m.n else m.display_name end,
           'attempts', coalesce(x.cnt, 0), 'avg_score', x.avg_score, 'last_active', x.last_at) order by m.n), '[]'::jsonb)
    into v_members
    from (select cm.student_id, p.display_name, row_number() over (order by p.display_name) as n
            from public.class_members cm join public.profiles p on p.id = cm.student_id
           where cm.class_id = p_class) m
    left join lateral (
      select count(*) as cnt, round(avg(qa.score), 2) as avg_score, max(qa.submitted_at) as last_at
        from public.quiz_attempts qa left join public.lessons l on l.id = qa.lesson_id
       where qa.user_id = m.student_id and (p_subject is null or coalesce(qa.subject_id, l.subject_id) = p_subject)) x on true;

  select coalesce(jsonb_agg(top.w order by (top.w ->> 'wrong_rate')::numeric desc, (top.w ->> 'answers')::int desc), '[]'::jsonb)
    into v_wrong
    from (
      select jsonb_build_object(
               'question_key', g.question_key, 'answers', g.total, 'wrong_rate', round(g.wrong::numeric / g.total, 2),
               'preview', left((select string_agg(t #>> '{}', ' ') from jsonb_path_query(q.content, '$.**.text') t), 140)) as w
        from (
          select aa.question_key, count(*) as total, count(*) filter (where not aa.is_correct) as wrong
            from public.attempt_answers aa
            join public.quiz_attempts qa on qa.id = aa.attempt_id
            left join public.lessons l on l.id = qa.lesson_id
           where qa.user_id in (select student_id from public.class_members where class_id = p_class)
             and (p_subject is null or coalesce(qa.subject_id, l.subject_id) = p_subject)
           group by aa.question_key having count(*) >= 3
        ) g
        join lateral (select content from public.questions where question_key = g.question_key order by created_at desc limit 1) q on true
       order by g.wrong::numeric / g.total desc, g.total desc
       limit 10
    ) top;

  select jsonb_build_object(
           'members', (select count(*) from public.class_members where class_id = p_class),
           'attempts', count(*), 'avg_score', round(avg(qa.score), 2))
    into v_total
    from public.quiz_attempts qa left join public.lessons l on l.id = qa.lesson_id
   where qa.user_id in (select student_id from public.class_members where class_id = p_class)
     and (p_subject is null or coalesce(qa.subject_id, l.subject_id) = p_subject);

  return jsonb_build_object('summary', v_total, 'members', v_members, 'hardest_questions', v_wrong);
end $$;

create or replace function public.my_review_queue_v2(
  p_all boolean default false, p_school uuid default null, p_class uuid default null
) returns table (
  revision_id uuid, contribution_id uuid, kind public.content_kind, title text,
  author_id uuid, author_name text, has_errors boolean, is_edit boolean, submitted_at timestamptz,
  lesson_id uuid, lesson_title text, subject_id uuid, subject_name text, grade_id smallint,
  reviewer_id uuid, reviewer_name text, class_name text, scope text, school_id uuid, class_id uuid
) language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_full_school boolean := false; v_full_class boolean := false;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if p_all and not public.is_admin() then raise exception 'forbidden'; end if;
  if p_school is not null then
    v_full_school := public.is_admin() or public.is_school_manager(p_school);
    if not (v_full_school or exists (select 1 from public.school_subject_teachers t where t.school_id = p_school and t.teacher_id = v_uid)) then
      raise exception 'forbidden';
    end if;
  end if;
  if p_class is not null then
    v_full_class := public._is_class_manager(p_class);
    if not (v_full_class or exists (select 1 from public.class_subject_teachers t where t.class_id = p_class and t.teacher_id = v_uid)) then
      raise exception 'forbidden';
    end if;
  end if;
  return query
  select r.id, c.id, c.kind, r.title, c.author_id, pa.display_name, r.has_errors,
         (c.published_revision_id is not null), r.submitted_at,
         l.id, l.title, s.id, s.name, s.grade_id, r.reviewer_id, pr.display_name,
         coalesce(
           (select cl0.name from public.classes cl0 where cl0.id = c.class_id),
           (select cl.name from public.class_members cm join public.classes cl on cl.id = cm.class_id where cm.student_id = c.author_id limit 1)
         ),
         c.scope, c.school_id, c.class_id
    from public.revisions r
    join public.contributions c on c.id = r.contribution_id
    left join public.lessons l on l.id = c.lesson_id
    join public.subjects s on s.id = coalesce(c.subject_id, l.subject_id)
    left join public.profiles pa on pa.id = c.author_id
    left join public.profiles pr on pr.id = r.reviewer_id
   where r.status = 'pending' and c.state = 'active' and c.visibility <> 'private'
     and c.author_id is distinct from v_uid
     and (
       p_all
       or (p_school is not null and c.school_id = p_school
           and (v_full_school or exists (select 1 from public.school_subject_teachers sst where sst.school_id = p_school and sst.subject_id = s.id and sst.teacher_id = v_uid)))
       or (p_class is not null and c.class_id = p_class
           and (v_full_class or exists (select 1 from public.class_subject_teachers cst where cst.class_id = p_class and cst.subject_id = s.id and cst.teacher_id = v_uid)))
       or (not p_all and p_school is null and p_class is null and (
             r.reviewer_id = v_uid
             or (c.scope = 'class' and exists (select 1 from public.classes cl2 where cl2.id = c.class_id and cl2.homeroom_teacher_id = v_uid))
             or (c.scope = 'class' and exists (select 1 from public.class_subject_teachers cst2 where cst2.class_id = c.class_id and cst2.subject_id = s.id and cst2.teacher_id = v_uid))
             or (c.scope in ('school', 'class') and c.school_id is not null and exists (select 1 from public.school_subject_teachers sst2 where sst2.school_id = c.school_id and sst2.subject_id = s.id and sst2.teacher_id = v_uid))
       ))
     )
   order by r.submitted_at;
end $$;

create or replace function public.my_review_queue(p_all boolean default false, p_school uuid default null)
returns table (
  revision_id uuid, contribution_id uuid, kind public.content_kind, title text,
  author_id uuid, author_name text, has_errors boolean, is_edit boolean, submitted_at timestamptz,
  lesson_id uuid, lesson_title text, subject_id uuid, subject_name text, grade_id smallint,
  reviewer_id uuid, reviewer_name text, class_name text, scope text
) language sql stable security definer set search_path = public as $$
  select q.revision_id, q.contribution_id, q.kind, q.title,
         q.author_id, q.author_name, q.has_errors, q.is_edit, q.submitted_at,
         q.lesson_id, q.lesson_title, q.subject_id, q.subject_name, q.grade_id,
         q.reviewer_id, q.reviewer_name, q.class_name, q.scope
    from public.my_review_queue_v2(p_all, p_school, null) q;
$$;
