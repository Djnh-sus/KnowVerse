-- =====================================================================
-- 06o: Luồng tham gia/thoát Trường & Lớp an toàn (chạy SAU 06n_class_subjects.sql).
-- 1) Khóa join_class_by_code bắt buộc tài khoản đã thuộc đúng trường của lớp.
-- 2) Thêm cancel_school_join_request & cancel_class_join_request để hủy yêu cầu đang chờ duyệt.
-- 3) Thêm leave_class & leave_school yêu cầu xác nhận mật khẩu (has_recent_confirmation)
--    và chặn rời trường nếu tài khoản đang giữ vai trò quản lý hoặc giáo viên trong trường.
-- =====================================================================

-- 1. Cập nhật join_class_by_code: bắt buộc đã thuộc đúng trường (bỏ đường tắt tự gán school_id)
-- Lỗi: not_authenticated | profile_required | banned | invalid_code | class_archived | already_in_class | no_school | in_other_school
create or replace function public.join_class_by_code(p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_class public.classes%rowtype;
  v_cur uuid;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if not exists (select 1 from public.profiles where id = v_uid) then raise exception 'profile_required'; end if;
  if public.is_banned() then raise exception 'banned'; end if;

  select c.* into v_class
    from public.class_invites i
    join public.classes c on c.id = i.class_id
   where i.code = upper(btrim(coalesce(p_code, '')));
  if not found then raise exception 'invalid_code'; end if;
  if v_class.is_archived then raise exception 'class_archived'; end if;
  if exists (select 1 from public.class_members where student_id = v_uid) then raise exception 'already_in_class'; end if;

  v_cur := public.my_school();
  if v_cur is null then raise exception 'no_school'; end if;
  if v_cur <> v_class.school_id then raise exception 'in_other_school'; end if;

  insert into public.class_members (class_id, student_id, added_by)
  values (v_class.id, v_uid, v_uid);

  delete from public.class_join_requests
   where user_id = v_uid and status = 'pending';

  return jsonb_build_object(
    'class_id', v_class.id,
    'name', v_class.name,
    'school_id', v_class.school_id,
    'school_name', (select s.name from public.schools s where s.id = v_class.school_id)
  );
end $$;

-- 2. Hủy yêu cầu vào trường đang chờ duyệt của chính mình
-- Lỗi: not_authenticated | banned | no_pending_request
create or replace function public.cancel_school_join_request() returns void
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if public.is_banned() then raise exception 'banned'; end if;

  delete from public.school_join_requests
   where user_id = v_uid and status = 'pending';

  if not found then raise exception 'no_pending_request'; end if;
end $$;

-- 3. Hủy yêu cầu vào lớp đang chờ duyệt của chính mình
-- Lỗi: not_authenticated | banned | no_pending_request
create or replace function public.cancel_class_join_request() returns void
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if public.is_banned() then raise exception 'banned'; end if;

  delete from public.class_join_requests
   where user_id = v_uid and status = 'pending';

  if not found then raise exception 'no_pending_request'; end if;
end $$;

-- 4. Rời khỏi lớp học (yêu cầu xác nhận mật khẩu gần đây)
-- Lỗi: not_authenticated | banned | no_class | confirmation_required
create or replace function public.leave_class(p_class uuid default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_class_id uuid;
  v_class_name text;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if public.is_banned() then raise exception 'banned'; end if;

  select m.class_id, c.name into v_class_id, v_class_name
    from public.class_members m
    join public.classes c on c.id = m.class_id
   where m.student_id = v_uid
     and (p_class is null or m.class_id = p_class)
   limit 1;

  if not found then raise exception 'no_class'; end if;
  if not public.has_recent_confirmation() then raise exception 'confirmation_required'; end if;

  delete from public.class_members
   where class_id = v_class_id and student_id = v_uid;

  return jsonb_build_object('class_id', v_class_id, 'name', v_class_name);
end $$;

-- 5. Rời khỏi trường học (chặn nếu còn vai trò quản lý/giáo viên; yêu cầu xác nhận mật khẩu; tự rời lớp học sinh của trường)
-- Lỗi: not_authenticated | banned | no_school | self_has_school_roles | confirmation_required
create or replace function public.leave_school() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_school uuid;
  v_school_name text;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if public.is_banned() then raise exception 'banned'; end if;

  v_school := public.my_school();
  if v_school is null then raise exception 'no_school'; end if;

  if exists (select 1 from public.profiles where id = v_uid and is_teacher)
     or exists (select 1 from public.school_managers where school_id = v_school and user_id = v_uid)
     or exists (select 1 from public.school_subject_teachers where school_id = v_school and teacher_id = v_uid)
     or exists (
       select 1
         from public.subject_managers sm
         join public.subjects s on s.id = sm.subject_id
        where s.school_id = v_school and sm.user_id = v_uid
     )
     or exists (
       select 1
         from public.classes c
        where c.school_id = v_school and c.homeroom_teacher_id = v_uid and not c.is_archived
     )
     or exists (
       select 1
         from public.class_subject_teachers t
         join public.classes c on c.id = t.class_id
        where c.school_id = v_school and not c.is_archived and t.teacher_id = v_uid
     )
  then
    raise exception 'self_has_school_roles';
  end if;

  if not public.has_recent_confirmation() then raise exception 'confirmation_required'; end if;

  select name into v_school_name from public.schools where id = v_school;

  delete from public.class_members m
   using public.classes c
   where m.class_id = c.id
     and c.school_id = v_school
     and m.student_id = v_uid;

  delete from public.class_join_requests r
   using public.classes c
   where r.class_id = c.id
     and c.school_id = v_school
     and r.user_id = v_uid
     and r.status = 'pending';

  update public.profiles
     set school_id = null
   where id = v_uid;

  return jsonb_build_object('school_id', v_school, 'name', coalesce(v_school_name, ''));
end $$;

-- 6. Phân quyền RPC
revoke all on function
  public.join_class_by_code(text),
  public.cancel_school_join_request(),
  public.cancel_class_join_request(),
  public.leave_class(uuid),
  public.leave_school()
from public, anon, authenticated;

grant execute on function
  public.join_class_by_code(text),
  public.cancel_school_join_request(),
  public.cancel_class_join_request(),
  public.leave_class(uuid),
  public.leave_school()
to authenticated;
