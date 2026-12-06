-- =====================================================================
-- 06d: B4 phân quyền 5 cấp (phần còn lại) + báo lỗi theo phạm vi, B5 tìm người, B6 màu môn + chuẩn bị xóa tài khoản
-- Chạy SAU 06c. Chạy đúng 1 lần.
-- =====================================================================

-- ---------- B4: GVCN gán GV bộ môn cho lớp mình; GVCN giao bài tập / thông báo ----------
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
    if not exists (select 1 from public.profiles where id = p_teacher and is_teacher and school_id = v_school) then
      raise exception 'not_a_teacher';
    end if;
    insert into public.class_subject_teachers (class_id, subject_id, teacher_id) values (p_class, p_subject, p_teacher)
    on conflict (class_id, subject_id) do update set teacher_id = excluded.teacher_id;
  end if;
end $$;

-- Người đăng: admin, GV bộ môn của lớp (đúng môn), hoặc GVCN (mọi môn thuộc khối của lớp). Thông báo tới học sinh trong lớp.
create or replace function public.create_class_post(
  p_class uuid, p_subject uuid, p_kind text, p_title text, p_body jsonb,
  p_due timestamptz default null, p_contribution uuid default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_uid uuid := auth.uid(); v_ok boolean; v_cname text; v_sname text; m record;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if public.is_banned() then raise exception 'banned'; end if;
  v_ok := public.is_admin()
       or exists (select 1 from public.class_subject_teachers t
                   where t.class_id = p_class and t.subject_id = p_subject and t.teacher_id = v_uid)
       or exists (select 1 from public.classes c
                    join public.subjects s on s.grade_id = c.grade_id and (s.school_id is null or s.school_id = c.school_id)
                   where c.id = p_class and s.id = p_subject and c.homeroom_teacher_id = v_uid);
  if not v_ok then raise exception 'forbidden'; end if;
  insert into public.class_posts (class_id, subject_id, author_id, kind, title, body, due_at, contribution_id)
  values (p_class, p_subject, v_uid, p_kind, p_title, p_body, p_due, p_contribution)
  returning id into v_id;
  select name into v_cname from public.classes where id = p_class;
  select name into v_sname from public.subjects where id = p_subject;
  for m in select student_id from public.class_members where class_id = p_class and student_id <> v_uid loop
    perform public._notify(m.student_id, 'class_post',
      case when p_kind = 'assignment' then 'Bài tập mới' else 'Thông báo mới' end || ' - ' || v_sname,
      p_title, jsonb_build_object('type', 'class_post', 'class_id', p_class, 'post_id', v_id));
  end loop;
  return v_id;
end $$;

-- ---------- B4: xóa trường / lớp ----------
-- Lỗi: forbidden | not_found | school_has_classes | school_has_content
create function public.admin_delete_school(p_school uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  if not exists (select 1 from public.schools where id = p_school) then raise exception 'not_found'; end if;
  if exists (select 1 from public.classes where school_id = p_school) then raise exception 'school_has_classes'; end if;
  if exists (select 1 from public.contributions where school_id = p_school) then raise exception 'school_has_content'; end if;
  delete from public.schools where id = p_school;
end $$;

-- Admin hoặc GV quản lý trường. Lỗi: forbidden | not_found | class_has_content (gợi ý lưu trữ lớp bằng update_class)
create function public.delete_class(p_class uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_school uuid;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  select school_id into v_school from public.classes where id = p_class;
  if not found then raise exception 'not_found'; end if;
  if not (public.is_admin() or public.is_school_manager(v_school)) then raise exception 'forbidden'; end if;
  if exists (select 1 from public.class_posts where class_id = p_class)
     or exists (select 1 from public.contributions where class_id = p_class) then
    raise exception 'class_has_content';
  end if;
  delete from public.classes where id = p_class;
end $$;

-- ---------- B4: thống kê môn toàn trường (SQL thuần, không gọi AI) ----------
create function public._school_students(p_school uuid)
returns table (student_id uuid, display_name text, class_id uuid, class_name text, n bigint)
language sql stable security definer set search_path = public as $$
  select cm.student_id, p.display_name, c.id, c.name, row_number() over (order by c.name, p.display_name)
    from public.class_members cm
    join public.classes c on c.id = cm.class_id and c.school_id = p_school and not c.is_archived
    join public.profiles p on p.id = cm.student_id;
$$;

-- Admin, GV quản lý trường, GV bộ môn của trường (đúng môn). Cùng định dạng class_stats, thêm "classes" (bảng theo lớp).
create function public.school_subject_stats(p_school uuid, p_subject uuid, p_anonymize boolean default false)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_members jsonb; v_classes jsonb; v_wrong jsonb; v_total jsonb;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if not (public.is_admin() or public.is_school_manager(p_school)
          or exists (select 1 from public.school_subject_teachers t
                      where t.school_id = p_school and t.subject_id = p_subject and t.teacher_id = auth.uid())) then
    raise exception 'forbidden';
  end if;
  if not exists (select 1 from public.subjects where id = p_subject and (school_id is null or school_id = p_school)) then
    raise exception 'not_found';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'student_id', case when p_anonymize then null else s.student_id end,
           'name', case when p_anonymize then 'HS ' || s.n else s.display_name end,
           'class', s.class_name, 'attempts', coalesce(x.cnt, 0), 'avg_score', x.avg_score, 'last_active', x.last_at)
           order by s.n), '[]'::jsonb)
    into v_members
    from public._school_students(p_school) s
    left join lateral (
      select count(*) as cnt, round(avg(qa.score), 2) as avg_score, max(qa.submitted_at) as last_at
        from public.quiz_attempts qa join public.lessons l on l.id = qa.lesson_id
       where qa.user_id = s.student_id and l.subject_id = p_subject) x on true;

  select coalesce(jsonb_agg(jsonb_build_object(
           'class_id', c.id, 'name', c.name, 'grade_id', c.grade_id,
           'members', (select count(*) from public.class_members m where m.class_id = c.id),
           'attempts', y.cnt, 'avg_score', y.avg_score) order by c.grade_id, c.name), '[]'::jsonb)
    into v_classes
    from public.classes c
    left join lateral (
      select count(*) as cnt, round(avg(qa.score), 2) as avg_score
        from public.quiz_attempts qa join public.lessons l on l.id = qa.lesson_id
       where l.subject_id = p_subject
         and qa.user_id in (select m2.student_id from public.class_members m2 where m2.class_id = c.id)) y on true
   where c.school_id = p_school and not c.is_archived;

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
            join public.lessons l on l.id = qa.lesson_id
           where qa.user_id in (select ss.student_id from public._school_students(p_school) ss) and l.subject_id = p_subject
           group by aa.question_key having count(*) >= 3
        ) g
        join lateral (select content from public.questions where question_key = g.question_key order by created_at desc limit 1) q on true
       order by g.wrong::numeric / g.total desc, g.total desc
       limit 10
    ) top;

  select jsonb_build_object(
           'classes', (select count(*) from public.classes where school_id = p_school and not is_archived),
           'members', (select count(*) from public._school_students(p_school)),
           'attempts', count(*), 'avg_score', round(avg(qa.score), 2))
    into v_total
    from public.quiz_attempts qa join public.lessons l on l.id = qa.lesson_id
   where qa.user_id in (select ss.student_id from public._school_students(p_school) ss) and l.subject_id = p_subject;

  return jsonb_build_object('summary', v_total, 'classes', v_classes, 'members', v_members, 'hardest_questions', v_wrong);
