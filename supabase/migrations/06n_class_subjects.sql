-- =====================================================================
-- 06n: Quan ly mon hoc kha dung theo tung lop (class_subjects)
--      - Bang class_subjects + RLS + backfill giu nguyen cac lop/mon da ton tai
--      - RPC chon lop cho mon (set_subject_classes), chon mon cho lop (set_class_subjects),
--        bat/tat 1 mon trong lop (set_class_subject_enabled), thong ke du lieu mon cua lop
--        (get_class_subject_data_summary) va xoa sach du lieu mon trong lop (purge_class_subject_data)
--      - Cap nhat set_class_subject_teacher, create_class_post, create_contribution_v2
--        de chan gan GV / dang bai / giao bai vao mon da tat cua lop.
-- =====================================================================

-- 1. Bang anh xa mon hoc kha dung theo tung lop
create table if not exists public.class_subjects (
  class_id   uuid not null references public.classes(id) on delete cascade,
  subject_id uuid not null references public.subjects(id) on delete cascade,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (class_id, subject_id)
);

create index if not exists class_subjects_subject_idx
  on public.class_subjects (subject_id, class_id);

alter table public.class_subjects enable row level security;

drop policy if exists class_subjects_select on public.class_subjects;
create policy class_subjects_select on public.class_subjects
  for select to authenticated
  using (
    (select public.is_admin())
    or exists (
      select 1
        from public.classes c
       where c.id = class_subjects.class_id
         and (
           c.school_id = public.my_school()
           or public.is_school_manager(c.school_id)
           or c.homeroom_teacher_id = (select auth.uid())
           or exists (
             select 1 from public.class_members m
              where m.class_id = c.id and m.student_id = (select auth.uid())
           )
           or exists (
             select 1 from public.class_subject_teachers t
              where t.class_id = c.id and t.teacher_id = (select auth.uid())
           )
           or exists (
             select 1 from public.school_subject_teachers st
              where st.school_id = c.school_id and st.teacher_id = (select auth.uid())
           )
         )
    )
  );

revoke all on public.class_subjects from anon, authenticated;
grant select on public.class_subjects to authenticated;

-- 2. Backfill cho toan bo lop va mon da ton tai truoc migration nay
--    (Lop moi tao sau nay se theo dung lua chon mon khi tao lop; neu khong chon se de rong.)
insert into public.class_subjects (class_id, subject_id)
select c.id, s.id
  from public.classes c
  join public.subjects s
    on s.school_id = c.school_id
   and s.grade_id = c.grade_id
   and not s.is_hidden
on conflict do nothing;

-- 3. Ham noi bo kiem tra mon co dang bat cho lop khong
create or replace function public._is_class_subject_enabled(p_class uuid, p_subject uuid)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1
      from public.class_subjects cs
      join public.classes c on c.id = cs.class_id
      join public.subjects s on s.id = cs.subject_id
     where cs.class_id = p_class
       and cs.subject_id = p_subject
       and s.grade_id = c.grade_id
       and (s.school_id is null or s.school_id = c.school_id)
       and not s.is_hidden
  );
$$;

-- 4. RPC: Cap nhat danh sach lop dang hoat dong co mon p_subject (Quan ly truong / Admin)
create or replace function public.set_subject_classes(
  p_school uuid,
  p_subject uuid,
  p_class_ids uuid[] default array[]::uuid[]
) returns int
language plpgsql security definer set search_path = public as $$
declare
  v_grade smallint;
  v_valid_ids uuid[];
  v_count int;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if public.is_banned() then raise exception 'banned'; end if;
  if not (public.is_admin() or public.is_school_manager(p_school)) then raise exception 'forbidden'; end if;

  select s.grade_id into v_grade
    from public.subjects s
   where s.id = p_subject and s.school_id = p_school;
  if v_grade is null then raise exception 'not_found'; end if;

  select coalesce(array_agg(c.id), array[]::uuid[])
    into v_valid_ids
    from public.classes c
   where c.school_id = p_school
     and c.grade_id = v_grade
     and not c.is_archived
     and c.id = any (coalesce(p_class_ids, array[]::uuid[]));

  delete from public.class_subjects cs
   using public.classes c
   where cs.class_id = c.id
     and cs.subject_id = p_subject
     and c.school_id = p_school
     and c.grade_id = v_grade
     and not c.is_archived
     and not (cs.class_id = any (v_valid_ids));

  insert into public.class_subjects (class_id, subject_id, created_by)
  select cid, p_subject, auth.uid()
    from unnest(v_valid_ids) as cid
  on conflict do nothing;

  v_count := coalesce(array_length(v_valid_ids, 1), 0);
  return v_count;
end $$;

