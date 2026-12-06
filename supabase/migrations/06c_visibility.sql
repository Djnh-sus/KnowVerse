-- =====================================================================
-- 06c: B3 quyền xem bài (scope / unlisted / private) + viết lại các hàm đăng/duyệt/xem bài cho khớp
-- Chạy SAU 06b. Chạy đúng 1 lần.
-- =====================================================================

-- ---------- RLS contributions ----------
-- scope: như cũ | unlisted: tác giả, admin, người được thêm / người nhập mã | private: chỉ tác giả (và admin)
-- Người duyệt và GV quản lý trường KHÔNG thấy bài private.
drop policy contributions_select on public.contributions;
create policy contributions_select on public.contributions for select to authenticated using (
  (select public.is_admin())
  or (author_id = (select auth.uid()) and state <> 'deleted')
  or (state = 'active' and published_revision_id is not null
      and public._can_view_c(visibility, scope, school_id, class_id, id))
  or (visibility <> 'private' and (public._is_pending_reviewer(id) or public.is_school_manager(school_id))));

-- ---------- Tạo bài (thêm p_visibility; trả thêm access_code) ----------
drop function public.create_contribution(uuid, public.content_kind, text, text, uuid);

create function public.create_contribution(
  p_lesson uuid, p_kind public.content_kind, p_title text, p_scope text default 'public', p_class uuid default null,
  p_visibility text default 'scope'
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid(); v_c uuid; v_r uuid;
  v_subject uuid; v_sgrade smallint; v_sschool uuid;
  v_school uuid; v_class uuid; v_total int; v_lim int; v_code text;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if not exists (select 1 from public.profiles where id = v_uid) then raise exception 'profile_required'; end if;
  if public.is_banned() then raise exception 'banned'; end if;
  if p_visibility is null or p_visibility not in ('scope', 'unlisted', 'private') then raise exception 'bad_visibility'; end if;
  select s.id, s.grade_id, s.school_id into v_subject, v_sgrade, v_sschool
    from public.lessons l
    join public.subjects s on s.id = l.subject_id
    join public.grades g on g.id = s.grade_id
   where l.id = p_lesson and g.is_open and not s.is_hidden;
  if v_subject is null then raise exception 'lesson_not_available'; end if;
  if v_sschool is not null and v_sschool is distinct from public.my_school() and not public.is_admin() then
    raise exception 'lesson_not_available';
  end if;

  if p_scope = 'public' then
    if v_sschool is not null then raise exception 'scope_not_allowed'; end if;
  elsif p_scope = 'school' then
    v_school := coalesce(v_sschool, public.my_school());
    if v_school is null then raise exception 'no_school'; end if;
    if v_school is distinct from public.my_school() and not public.is_admin() then raise exception 'forbidden'; end if;
  elsif p_scope = 'class' then
    v_class := coalesce(p_class, public.my_class());
    if v_class is null then raise exception 'no_class'; end if;
    if not (public.is_class_member(v_class) or public.is_class_staff(v_class)) then raise exception 'forbidden'; end if;
    select c.school_id into v_school from public.classes c where c.id = v_class and c.grade_id = v_sgrade and not c.is_archived;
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
  insert into public.contributions (lesson_id, author_id, kind, scope, school_id, class_id, visibility, access_code)
    values (p_lesson, v_uid, p_kind, p_scope, v_school, v_class, p_visibility, v_code)
    returning id into v_c;
  insert into public.revisions (contribution_id, rev_no, title) values (v_c, 1, p_title)
    returning id into v_r;
  return jsonb_build_object('contribution_id', v_c, 'revision_id', v_r, 'access_code', v_code);
end $$;

-- ---------- Đổi quyền xem ----------
-- Tác giả hoặc admin. Trả access_code (khi unlisted) hoặc null.
-- private -> công khai hơn: bản đã tự duyệt riêng tư chưa qua kiểm duyệt nên bị gỡ khỏi trạng thái công bố và
-- chuyển thành bản nháp mới để nộp duyệt lại (người được tin cậy ở phạm vi đó thì giữ nguyên).
-- Rời unlisted: xóa mã và danh sách người xem.
create function public.set_contribution_visibility(p_contribution uuid, p_visibility text) returns text
language plpgsql security definer set search_path = public as $$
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
    select l.subject_id into v_subject from public.lessons l where l.id = v_c.lesson_id;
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

-- Đổi mã mới cho bài unlisted (mã cũ hết hiệu lực; người đã vào xem vẫn giữ quyền).
create function public.contribution_regenerate_code(p_contribution uuid) returns text
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_c public.contributions%rowtype; v_code text;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  select * into v_c from public.contributions where id = p_contribution for update;
  if not found then raise exception 'not_found'; end if;
  if v_c.author_id is distinct from v_uid and not public.is_admin() then raise exception 'forbidden'; end if;
  if v_c.visibility <> 'unlisted' then raise exception 'not_unlisted'; end if;
  v_code := public._gen_code();
  update public.contributions set access_code = v_code where id = p_contribution;
  return v_code;
end $$;

-- Mở bài bằng mã / link ?code=. Người nhập mã được ghi vào danh sách người xem để đọc câu hỏi, chấm sao, làm bài như thường.
-- Lỗi: invalid_code | banned
create function public.get_contribution_by_code(p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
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
    join public.lessons l on l.id = v_c.lesson_id
    join public.subjects s on s.id = l.subject_id
    left join public.profiles p on p.id = v_c.author_id
   where r.id = v_c.published_revision_id;
  return v_out;
end $$;

-- Thêm / gỡ / liệt kê người xem (chỉ bài unlisted; tác giả hoặc admin)
create function public._contribution_add_viewer(p_contribution uuid, p_target uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_c public.contributions%rowtype; v_name text; v_banned timestamptz; v_n int;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  select * into v_c from public.contributions where id = p_contribution;
  if not found then raise exception 'not_found'; end if;
  if v_c.author_id is distinct from v_uid and not public.is_admin() then raise exception 'forbidden'; end if;
  if v_c.visibility <> 'unlisted' then raise exception 'not_unlisted'; end if;
  select display_name, banned_at into v_name, v_banned from public.profiles where id = p_target;
  if not found then raise exception 'user_not_found'; end if;
  if v_banned is not null then raise exception 'user_banned'; end if;
  if p_target = v_c.author_id then raise exception 'already_viewer'; end if;
  select count(*) into v_n from public.contribution_viewers where contribution_id = p_contribution;
  if v_n >= 1000 then raise exception 'too_many_viewers'; end if;
  insert into public.contribution_viewers (contribution_id, user_id, added_by) values (p_contribution, p_target, v_uid)
  on conflict do nothing;
  return jsonb_build_object('user_id', p_target, 'display_name', v_name);
end $$;

create function public.contribution_add_viewer(p_contribution uuid, p_email text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_target uuid;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  select u.id into v_target from auth.users u where lower(u.email) = lower(btrim(coalesce(p_email, '')));
  if v_target is null then raise exception 'user_not_found'; end if;
  return public._contribution_add_viewer(p_contribution, v_target);
end $$;

create function public.contribution_add_viewer(p_contribution uuid, p_user uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  return public._contribution_add_viewer(p_contribution, p_user);
end $$;

create function public.contribution_remove_viewer(p_contribution uuid, p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_author uuid;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  select author_id into v_author from public.contributions where id = p_contribution;
  if not found then raise exception 'not_found'; end if;
  if v_author is distinct from v_uid and not public.is_admin() then raise exception 'forbidden'; end if;
  delete from public.contribution_viewers where contribution_id = p_contribution and user_id = p_user;
  if not found then raise exception 'not_found'; end if;
end $$;

create function public.contribution_list_viewers(p_contribution uuid)
returns table (user_id uuid, display_name text, avatar_path text, added_at timestamptz, via_code boolean)
language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_author uuid;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  select author_id into v_author from public.contributions where id = p_contribution;
  if not found then raise exception 'not_found'; end if;
  if v_author is distinct from v_uid and not public.is_admin() then raise exception 'forbidden'; end if;
  return query
  select v.user_id, p.display_name, p.avatar_path, v.created_at, (v.added_by = v.user_id)
    from public.contribution_viewers v join public.profiles p on p.id = v.user_id
   where v.contribution_id = p_contribution order by v.created_at desc;
end $$;

-- ---------- Viết lại các hàm 05b cho khớp visibility và tác giả ẩn danh ----------
create or replace function public._apply_review(p_revision uuid, p_approve boolean, p_note text, p_by uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_rev public.revisions%rowtype;
  v_c public.contributions%rowtype;
begin
  select * into v_rev from public.revisions where id = p_revision for update;
  if not found then raise exception 'not_found'; end if;
  if v_rev.status <> 'pending' then raise exception 'invalid_state'; end if;
  select * into v_c from public.contributions where id = v_rev.contribution_id for update;
  if v_c.state <> 'active' then raise exception 'contribution_inactive'; end if;

  if p_approve then
    if v_c.published_revision_id is not null then
      update public.revisions set status = 'superseded', updated_at = now() where id = v_c.published_revision_id;
    end if;
    update public.revisions
       set status = 'approved', reviewed_by = p_by, reviewed_at = now(), review_note = p_note, updated_at = now()
     where id = p_revision;
    update public.contributions set published_revision_id = p_revision where id = v_c.id;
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

-- Bài private: nộp là tự duyệt ngay, không cần nhập lại mật khẩu, không tính hạn mức chờ duyệt / theo ngày.
create or replace function public.submit_revision(p_revision uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_rev public.revisions%rowtype;
  v_c public.contributions%rowtype;
  v_subject uuid;
  v_name text;
  v_reviewer uuid;
  v_trusted boolean;
  v_pending int;
  v_daily int;
  v_lim int;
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
  select l.subject_id into v_subject from public.lessons l where l.id = v_c.lesson_id;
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

-- Duyệt: admin, người được giao, GV quản lý trường, hoặc GVCN (bài phạm vi lớp của lớp mình). Chặn tự duyệt.
create or replace function public.review_revision(p_revision uuid, p_approve boolean, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_rev public.revisions%rowtype;
  v_c public.contributions%rowtype;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if public.is_banned() then raise exception 'banned'; end if;
  select * into v_rev from public.revisions where id = p_revision;
  if not found then raise exception 'not_found'; end if;
  select * into v_c from public.contributions where id = v_rev.contribution_id;
  if v_c.visibility = 'private' then raise exception 'not_found'; end if;
  if not (public.is_admin() or v_rev.reviewer_id = v_uid or public.is_school_manager(v_c.school_id)
          or (v_c.scope = 'class' and public._is_class_manager(v_c.class_id))) then
    raise exception 'forbidden';
  end if;
  if v_c.author_id = v_uid then raise exception 'self_review'; end if;
  perform public._apply_review(p_revision, p_approve, p_note, v_uid);
end $$;

-- Mặc định: bài giao cho tôi + (GVCN) bài phạm vi lớp đang chờ của lớp tôi chủ nhiệm.
create or replace function public.my_review_queue(p_all boolean default false, p_school uuid default null)
returns table (
  revision_id uuid, contribution_id uuid, kind public.content_kind, title text,
  author_id uuid, author_name text, has_errors boolean, is_edit boolean, submitted_at timestamptz,
  lesson_id uuid, lesson_title text, subject_id uuid, subject_name text, grade_id smallint,
  reviewer_id uuid, reviewer_name text, class_name text, scope text
) language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if p_all and not public.is_admin() then raise exception 'forbidden'; end if;
  if p_school is not null and not (public.is_admin() or public.is_school_manager(p_school)) then raise exception 'forbidden'; end if;
  return query
  select r.id, c.id, c.kind, r.title, c.author_id, pa.display_name, r.has_errors,
         (c.published_revision_id is not null), r.submitted_at,
         l.id, l.title, s.id, s.name, s.grade_id, r.reviewer_id, pr.display_name,
         (select cl.name from public.class_members cm join public.classes cl on cl.id = cm.class_id
           where cm.student_id = c.author_id limit 1),
         c.scope
    from public.revisions r
    join public.contributions c on c.id = r.contribution_id
    join public.lessons l on l.id = c.lesson_id
    join public.subjects s on s.id = l.subject_id
    left join public.profiles pa on pa.id = c.author_id
    left join public.profiles pr on pr.id = r.reviewer_id
   where r.status = 'pending' and c.state = 'active' and c.visibility <> 'private'
     and (p_all or (p_school is not null and c.school_id = p_school)
          or (not p_all and p_school is null and (
                r.reviewer_id = auth.uid()
                or (c.scope = 'class' and c.author_id is distinct from auth.uid()
                    and exists (select 1 from public.classes cl2
                                 where cl2.id = c.class_id and cl2.homeroom_teacher_id = auth.uid())))))
   order by r.submitted_at;
end $$;

-- Ẩn/hiện/xóa bài: admin, GV quản lý trường, GV bộ môn của trường (đúng môn), GVCN (bài lớp mình),
-- GV bộ môn của lớp (đúng lớp và môn). Bài phạm vi cộng đồng: chỉ admin.
create or replace function public.set_contribution_state(p_contribution uuid, p_state public.content_state)
returns void language plpgsql security definer set search_path = public as $$
declare v_scope text; v_school uuid; v_class uuid; v_subject uuid;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  select c.scope, c.school_id, c.class_id, l.subject_id into v_scope, v_school, v_class, v_subject
    from public.contributions c join public.lessons l on l.id = c.lesson_id where c.id = p_contribution;
  if not found then raise exception 'not_found'; end if;
  if not public._can_moderate(v_scope, v_school, v_class, v_subject) then raise exception 'forbidden'; end if;
  update public.contributions set state = p_state where id = p_contribution;
end $$;

create or replace function public.delete_contribution(p_contribution uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_c public.contributions%rowtype; v_subject uuid;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  select * into v_c from public.contributions where id = p_contribution for update;
  if not found then raise exception 'not_found'; end if;
  select l.subject_id into v_subject from public.lessons l where l.id = v_c.lesson_id;
  if v_c.author_id is distinct from v_uid and not public._can_moderate(v_c.scope, v_c.school_id, v_c.class_id, v_subject) then
    raise exception 'forbidden';
  end if;
  if v_c.author_id = v_uid and v_c.visibility <> 'private' and not public.has_recent_confirmation() then
    raise exception 'confirmation_required';
  end if;
  update public.contributions set state = 'deleted' where id = p_contribution;
end $$;

create or replace function public.rate_contribution(p_contribution uuid, p_stars int) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if p_stars is null or p_stars < 1 or p_stars > 5 then raise exception 'bad_stars'; end if;
  perform 1 from public.contributions c
   where c.id = p_contribution and c.state = 'active'
     and c.published_revision_id is not null and c.author_id is distinct from v_uid
     and public._can_view_c(c.visibility, c.scope, c.school_id, c.class_id, c.id);
  if not found then raise exception 'not_rateable'; end if;
  insert into public.contribution_ratings (contribution_id, user_id, stars)
    values (p_contribution, v_uid, p_stars)
  on conflict (contribution_id, user_id) do update set stars = excluded.stars, updated_at = now();
end $$;

create or replace function public.record_view(p_contribution uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  insert into public.contribution_views (contribution_id, user_id)
  select c.id, v_uid from public.contributions c
   where c.id = p_contribution and c.state = 'active'
     and c.published_revision_id is not null and c.author_id is distinct from v_uid
     and public._can_view_c(c.visibility, c.scope, c.school_id, c.class_id, c.id)
  on conflict do nothing;
end $$;

-- Danh sách chung chỉ gồm bài visibility = 'scope'. Tác giả đã xóa tài khoản: author_id / author_name = null (hiển thị "Ẩn danh").
create or replace function public.list_contribution_cards(
  p_lesson uuid, p_kind public.content_kind, p_scope text default null, p_scope_id uuid default null
) returns table (
  contribution_id uuid, revision_id uuid, title text, author_id uuid, author_name text,
  author_avatar_path text, rating_avg numeric, rating_count bigint, view_count bigint,
  score numeric, published_at timestamptz, my_stars smallint,
  scope text, scope_school_id uuid, scope_class_id uuid
)
language sql stable security definer set search_path = public as $$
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
     and public._can_view_scope(c.scope, c.school_id, c.class_id)
     and (p_scope is null or c.scope = p_scope)
     and (p_scope_id is null or c.school_id = p_scope_id or c.class_id = p_scope_id)
   order by 10 desc, 9 desc, 11 desc;
$$;

create or replace function public.profile_card(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_p public.profiles%rowtype; v_posts int; v_avg numeric; v_att int; v_score numeric; v_out jsonb;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  select * into v_p from public.profiles where id = p_user;
  if not found then raise exception 'not_found'; end if;
  select count(*) into v_posts from public.contributions
   where author_id = p_user and state = 'active' and published_revision_id is not null
     and (p_user = auth.uid() or (visibility = 'scope' and public._can_view_scope(scope, school_id, class_id)));
  select round(avg(x.stars), 2) into v_avg
    from public.contribution_ratings x join public.contributions c on c.id = x.contribution_id where c.author_id = p_user;
  v_out := jsonb_build_object(
    'user_id', v_p.id, 'display_name', v_p.display_name, 'avatar_path', v_p.avatar_path, 'bio', v_p.bio,
    'is_teacher', v_p.is_teacher, 'joined_at', v_p.created_at, 'approved_posts', v_posts, 'avg_rating', v_avg,
    'school_name', (select s.name from public.schools s where s.id = v_p.school_id));
  if p_user = auth.uid() then
    select count(*), round(avg(score), 2) into v_att, v_score from public.quiz_attempts where user_id = p_user;
    v_out := v_out || jsonb_build_object('attempts', v_att, 'avg_score', v_score,
      'class_names', (select coalesce(jsonb_agg(c.name), '[]'::jsonb) from public.class_members m
                        join public.classes c on c.id = m.class_id where m.student_id = p_user));
  end if;
  return v_out;
end $$;

-- ---------- Quyền (hàm mới; hàm viết lại bằng "create or replace" giữ nguyên quyền cũ) ----------
revoke all on function
  public.create_contribution(uuid, public.content_kind, text, text, uuid, text),
  public.set_contribution_visibility(uuid, text), public.contribution_regenerate_code(uuid),
  public.get_contribution_by_code(text), public._contribution_add_viewer(uuid, uuid),
  public.contribution_add_viewer(uuid, text), public.contribution_add_viewer(uuid, uuid),
  public.contribution_remove_viewer(uuid, uuid), public.contribution_list_viewers(uuid)
from public, anon, authenticated;
grant execute on function
  public.create_contribution(uuid, public.content_kind, text, text, uuid, text),
  public.set_contribution_visibility(uuid, text), public.contribution_regenerate_code(uuid),
  public.get_contribution_by_code(text),
  public.contribution_add_viewer(uuid, text), public.contribution_add_viewer(uuid, uuid),
  public.contribution_remove_viewer(uuid, uuid), public.contribution_list_viewers(uuid)
to authenticated;