end $$;

-- ---------- B4: báo lỗi và ẩn câu sai theo phạm vi 5 cấp ----------
-- Quyền theo _can_moderate (bài cộng đồng: chỉ admin). p_school / p_class chỉ để lọc thêm.
create function public.list_reports(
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
    left join public.subjects s on s.id = l.subject_id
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

-- Lỗi: not_found | forbidden | no_question (p_hide_question nhưng báo lỗi này không gắn với câu hỏi)
create function public.handle_report(
  p_report uuid, p_status public.report_status, p_note text default null, p_hide_question boolean default false
) returns void language plpgsql security definer set search_path = public as $$
declare v_r public.reports%rowtype; v_cid uuid; v_scope text; v_school uuid; v_class uuid; v_subject uuid;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  select * into v_r from public.reports where id = p_report for update;
  if not found then raise exception 'not_found'; end if;
  select c.id, c.scope, c.school_id, c.class_id, l.subject_id into v_cid, v_scope, v_school, v_class, v_subject
    from public.contributions c join public.lessons l on l.id = c.lesson_id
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

create function public.set_question_hidden(p_question uuid, p_hidden boolean) returns void
language plpgsql security definer set search_path = public as $$
declare v_scope text; v_school uuid; v_class uuid; v_subject uuid;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  select c.scope, c.school_id, c.class_id, l.subject_id into v_scope, v_school, v_class, v_subject
    from public.questions q
    join public.revisions rv on rv.id = q.revision_id
    join public.contributions c on c.id = rv.contribution_id
    join public.lessons l on l.id = c.lesson_id
   where q.id = p_question;
  if not found then raise exception 'not_found'; end if;
  if not public._can_moderate(v_scope, v_school, v_class, v_subject) then raise exception 'forbidden'; end if;
  update public.questions set hidden = p_hidden where id = p_question;
end $$;

-- ---------- B5: tìm người theo email hoặc tên tài khoản ----------
-- Admin, GV quản lý trường, GVCN, GV bộ môn (trường hoặc lớp). Admin thấy email đầy đủ và tìm được theo 1 phần email;
-- người khác thấy email đã che (a***@gmail.com), tìm theo tên hoặc email nhập ĐÚNG đầy đủ (tránh dò email).
-- p_school: chỉ để ưu tiên người trong trường đó hoặc chưa có trường lên đầu.
create function public.staff_search_users(p_query text, p_school uuid default null)
returns table (user_id uuid, display_name text, email text, avatar_path text, is_teacher boolean, school_id uuid)
language plpgsql stable security definer set search_path = public as $$
declare
  v_q text := btrim(coalesce(p_query, ''));
  v_admin boolean := public.is_admin();
  v_like text;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if not (v_admin
          or exists (select 1 from public.school_managers sm where sm.user_id = auth.uid())
          or exists (select 1 from public.classes where homeroom_teacher_id = auth.uid())
          or exists (select 1 from public.school_subject_teachers where teacher_id = auth.uid())
          or exists (select 1 from public.class_subject_teachers where teacher_id = auth.uid())) then
    raise exception 'forbidden';
  end if;
  if char_length(v_q) < 2 then raise exception 'query_too_short'; end if;
  v_like := '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  return query
  select p.id, p.display_name,
         case when v_admin then u.email::text else public._mask_email(u.email::text) end,
         p.avatar_path, p.is_teacher, p.school_id
    from public.profiles p join auth.users u on u.id = p.id
   where (p.display_name ilike v_like
          or (v_admin and u.email ilike v_like)
          or lower(u.email::text) = lower(v_q))
     and (v_admin or p.banned_at is null)
   order by (case when p_school is not null and p.school_id = p_school then 0 when p.school_id is null then 1 else 2 end),
            p.display_name
   limit 20;
end $$;

-- Thêm thành viên bằng user_id (chọn từ staff_search_users). Hàm nhận email cũ vẫn giữ nguyên.
create function public.school_add_member(p_school uuid, p_user uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_name text; v_banned timestamptz; v_cur uuid;
begin
  if not (public.is_admin() or public.is_school_manager(p_school)) then raise exception 'forbidden'; end if;
  select display_name, banned_at, school_id into v_name, v_banned, v_cur from public.profiles where id = p_user;
  if not found then raise exception 'user_not_found'; end if;
  if v_banned is not null then raise exception 'user_banned'; end if;
  if v_cur is not null and v_cur <> p_school then raise exception 'in_other_school'; end if;
  update public.profiles set school_id = p_school where id = p_user;
  return jsonb_build_object('user_id', p_user, 'display_name', v_name);
end $$;

create function public.teacher_add_member(p_class uuid, p_user uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_name text; v_banned timestamptz; v_school uuid; v_cur uuid; v_arch boolean;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  select school_id, is_archived into v_school, v_arch from public.classes where id = p_class;
  if not found then raise exception 'not_found'; end if;
  if not public._is_class_manager(p_class) then raise exception 'forbidden'; end if;
  if v_arch then raise exception 'class_archived'; end if;
  select display_name, banned_at, school_id into v_name, v_banned, v_cur from public.profiles where id = p_user;
  if not found then raise exception 'user_not_found'; end if;
  if v_banned is not null then raise exception 'user_banned'; end if;
  if v_cur is not null and v_cur <> v_school then raise exception 'in_other_school'; end if;
  if exists (select 1 from public.class_members where student_id = p_user) then raise exception 'already_in_class'; end if;
  if v_cur is null then update public.profiles set school_id = v_school where id = p_user; end if;
  insert into public.class_members (class_id, student_id, added_by) values (p_class, p_user, auth.uid());
  return jsonb_build_object('student_id', p_user, 'display_name', v_name);
end $$;

-- ---------- B6: màu + icon môn ----------
drop function public.admin_create_subject(text, text, smallint[]);
drop function public.school_create_subject(uuid, text, text, smallint[]);

create function public.admin_create_subject(
  p_name text, p_slug text, p_grades smallint[] default array[10, 11, 12]::smallint[],
  p_color_light text default null, p_color_dark text default null, p_icon_key text default null
) returns int language plpgsql security definer set search_path = public as $$
declare v_n int;
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  if p_name is null or btrim(p_name) = '' then raise exception 'name_required'; end if;
  if p_slug is null or p_slug !~ '^[a-z0-9-]+$' then raise exception 'bad_slug'; end if;
  if (p_color_light is not null and p_color_light !~ '^#[0-9a-fA-F]{6}$')
     or (p_color_dark is not null and p_color_dark !~ '^#[0-9a-fA-F]{6}$') then raise exception 'bad_color'; end if;
  if p_icon_key is not null and p_icon_key !~ '^[a-z0-9-]{1,32}$' then raise exception 'bad_icon'; end if;
  insert into public.subjects (grade_id, name, slug, sort, color_light, color_dark, icon_key)
  select g.id, btrim(p_name), p_slug, coalesce((select max(sort) from public.subjects), 0) + 1,
         p_color_light, p_color_dark, p_icon_key
    from public.grades g where g.id = any (p_grades)
  on conflict do nothing;
  get diagnostics v_n = row_count;
  return v_n;
end $$;

create function public.school_create_subject(
  p_school uuid, p_name text, p_slug text, p_grades smallint[] default array[10, 11, 12]::smallint[],
  p_color_light text default null, p_color_dark text default null, p_icon_key text default null
) returns int language plpgsql security definer set search_path = public as $$
declare v_n int;
begin
  if not (public.is_admin() or public.is_school_manager(p_school)) then raise exception 'forbidden'; end if;
  if p_name is null or btrim(p_name) = '' then raise exception 'name_required'; end if;
  if p_slug is null or p_slug !~ '^[a-z0-9-]+$' then raise exception 'bad_slug'; end if;
  if (p_color_light is not null and p_color_light !~ '^#[0-9a-fA-F]{6}$')
     or (p_color_dark is not null and p_color_dark !~ '^#[0-9a-fA-F]{6}$') then raise exception 'bad_color'; end if;
  if p_icon_key is not null and p_icon_key !~ '^[a-z0-9-]{1,32}$' then raise exception 'bad_icon'; end if;
  insert into public.subjects (grade_id, name, slug, sort, school_id, color_light, color_dark, icon_key)
  select g.id, btrim(p_name), p_slug, coalesce((select max(sort) from public.subjects), 0) + 1, p_school,
         p_color_light, p_color_dark, p_icon_key
    from public.grades g where g.id = any (p_grades)
  on conflict do nothing;
  get diagnostics v_n = row_count;
  return v_n;
end $$;

-- Đặt null để xóa màu / icon (frontend tự cấp từ bảng 14 cặp chuẩn). Quyền như sửa cấu trúc môn.
create function public.update_subject_style(p_subject uuid, p_color_light text, p_color_dark text, p_icon_key text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if not exists (select 1 from public.subjects where id = p_subject) then raise exception 'not_found'; end if;
  if not public._can_edit_subject(p_subject) then raise exception 'forbidden'; end if;
  if (p_color_light is not null and p_color_light !~ '^#[0-9a-fA-F]{6}$')
     or (p_color_dark is not null and p_color_dark !~ '^#[0-9a-fA-F]{6}$') then raise exception 'bad_color'; end if;
  if p_icon_key is not null and p_icon_key !~ '^[a-z0-9-]{1,32}$' then raise exception 'bad_icon'; end if;
  update public.subjects set color_light = p_color_light, color_dark = p_color_dark, icon_key = p_icon_key where id = p_subject;
end $$;

-- ---------- B6: chuẩn bị xóa tài khoản (Edge Function delete-account gọi bằng service_role) ----------
-- Chính sách "ẩn danh": GIỮ các bài đã được duyệt và công khai theo phạm vi (visibility = 'scope') nhưng bỏ tên tác giả;
-- XÓA bài riêng tư / không công khai / chưa được duyệt / đã xóa, và các bản nháp, chờ duyệt, bị từ chối của bài được giữ.
-- Các bài tập lớp đã đăng cũng giữ lại, author_id về null. Admin không xóa tài khoản bằng cách này.
create function public._delete_account_prepare(p_user uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_deleted int; v_kept int;
begin
  if exists (select 1 from public.profiles where id = p_user and role = 'admin') then raise exception 'admin_cannot_delete'; end if;
  delete from public.contributions
   where author_id = p_user and (visibility <> 'scope' or published_revision_id is null or state = 'deleted');
  get diagnostics v_deleted = row_count;
  delete from public.revisions r using public.contributions c
   where c.id = r.contribution_id and c.author_id = p_user and r.status in ('draft', 'pending', 'rejected');
  update public.contributions set author_id = null where author_id = p_user;
  get diagnostics v_kept = row_count;
  update public.class_posts set author_id = null where author_id = p_user;
  return jsonb_build_object('deleted_contributions', v_deleted, 'kept_anonymous', v_kept);
end $$;

-- ---------- Quyền ----------
revoke all on function
  public.admin_delete_school(uuid), public.delete_class(uuid), public._school_students(uuid),
  public.school_subject_stats(uuid, uuid, boolean),
  public.list_reports(public.report_status, uuid, uuid), public.handle_report(uuid, public.report_status, text, boolean),
  public.set_question_hidden(uuid, boolean), public.staff_search_users(text, uuid),
  public.school_add_member(uuid, uuid), public.teacher_add_member(uuid, uuid),
  public.admin_create_subject(text, text, smallint[], text, text, text),
  public.school_create_subject(uuid, text, text, smallint[], text, text, text),
  public.update_subject_style(uuid, text, text, text), public._delete_account_prepare(uuid)
from public, anon, authenticated;
grant execute on function
  public.admin_delete_school(uuid), public.delete_class(uuid), public.school_subject_stats(uuid, uuid, boolean),
  public.list_reports(public.report_status, uuid, uuid), public.handle_report(uuid, public.report_status, text, boolean),
  public.set_question_hidden(uuid, boolean), public.staff_search_users(text, uuid),
  public.school_add_member(uuid, uuid), public.teacher_add_member(uuid, uuid),
  public.admin_create_subject(text, text, smallint[], text, text, text),
  public.school_create_subject(uuid, text, text, smallint[], text, text, text),
  public.update_subject_style(uuid, text, text, text)
to authenticated;
grant execute on function public._delete_account_prepare(uuid) to service_role;