-- 5. RPC: Cap nhat danh sach mon kha dung cho 1 lop (dung khi tao lop / sua lop)
create or replace function public.set_class_subjects(
  p_class uuid,
  p_subject_ids uuid[] default array[]::uuid[]
) returns int
language plpgsql security definer set search_path = public as $$
declare
  v_school uuid;
  v_grade smallint;
  v_valid_ids uuid[];
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if public.is_banned() then raise exception 'banned'; end if;

  select c.school_id, c.grade_id into v_school, v_grade
    from public.classes c
   where c.id = p_class;
  if v_school is null then raise exception 'not_found'; end if;
  if not (public.is_admin() or public.is_school_manager(v_school)) then raise exception 'forbidden'; end if;

  select coalesce(array_agg(s.id), array[]::uuid[])
    into v_valid_ids
    from public.subjects s
   where s.school_id = v_school
     and s.grade_id = v_grade
     and not s.is_hidden
     and s.id = any (coalesce(p_subject_ids, array[]::uuid[]));

  delete from public.class_subjects cs
   where cs.class_id = p_class
     and not (cs.subject_id = any (v_valid_ids));

  insert into public.class_subjects (class_id, subject_id, created_by)
  select p_class, sid, auth.uid()
    from unnest(v_valid_ids) as sid
  on conflict do nothing;

  return coalesce(array_length(v_valid_ids, 1), 0);
end $$;

-- 6. RPC: Bat hoac tat 1 mon cho 1 lop (khong xoa du lieu cu trong DB)
create or replace function public.set_class_subject_enabled(
  p_class uuid,
  p_subject uuid,
  p_enabled boolean
) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_school uuid;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if public.is_banned() then raise exception 'banned'; end if;

  select c.school_id into v_school
    from public.classes c
    join public.subjects s
      on s.id = p_subject
     and s.grade_id = c.grade_id
     and s.school_id = c.school_id
   where c.id = p_class;
  if v_school is null then raise exception 'grade_mismatch'; end if;
  if not (public.is_admin() or public.is_school_manager(v_school)) then raise exception 'forbidden'; end if;

  if coalesce(p_enabled, false) then
    insert into public.class_subjects (class_id, subject_id, created_by)
    values (p_class, p_subject, auth.uid())
    on conflict do nothing;
  else
    delete from public.class_subjects
     where class_id = p_class and subject_id = p_subject;
  end if;
end $$;

-- 7. RPC: Tong hop trang thai bat/tat, GV phu trach va so luong du lieu cu cua tung mon trong 1 lop
create or replace function public.get_class_subject_data_summary(p_class uuid)
returns table (
  subject_id uuid,
  is_enabled boolean,
  teacher_id uuid,
  post_count bigint,
  contrib_count bigint
)
language plpgsql stable security definer set search_path = public as $$
declare
  v_school uuid;
  v_grade smallint;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  select c.school_id, c.grade_id into v_school, v_grade
    from public.classes c
   where c.id = p_class;
  if v_school is null then raise exception 'not_found'; end if;
  if not (public.is_admin() or public.is_school_manager(v_school) or public._is_class_manager(p_class)) then
    raise exception 'forbidden';
  end if;

  return query
  select s.id as subject_id,
         exists (
           select 1 from public.class_subjects cs
            where cs.class_id = p_class and cs.subject_id = s.id
         ) as is_enabled,
         (
           select t.teacher_id from public.class_subject_teachers t
            where t.class_id = p_class and t.subject_id = s.id
            limit 1
         ) as teacher_id,
         (
           select count(*) from public.class_posts cp
            where cp.class_id = p_class and cp.subject_id = s.id and cp.state <> 'deleted'
         ) as post_count,
         (
           select count(*) from public.contributions ct
            where ct.scope = 'class' and ct.class_id = p_class and ct.subject_id = s.id and ct.state <> 'deleted'
         ) as contrib_count
    from public.subjects s
   where s.school_id = v_school
     and s.grade_id = v_grade
     and (
       not s.is_hidden
       or exists (select 1 from public.class_subjects cs2 where cs2.class_id = p_class and cs2.subject_id = s.id)
       or exists (select 1 from public.class_posts cp2 where cp2.class_id = p_class and cp2.subject_id = s.id and cp2.state <> 'deleted')
       or exists (select 1 from public.contributions ct2 where ct2.scope = 'class' and ct2.class_id = p_class and ct2.subject_id = s.id and ct2.state <> 'deleted')
       or exists (select 1 from public.class_subject_teachers t2 where t2.class_id = p_class and t2.subject_id = s.id)
     )
   order by s.sort, s.name;
end $$;

