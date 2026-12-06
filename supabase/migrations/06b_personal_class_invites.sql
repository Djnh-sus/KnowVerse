-- =====================================================================
-- 06b: RPC cho B1 (Cá nhân) và B2 (mã mời lớp, yêu cầu vào lớp, thông báo vào trường/lớp)
-- Chạy SAU 06a. Chạy đúng 1 lần.
-- =====================================================================

-- ---------- B1: Yêu thích ----------
-- true = vừa thêm, false = vừa bỏ. Chỉ thêm được bài đã công bố mà mình được phép xem.
create function public.toggle_favorite(p_contribution uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  delete from public.favorites where user_id = v_uid and contribution_id = p_contribution;
  if found then return false; end if;
  perform 1 from public.contributions c
   where c.id = p_contribution and c.state = 'active' and c.published_revision_id is not null
     and (c.author_id = v_uid or public._can_view_c(c.visibility, c.scope, c.school_id, c.class_id, c.id));
  if not found then raise exception 'not_found'; end if;
  insert into public.favorites (user_id, contribution_id) values (v_uid, p_contribution);
  return true;
end $$;

create function public.my_favorites(p_limit int default 30, p_offset int default 0)
returns table (contribution_id uuid, revision_id uuid, title text, kind public.content_kind, lesson_id uuid, lesson_title text,
               subject_id uuid, subject_name text, grade_id smallint, author_name text, rating_avg numeric, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select c.id, r.id, r.title, c.kind, l.id, l.title, s.id, s.name, s.grade_id, p.display_name,
         (select round(avg(x.stars), 2) from public.contribution_ratings x where x.contribution_id = c.id),
         f.created_at
    from public.favorites f
    join public.contributions c on c.id = f.contribution_id
    join public.revisions r on r.id = c.published_revision_id
    join public.lessons l on l.id = c.lesson_id
    join public.subjects s on s.id = l.subject_id
    left join public.profiles p on p.id = c.author_id
   where f.user_id = auth.uid() and auth.uid() is not null and c.state = 'active'
     and (c.author_id = auth.uid() or public._can_view_c(c.visibility, c.scope, c.school_id, c.class_id, c.id))
   order by f.created_at desc
   limit greatest(1, least(coalesce(p_limit, 30), 100)) offset greatest(coalesce(p_offset, 0), 0);
$$;

-- ---------- B1: Thông báo ----------
-- Đọc danh sách thông báo: select thẳng bảng notifications (RLS chỉ cho dòng của mình), có thể subscribe Realtime.
-- p_ids null = đánh dấu đã đọc hết. Trả số dòng đã cập nhật.
create function public.mark_notifications_read(p_ids uuid[] default null) returns int
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); n int;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  update public.notifications set is_read = true
   where user_id = v_uid and not is_read and (p_ids is null or id = any (p_ids));
  get diagnostics n = row_count;
  return n;
end $$;

-- ---------- B1: Cài đặt thông báo ----------
-- { "web": {review_result, class_posts, join_requests}, "email": {...} }, mặc định bật hết
create function public.my_notification_prefs() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  return jsonb_build_object(
    'web', jsonb_build_object('review_result', public._pref_on(v_uid, 'web', 'review_result'),
                              'class_posts', public._pref_on(v_uid, 'web', 'class_posts'),
                              'join_requests', public._pref_on(v_uid, 'web', 'join_requests')),
    'email', jsonb_build_object('review_result', public._pref_on(v_uid, 'email', 'review_result'),
                                'class_posts', public._pref_on(v_uid, 'email', 'class_posts'),
                                'join_requests', public._pref_on(v_uid, 'email', 'join_requests')));
end $$;

-- Gửi phần muốn đổi, ví dụ {"web": {"class_posts": false}}. Trả bản cài đặt đầy đủ sau khi gộp.
create function public.update_notification_prefs(p_prefs jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_cur jsonb; ch text; v jsonb; k text; vv jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if not exists (select 1 from public.profiles where id = v_uid) then raise exception 'profile_required'; end if;
  if p_prefs is null or jsonb_typeof(p_prefs) <> 'object' then raise exception 'bad_prefs'; end if;
  for ch, v in select * from jsonb_each(p_prefs) loop
    if ch not in ('web', 'email') or jsonb_typeof(v) <> 'object' then raise exception 'bad_prefs'; end if;
    for k, vv in select * from jsonb_each(v) loop
      if k not in ('review_result', 'class_posts', 'join_requests') or jsonb_typeof(vv) <> 'boolean' then
        raise exception 'bad_prefs';
      end if;
    end loop;
  end loop;
  select notification_prefs into v_cur from public.user_preferences where user_id = v_uid;
  v_cur := coalesce(v_cur, '{}'::jsonb);
  for ch, v in select * from jsonb_each(p_prefs) loop
    v_cur := jsonb_set(v_cur, array[ch], coalesce(v_cur -> ch, '{}'::jsonb) || v, true);
  end loop;
  insert into public.user_preferences (user_id, notification_prefs) values (v_uid, v_cur)
  on conflict (user_id) do update set notification_prefs = excluded.notification_prefs, updated_at = now();
  return public.my_notification_prefs();
end $$;

-- ---------- B1: Lịch sử xem bài ----------
-- contribution_views vẫn không mở select trực tiếp. Chỉ gồm bài hiện còn xem được.
create function public.my_view_history(p_limit int default 30, p_offset int default 0)
returns table (contribution_id uuid, title text, kind public.content_kind, subject_name text, lesson_title text, last_day date)
language sql stable security definer set search_path = public as $$
  select c.id, r.title, c.kind, s.name, l.title, max(v.day)
    from public.contribution_views v
    join public.contributions c on c.id = v.contribution_id and c.state = 'active' and c.published_revision_id is not null
    join public.revisions r on r.id = c.published_revision_id
    join public.lessons l on l.id = c.lesson_id
    join public.subjects s on s.id = l.subject_id
   where v.user_id = auth.uid() and auth.uid() is not null
     and public._can_view_c(c.visibility, c.scope, c.school_id, c.class_id, c.id)
   group by c.id, r.title, c.kind, s.name, l.title
   order by max(v.day) desc, c.id
   limit greatest(1, least(coalesce(p_limit, 30), 100)) offset greatest(coalesce(p_offset, 0), 0);
$$;

-- ---------- B2: mã mời lớp ----------
-- Admin, GV quản lý trường, GVCN. Bật lại = đổi mã mới. Trả mã (null nếu tắt).
create function public.class_set_invite(p_class uuid, p_enabled boolean) returns text
language plpgsql security definer set search_path = public as $$
declare v_code text; v_arch boolean;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  select is_archived into v_arch from public.classes where id = p_class;
  if not found then raise exception 'not_found'; end if;
  if not public._is_class_manager(p_class) then raise exception 'forbidden'; end if;
  if not p_enabled then
    delete from public.class_invites where class_id = p_class;
    return null;
  end if;
  if v_arch then raise exception 'class_archived'; end if;
  v_code := public._gen_code();
  insert into public.class_invites (class_id, code) values (p_class, v_code)
  on conflict (class_id) do update set code = excluded.code, created_at = now();
  return v_code;
end $$;

-- Lỗi: invalid_code | class_archived | already_in_class | in_other_school | banned | profile_required
-- Chưa thuộc trường nào thì tự được đưa vào trường của lớp.
create function public.join_class_by_code(p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_class public.classes%rowtype; v_cur uuid;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if not exists (select 1 from public.profiles where id = v_uid) then raise exception 'profile_required'; end if;
  if public.is_banned() then raise exception 'banned'; end if;
  select c.* into v_class
    from public.class_invites i join public.classes c on c.id = i.class_id
   where i.code = upper(btrim(coalesce(p_code, '')));
  if not found then raise exception 'invalid_code'; end if;
  if v_class.is_archived then raise exception 'class_archived'; end if;
  if exists (select 1 from public.class_members where student_id = v_uid) then raise exception 'already_in_class'; end if;
  v_cur := public.my_school();
  if v_cur is not null and v_cur <> v_class.school_id then raise exception 'in_other_school'; end if;
  if v_cur is null then
    update public.profiles set school_id = v_class.school_id where id = v_uid;
    update public.school_join_requests set status = 'rejected', handled_at = now() where user_id = v_uid and status = 'pending';
  end if;
  insert into public.class_members (class_id, student_id, added_by) values (v_class.id, v_uid, v_uid);
  update public.class_join_requests set status = 'rejected', handled_at = now() where user_id = v_uid and status = 'pending';
  return jsonb_build_object('class_id', v_class.id, 'name', v_class.name, 'school_id', v_class.school_id,
                            'school_name', (select s.name from public.schools s where s.id = v_class.school_id));
end $$;

-- ---------- B2: yêu cầu vào lớp ----------
-- Danh sách lớp của trường để thành viên chọn khi gửi yêu cầu (classes bình thường chỉ HS trong lớp / nhân sự thấy).
create function public.list_school_classes(p_school uuid)
returns table (class_id uuid, name text, grade_id smallint, homeroom_name text, member_count bigint)
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if not (public.is_admin() or public.is_school_manager(p_school) or p_school = public.my_school()) then
    raise exception 'forbidden';
  end if;
  return query
  select c.id, c.name, c.grade_id, h.display_name, (select count(*) from public.class_members m where m.class_id = c.id)
    from public.classes c left join public.profiles h on h.id = c.homeroom_teacher_id
   where c.school_id = p_school and not c.is_archived
   order by c.grade_id, c.name;
end $$;

-- Lỗi: not_found | class_archived | already_in_class | no_school | in_other_school | request_pending | banned | profile_required
create function public.request_join_class(p_class uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_class public.classes%rowtype; v_id uuid; v_name text; v_cur uuid; m record;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  select display_name into v_name from public.profiles where id = v_uid;
  if v_name is null then raise exception 'profile_required'; end if;
  if public.is_banned() then raise exception 'banned'; end if;
  select * into v_class from public.classes where id = p_class;
  if not found then raise exception 'not_found'; end if;
  if v_class.is_archived then raise exception 'class_archived'; end if;
  if exists (select 1 from public.class_members where student_id = v_uid) then raise exception 'already_in_class'; end if;
  v_cur := public.my_school();
  if v_cur is null then raise exception 'no_school'; end if;
  if v_cur <> v_class.school_id then raise exception 'in_other_school'; end if;
  begin
    insert into public.class_join_requests (class_id, user_id) values (p_class, v_uid) returning id into v_id;
  exception when unique_violation then raise exception 'request_pending';
  end;
  for m in select distinct t.uid from (
             select v_class.homeroom_teacher_id as uid
             union select sm.user_id from public.school_managers sm where sm.school_id = v_class.school_id) t
            where t.uid is not null and t.uid <> v_uid loop
    perform public._notify(m.uid, 'join_request', 'Yêu cầu vào lớp mới', v_name || ' xin vào lớp ' || v_class.name,
      jsonb_build_object('type', 'class_requests', 'class_id', p_class, 'request_id', v_id));
  end loop;
  return v_id;
end $$;

-- Admin, GV quản lý trường, GVCN. Lỗi: not_found | forbidden | invalid_state | class_archived | already_in_class | in_other_school
create function public.class_handle_join_request(p_request uuid, p_approve boolean) returns void
language plpgsql security definer set search_path = public as $$
declare v_r public.class_join_requests%rowtype; v_class public.classes%rowtype; v_cur uuid;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  select * into v_r from public.class_join_requests where id = p_request for update;
  if not found then raise exception 'not_found'; end if;
  if not public._is_class_manager(v_r.class_id) then raise exception 'forbidden'; end if;
  if v_r.status <> 'pending' then raise exception 'invalid_state'; end if;
  select * into v_class from public.classes where id = v_r.class_id;
  if p_approve then
    if v_class.is_archived then raise exception 'class_archived'; end if;
    if exists (select 1 from public.class_members where student_id = v_r.user_id) then raise exception 'already_in_class'; end if;
    select school_id into v_cur from public.profiles where id = v_r.user_id;
    if v_cur is not null and v_cur <> v_class.school_id then raise exception 'in_other_school'; end if;
    if v_cur is null then update public.profiles set school_id = v_class.school_id where id = v_r.user_id; end if;
    insert into public.class_members (class_id, student_id, added_by) values (v_r.class_id, v_r.user_id, auth.uid());
  end if;
  update public.class_join_requests
     set status = case when p_approve then 'approved' else 'rejected' end, handled_by = auth.uid(), handled_at = now()
   where id = p_request;
  perform public._notify(v_r.user_id, 'join_result',
    case when p_approve then 'Bạn đã được nhận vào lớp ' || v_class.name else 'Yêu cầu vào lớp ' || v_class.name || ' bị từ chối' end,
    null, jsonb_build_object('type', 'class', 'class_id', v_r.class_id, 'approved', p_approve));
end $$;

-- Hàng chờ của 1 lớp (kèm tên để hiển thị). Admin, GV quản lý trường, GVCN.
create function public.class_pending_requests(p_class uuid)
returns table (request_id uuid, user_id uuid, display_name text, avatar_path text, created_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if not public._is_class_manager(p_class) then raise exception 'forbidden'; end if;
  return query
  select r.id, r.user_id, p.display_name, p.avatar_path, r.created_at
    from public.class_join_requests r join public.profiles p on p.id = r.user_id
   where r.class_id = p_class and r.status = 'pending' order by r.created_at;
end $$;

-- ---------- Thông báo vào trường (viết lại 05b: thêm _notify; mã mời trường dùng mã mới mạnh hơn) ----------
create or replace function public.school_set_invite(p_school uuid, p_enabled boolean) returns text
language plpgsql security definer set search_path = public as $$
declare v_code text;
begin
  if not (public.is_admin() or public.is_school_manager(p_school)) then raise exception 'forbidden'; end if;
  if not p_enabled then
    delete from public.school_invites where school_id = p_school;
    return null;
  end if;
  v_code := public._gen_code();
  insert into public.school_invites (school_id, code) values (p_school, v_code)
  on conflict (school_id) do update set code = excluded.code, created_at = now();
  return v_code;
end $$;

create or replace function public.request_join_school(p_school uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_id uuid; v_name text; v_sname text; m record;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  select display_name into v_name from public.profiles where id = v_uid;
  if v_name is null then raise exception 'profile_required'; end if;
  if public.is_banned() then raise exception 'banned'; end if;
  if public.my_school() is not null then raise exception 'already_in_school'; end if;
  select name into v_sname from public.schools where id = p_school;
  if v_sname is null then raise exception 'not_found'; end if;
  begin
    insert into public.school_join_requests (school_id, user_id) values (p_school, v_uid) returning id into v_id;
  exception when unique_violation then raise exception 'request_pending';
  end;
  for m in select user_id from public.school_managers where school_id = p_school loop
    perform public._notify(m.user_id, 'join_request', 'Yêu cầu vào trường mới', v_name || ' xin vào ' || v_sname,
      jsonb_build_object('type', 'school_requests', 'school_id', p_school, 'request_id', v_id));
  end loop;
  return v_id;
end $$;

create or replace function public.school_handle_join_request(p_request uuid, p_approve boolean) returns void
language plpgsql security definer set search_path = public as $$
declare v_r public.school_join_requests%rowtype; v_sname text;
begin
  select * into v_r from public.school_join_requests where id = p_request for update;
  if not found then raise exception 'not_found'; end if;
  if not (public.is_admin() or public.is_school_manager(v_r.school_id)) then raise exception 'forbidden'; end if;
  if v_r.status <> 'pending' then raise exception 'invalid_state'; end if;
  if p_approve then
    if exists (select 1 from public.profiles where id = v_r.user_id and school_id is not null) then
      raise exception 'already_in_school';
    end if;
    update public.profiles set school_id = v_r.school_id where id = v_r.user_id;
  end if;
  update public.school_join_requests
     set status = case when p_approve then 'approved' else 'rejected' end, handled_by = auth.uid(), handled_at = now()
   where id = p_request;
  select name into v_sname from public.schools where id = v_r.school_id;
  perform public._notify(v_r.user_id, 'join_result',
    case when p_approve then 'Bạn đã được nhận vào ' || v_sname else 'Yêu cầu vào ' || v_sname || ' bị từ chối' end,
    null, jsonb_build_object('type', 'school', 'school_id', v_r.school_id, 'approved', p_approve));
end $$;

-- ---------- Quyền ----------
revoke all on function
  public.toggle_favorite(uuid), public.my_favorites(int, int), public.mark_notifications_read(uuid[]),
  public.my_notification_prefs(), public.update_notification_prefs(jsonb), public.my_view_history(int, int),
  public.class_set_invite(uuid, boolean), public.join_class_by_code(text), public.list_school_classes(uuid),
  public.request_join_class(uuid), public.class_handle_join_request(uuid, boolean), public.class_pending_requests(uuid)
from public, anon, authenticated;
grant execute on function
  public.toggle_favorite(uuid), public.my_favorites(int, int), public.mark_notifications_read(uuid[]),
  public.my_notification_prefs(), public.update_notification_prefs(jsonb), public.my_view_history(int, int),
  public.class_set_invite(uuid, boolean), public.join_class_by_code(text), public.list_school_classes(uuid),
  public.request_join_class(uuid), public.class_handle_join_request(uuid, boolean), public.class_pending_requests(uuid)
to authenticated;
