-- 06s_bootstrap_session_security_indexes.sql
-- 1. Khóa quyền EXECUTE khỏi public/anon cho 10 hàm SECURITY DEFINER cũ (và thu hồi authenticated khỏi hàm nội bộ/trigger).
-- 2. Thêm index cho 21 khóa ngoại chưa có covering index (tối ưu JOIN, RLS và delete cascade).
-- 3. Thêm 1 RPC gộp public.my_bootstrap_session() thay thế 8 truy vấn session + my_scopes + đếm duyệt bài lúc khởi động.

-- 1. Khóa quyền thực thi cho 10 hàm SECURITY DEFINER cũ còn mở anon
revoke execute on function public._sync_teacher_on_school_change() from public, anon, authenticated;
revoke execute on function public._user_role_badges(uuid, uuid) from public, anon, authenticated;

revoke execute on function
  public.admin_assign_school_manager(uuid, uuid),
  public.admin_create_subject(text, text, smallint[], text, text, text, jsonb),
  public.list_user_role_badges(uuid[], uuid),
  public.my_review_queue_v2(boolean, uuid, uuid),
  public.school_create_subject(uuid, text, text, smallint[], text, text, text, jsonb),
  public.school_set_teacher(uuid, uuid, boolean),
  public.update_subject_meta(uuid, text, text, jsonb, boolean),
  public.update_subject_style(uuid, text, text)
from public, anon;

grant execute on function
  public.admin_assign_school_manager(uuid, uuid),
  public.admin_create_subject(text, text, smallint[], text, text, text, jsonb),
  public.list_user_role_badges(uuid[], uuid),
  public.my_review_queue_v2(boolean, uuid, uuid),
  public.school_create_subject(uuid, text, text, smallint[], text, text, text, jsonb),
  public.school_set_teacher(uuid, uuid, boolean),
  public.update_subject_meta(uuid, text, text, jsonb, boolean),
  public.update_subject_style(uuid, text, text)
to authenticated;

-- 2. Thêm covering index cho 21 khóa ngoại chưa có index
create index if not exists account_bans_banned_by_idx on public.account_bans (banned_by);
create index if not exists class_join_requests_handled_by_idx on public.class_join_requests (handled_by);
create index if not exists class_members_added_by_idx on public.class_members (added_by);
create index if not exists class_posts_author_id_idx on public.class_posts (author_id);
create index if not exists class_posts_contribution_id_idx on public.class_posts (contribution_id);
create index if not exists class_posts_subject_id_idx on public.class_posts (subject_id);
create index if not exists class_subject_teachers_subject_id_idx on public.class_subject_teachers (subject_id);
create index if not exists class_subjects_created_by_idx on public.class_subjects (created_by);
create index if not exists classes_grade_id_idx on public.classes (grade_id);
create index if not exists contribution_viewers_added_by_idx on public.contribution_viewers (added_by);
create index if not exists contributions_class_id_idx on public.contributions (class_id);
create index if not exists contributions_school_id_idx on public.contributions (school_id);
create index if not exists favorites_contribution_id_idx on public.favorites (contribution_id);
create index if not exists feedback_handled_by_idx on public.feedback (handled_by);
create index if not exists feedback_user_id_idx on public.feedback (user_id);
create index if not exists lessons_school_id_idx on public.lessons (school_id);
create index if not exists school_join_requests_handled_by_idx on public.school_join_requests (handled_by);
create index if not exists school_managers_created_by_idx on public.school_managers (created_by);
create index if not exists school_subject_teachers_subject_id_idx on public.school_subject_teachers (subject_id);
create index if not exists subject_managers_created_by_idx on public.subject_managers (created_by);
create index if not exists subjects_grade_id_idx on public.subjects (grade_id);