-- 8. RPC: Xoa vinh vien toan bo du lieu cua 1 mon trong 1 lop (bai tap lop, bai dang lop, phan cong GV)
create or replace function public.purge_class_subject_data(
  p_class uuid,
  p_subject uuid
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_school uuid;
  v_del_posts int := 0;
  v_del_contribs int := 0;
  v_del_teachers int := 0;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if public.is_banned() then raise exception 'banned'; end if;

  select c.school_id into v_school
    from public.classes c
    join public.subjects s
      on s.id = p_subject
     and s.grade_id = c.grade_id
     and s.school_id = c.school_id
   where c.id = p_class;
  if v_school is null then raise exception 'not_found'; end if;
  if not (public.is_admin() or public.is_school_manager(v_school)) then raise exception 'forbidden'; end if;

  -- Dam bao mon dang tat khoi lop
  delete from public.class_subjects
   where class_id = p_class and subject_id = p_subject;

  -- Go phan cong GV bo mon cua lop cho mon nay
  delete from public.class_subject_teachers
   where class_id = p_class and subject_id = p_subject;
  get diagnostics v_del_teachers = row_count;

  -- Xoa toan bo bai tap / thong bao lop cua mon nay
  delete from public.class_posts
   where class_id = p_class and subject_id = p_subject;
  get diagnostics v_del_posts = row_count;

  -- Go lien ket published_revision_id va class_posts.contribution_id (neu con) truoc khi xoa contributions pham vi lop
  update public.class_posts
     set contribution_id = null
   where contribution_id in (
     select id from public.contributions
      where scope = 'class' and class_id = p_class and subject_id = p_subject
   );

  update public.contributions
     set published_revision_id = null
   where scope = 'class' and class_id = p_class and subject_id = p_subject;

  delete from public.contributions
   where scope = 'class' and class_id = p_class and subject_id = p_subject;
  get diagnostics v_del_contribs = row_count;

  return jsonb_build_object(
    'deleted_posts', v_del_posts,
    'deleted_contributions', v_del_contribs,
    'deleted_teachers', v_del_teachers
  );
end $$;

-- 9. Cap nhat rang buoc mon kha dung trong set_class_subject_teacher, create_class_post, create_contribution_v2
create or replace function public.set_class_subject_teacher(p_class uuid, p_subject uuid, p_teacher uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_school uuid;
begin
  select c.school_id into v_school from public.classes c
    join public.subjects s on s.grade_id = c.grade_id and (s.school_id is null or s.school_id = c.school_id)
   where c.id = p_class and s.id = p_subject;
  if not found then raise exception 'grade_mismatch'; end if;
  if not public._is_class_manager(p_class) then raise exception 'forbidden'; end if;
  if p_teacher is null then
    delete from public.class_subject_teachers where class_id = p_class and subject_id = p_subject;
  else
    if not public._is_class_subject_enabled(p_class, p_subject) then
      raise exception 'subject_not_in_class';
    end if;
    if not exists (select 1 from public.profiles where id = p_teacher and is_teacher and school_id = v_school) then
      raise exception 'not_a_teacher';
    end if;
    insert into public.class_subject_teachers (class_id, subject_id, teacher_id) values (p_class, p_subject, p_teacher)
    on conflict (class_id, subject_id) do update set teacher_id = excluded.teacher_id;
  end if;
end $$;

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

  v_code := case when p_visibility = 'unlisted' then public._gen_code() end;
  insert into public.contributions (subject_id, lesson_id, author_id, kind, scope, school_id, class_id, visibility, access_code)
    values (v_subject, p_lesson, v_uid, p_kind, p_scope, v_school, v_class, p_visibility, v_code)
    returning id into v_c;
  insert into public.revisions (contribution_id, rev_no, title)
    values (v_c, 1, p_title)
    returning id into v_r;
  return jsonb_build_object('contribution_id', v_c, 'revision_id', v_r, 'access_code', v_code);
end $$;

-- 10. Cap quyen thuc thi RPC
revoke all on function public._is_class_subject_enabled(uuid, uuid) from public, anon, authenticated;
revoke all on function public.set_subject_classes(uuid, uuid, uuid[]) from public, anon, authenticated;
revoke all on function public.set_class_subjects(uuid, uuid[]) from public, anon, authenticated;
revoke all on function public.set_class_subject_enabled(uuid, uuid, boolean) from public, anon, authenticated;
revoke all on function public.get_class_subject_data_summary(uuid) from public, anon, authenticated;
revoke all on function public.purge_class_subject_data(uuid, uuid) from public, anon, authenticated;

grant execute on function public.set_subject_classes(uuid, uuid, uuid[]) to authenticated;
grant execute on function public.set_class_subjects(uuid, uuid[]) to authenticated;
grant execute on function public.set_class_subject_enabled(uuid, uuid, boolean) to authenticated;
grant execute on function public.get_class_subject_data_summary(uuid) to authenticated;
grant execute on function public.purge_class_subject_data(uuid, uuid) to authenticated;
grant execute on function public.set_class_subject_teacher(uuid, uuid, uuid) to authenticated;
grant execute on function public.create_class_post(uuid, uuid, text, text, jsonb, timestamptz, uuid, text) to authenticated;
grant execute on function public.create_contribution_v2(uuid, uuid, public.content_kind, text, text, uuid, text) to authenticated;