-- 3. RPC khởi tạo phiên gộp 1 chặng mạng duy nhất
create or replace function public.my_bootstrap_session()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_profile jsonb;
  v_is_admin boolean := false;
  v_banned boolean := false;
  v_managed_schools jsonb;
  v_managed_subjects jsonb;
  v_school_subjects jsonb;
  v_classes jsonb;
  v_homeroom_classes jsonb;
  v_class_sub_teachers jsonb;
  v_role_badges jsonb;
  v_scopes jsonb;
  v_can_review boolean := false;
  v_pending_review_count int := 0;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;

  select jsonb_build_object(
           'id', p.id,
           'display_name', p.display_name,
           'avatar_path', p.avatar_path,
           'role', p.role,
           'is_teacher', p.is_teacher,
           'school_id', p.school_id,
           'school_name', s.name,
           'banned_at', p.banned_at,
           'bio', p.bio,
           'created_at', p.created_at
         ),
         (p.role = 'admin'),
         (p.banned_at is not null)
    into v_profile, v_is_admin, v_banned
    from public.profiles p
    left join public.schools s on s.id = p.school_id
   where p.id = v_uid;

  if v_banned then
    return jsonb_build_object(
      'profile', v_profile,
      'banned', true
    );
  end if;

  select coalesce(jsonb_agg(sm.school_id), '[]'::jsonb)
    into v_managed_schools
    from public.school_managers sm
   where sm.user_id = v_uid;

  select coalesce(jsonb_agg(subm.subject_id), '[]'::jsonb)
    into v_managed_subjects
    from public.subject_managers subm
   where subm.user_id = v_uid;

  select coalesce(jsonb_agg(jsonb_build_object('school_id', sst.school_id, 'subject_id', sst.subject_id)), '[]'::jsonb)
    into v_school_subjects
    from public.school_subject_teachers sst
   where sst.teacher_id = v_uid;

  select coalesce(jsonb_agg(to_jsonb(mc)), '[]'::jsonb)
    into v_classes
    from public.my_classes() mc;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', c.id,
           'school_id', c.school_id,
           'name', c.name,
           'grade_id', c.grade_id,
           'is_archived', c.is_archived
         )), '[]'::jsonb)
    into v_homeroom_classes
    from public.classes c
   where c.homeroom_teacher_id = v_uid
     and c.is_archived = false;

  select coalesce(jsonb_agg(jsonb_build_object(
           'class_id', cst.class_id,
           'subject_id', cst.subject_id,
           'classes', jsonb_build_object(
             'id', c.id,
             'school_id', c.school_id,
             'name', c.name,
             'grade_id', c.grade_id,
             'is_archived', c.is_archived
           )
         )), '[]'::jsonb)
    into v_class_sub_teachers
    from public.class_subject_teachers cst
    join public.classes c on c.id = cst.class_id
   where cst.teacher_id = v_uid
     and c.is_archived = false;

  v_role_badges := coalesce(public._user_role_badges(v_uid, null), '[]'::jsonb);

  select coalesce(jsonb_agg(to_jsonb(sc)), '[]'::jsonb)
    into v_scopes
    from public.my_scopes() sc;

  v_can_review := (
    coalesce(v_is_admin, false)
    or jsonb_array_length(v_managed_schools) > 0
    or jsonb_array_length(v_managed_subjects) > 0
    or jsonb_array_length(v_school_subjects) > 0
    or jsonb_array_length(v_homeroom_classes) > 0
    or jsonb_array_length(v_class_sub_teachers) > 0
    or exists (
      select 1
        from jsonb_array_elements(v_classes) el
       where el->>'my_role' in ('homeroom', 'subject_teacher')
    )
  );

  if v_can_review then
    select count(*)::int
      into v_pending_review_count
      from public.my_review_queue(false, null);
  end if;

  return jsonb_build_object(
    'profile', v_profile,
    'banned', false,
    'managed_school_ids', v_managed_schools,
    'managed_subject_ids', v_managed_subjects,
    'school_subject_entries', v_school_subjects,
    'classes', v_classes,
    'homeroom_classes', v_homeroom_classes,
    'class_subject_teachers', v_class_sub_teachers,
    'role_badges', v_role_badges,
    'scopes', v_scopes,
    'pending_review_count', coalesce(v_pending_review_count, 0)
  );
end $$;

revoke all on function public.my_bootstrap_session() from public, anon, authenticated;
grant execute on function public.my_bootstrap_session() to authenticated;
