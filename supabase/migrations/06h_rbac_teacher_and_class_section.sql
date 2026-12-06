-- =====================================================================
-- 06h: Chuẩn hóa phân quyền 5 cấp, quyền Giáo viên độc lập theo trường,
--      nhãn vai trò chi tiết, hàng đợi duyệt theo Trường/Lớp & mục bài lớp.
--      Đã áp dụng qua migration: knowverse_06h_rbac_teacher_and_class_section
-- =====================================================================

alter table public.class_posts
  add column if not exists section text not null default 'tu-luyen'
  check (section in ('ly-thuyet', 'tu-luyen', 'tai-len'));

create or replace function public._sync_teacher_on_school_change()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.school_id is distinct from old.school_id then
    new.is_teacher := false;
  end if;
  return new;
end $$;

create or replace trigger profiles_reset_teacher_on_school_change
before update of school_id on public.profiles
for each row execute function public._sync_teacher_on_school_change();

create or replace function public.admin_assign_school_manager(p_school uuid, p_user uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_school uuid; v_banned timestamptz;
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  if not exists (select 1 from public.schools where id = p_school) then raise exception 'not_found'; end if;
  select school_id, banned_at into v_school, v_banned from public.profiles where id = p_user;
  if not found then raise exception 'not_found'; end if;
  if v_banned is not null then raise exception 'user_banned'; end if;
  if v_school is not null and v_school <> p_school then raise exception 'in_other_school'; end if;
  if v_school is distinct from p_school then
    update public.profiles set school_id = p_school where id = p_user;
  end if;
  insert into public.school_managers (school_id, user_id, created_by)
  values (p_school, p_user, auth.uid())
  on conflict do nothing;
end $$;

create or replace function public.school_set_teacher(p_school uuid, p_user uuid, p_on boolean)
returns void language plpgsql security definer set search_path = public as $$
declare v_cur_school uuid; v_banned timestamptz;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if public.is_banned() then raise exception 'banned'; end if;
  if not (public.is_admin() or public.is_school_manager(p_school)) then raise exception 'forbidden'; end if;
  select school_id, banned_at into v_cur_school, v_banned from public.profiles where id = p_user;
  if not found then raise exception 'not_found'; end if;
  if v_cur_school is distinct from p_school then raise exception 'not_in_school'; end if;
  if p_on then
    if v_banned is not null then raise exception 'user_banned'; end if;
    update public.profiles set is_teacher = true where id = p_user and school_id = p_school;
  else
    if exists (select 1 from public.school_subject_teachers where school_id = p_school and teacher_id = p_user)
       or exists (select 1 from public.classes where school_id = p_school and homeroom_teacher_id = p_user)
       or exists (select 1 from public.class_subject_teachers t join public.classes c on c.id = t.class_id
                   where c.school_id = p_school and t.teacher_id = p_user) then
      raise exception 'user_has_roles';
    end if;
    update public.profiles set is_teacher = false where id = p_user and school_id = p_school;
  end if;
end $$;

create or replace function public.my_quota()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_t boolean;
  v_total int;
  v_pending int;
  v_daily int;
  v_ai_used int;
  v_ai_limit int;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  v_t := public.is_teacher();
  select count(*) into v_total from public.contributions where author_id = v_uid and state <> 'deleted';
  select count(*) into v_pending from public.revisions r join public.contributions c on c.id = r.contribution_id
   where c.author_id = v_uid and r.status = 'pending';
  select count(*) into v_daily from public.revisions r join public.contributions c on c.id = r.contribution_id
   where c.author_id = v_uid
     and r.submitted_at >= (date_trunc('day', now() at time zone 'Asia/Ho_Chi_Minh') at time zone 'Asia/Ho_Chi_Minh');
  select coalesce((select u.used from public.ai_usage u
                    where u.user_id = v_uid and u.day = (now() at time zone 'Asia/Ho_Chi_Minh')::date), 0)
    into v_ai_used;
  v_ai_limit := case when v_t then public._limit('ai_teacher_per_day') else public._limit('ai_student_per_day') end;

  return jsonb_build_object(
    'is_admin', public.is_admin(),
    'total_used', v_total,     'total_limit',   case when v_t then public._limit('teacher_total')   else public._limit('student_total')   end,
    'pending_used', v_pending, 'pending_limit', case when v_t then public._limit('teacher_pending') else public._limit('student_pending') end,
    'daily_used', v_daily,     'daily_limit',   public._limit('daily_submits'),
    'ai_used', v_ai_used,      'ai_limit',      v_ai_limit
  );
end $$;

create or replace function public.create_class_post(
  p_class uuid, p_subject uuid, p_kind text, p_title text, p_body jsonb,
  p_due timestamptz, p_contribution uuid, p_section text
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id uuid; v_uid uuid := auth.uid(); v_ok boolean; v_cname text; v_sname text; v_sec text; m record;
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

  v_sec := coalesce(nullif(btrim(p_section), ''), case when p_kind = 'notice' then 'ly-thuyet' else 'tu-luyen' end);
  if v_sec not in ('ly-thuyet', 'tu-luyen', 'tai-len') then v_sec := 'tu-luyen'; end if;

  insert into public.class_posts (class_id, subject_id, author_id, kind, section, title, body, due_at, contribution_id)
  values (p_class, p_subject, v_uid, p_kind, v_sec, p_title, p_body, p_due, p_contribution)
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

create or replace function public.update_class_post(
  p_post uuid, p_title text, p_body jsonb, p_due timestamptz
) returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  update public.class_posts
     set title = p_title, body = p_body, due_at = p_due, updated_at = now()
   where id = p_post and state = 'active'
     and (author_id = auth.uid() or public.is_admin() or public._is_class_manager(class_id));
  if not found then raise exception 'not_found'; end if;
end $$;

create or replace function public.update_class_post(
  p_post uuid, p_title text, p_body jsonb, p_due timestamptz, p_section text
) returns void language plpgsql security definer set search_path = public as $$
declare v_sec text;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  v_sec := nullif(btrim(coalesce(p_section, '')), '');
  if v_sec is not null and v_sec not in ('ly-thuyet', 'tu-luyen', 'tai-len') then raise exception 'bad_section'; end if;
  update public.class_posts
     set title = p_title, body = p_body, due_at = p_due, section = coalesce(v_sec, section), updated_at = now()
   where id = p_post and state = 'active'
     and (author_id = auth.uid() or public.is_admin() or public._is_class_manager(class_id));
  if not found then raise exception 'not_found'; end if;
end $$;

create or replace function public.delete_class_post(p_post uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  update public.class_posts
     set state = 'deleted', updated_at = now()
   where id = p_post and state <> 'deleted'
     and (author_id = auth.uid() or public.is_admin() or public._is_class_manager(class_id));
  if not found then raise exception 'not_found'; end if;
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
  select l.subject_id into v_subject from public.lessons l where l.id = v_c.lesson_id;
  if not (public.is_admin() or v_rev.reviewer_id = v_uid
          or public._can_moderate(v_c.scope, v_c.school_id, v_c.class_id, v_subject)) then
    raise exception 'forbidden';
  end if;
  if v_c.author_id = v_uid then raise exception 'self_review'; end if;
  perform public._apply_review(p_revision, p_approve, p_note, v_uid);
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
    join public.lessons l on l.id = c.lesson_id
    join public.subjects s on s.id = l.subject_id
    left join public.profiles pa on pa.id = c.author_id
    left join public.profiles pr on pr.id = r.reviewer_id
   where r.status = 'pending' and c.state = 'active' and c.visibility <> 'private'
     and (
       p_all
       or (p_school is not null and c.school_id = p_school
           and (v_full_school or exists (select 1 from public.school_subject_teachers sst where sst.school_id = p_school and sst.subject_id = s.id and sst.teacher_id = v_uid)))
       or (p_class is not null and c.class_id = p_class
           and (v_full_class or exists (select 1 from public.class_subject_teachers cst where cst.class_id = p_class and cst.subject_id = s.id and cst.teacher_id = v_uid)))
       or (not p_all and p_school is null and p_class is null and (
             r.reviewer_id = v_uid
             or (c.author_id is distinct from v_uid and (
                   (c.scope = 'class' and exists (select 1 from public.classes cl2 where cl2.id = c.class_id and cl2.homeroom_teacher_id = v_uid))
                   or (c.scope = 'class' and exists (select 1 from public.class_subject_teachers cst2 where cst2.class_id = c.class_id and cst2.subject_id = s.id and cst2.teacher_id = v_uid))
                   or (c.scope in ('school', 'class') and c.school_id is not null and exists (select 1 from public.school_subject_teachers sst2 where sst2.school_id = c.school_id and sst2.subject_id = s.id and sst2.teacher_id = v_uid))
             ))
       ))
     )
   order by r.submitted_at;
end $$;

create or replace function public._user_role_badges(p_user uuid, p_school uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_p public.profiles%rowtype; v_school_name text; v_badges jsonb := '[]'::jsonb; rec record;
begin
  select * into v_p from public.profiles where id = p_user;
  if not found then return v_badges; end if;
  if v_p.role = 'admin' and p_school is null then
    v_badges := v_badges || jsonb_build_array(jsonb_build_object('kind', 'admin', 'label', 'Admin Web'));
  end if;
  for rec in select sc.name as sname from public.school_managers sm join public.schools sc on sc.id = sm.school_id
              where sm.user_id = p_user and (p_school is null or sm.school_id = p_school) order by sc.name loop
    v_badges := v_badges || jsonb_build_array(jsonb_build_object('kind', 'school_manager', 'label', 'QL trường · ' || rec.sname));
  end loop;
  if p_school is null then
    for rec in select min(s.name) as sub_name from public.subject_managers sm join public.subjects s on s.id = sm.subject_id
                where sm.user_id = p_user and s.school_id is null group by coalesce(s.slug, s.name) order by min(s.name) loop
      v_badges := v_badges || jsonb_build_array(jsonb_build_object('kind', 'subject_manager', 'label', 'QL môn chung · ' || rec.sub_name));
    end loop;
  end if;
  for rec in select min(s.name) as sub_name, sc.name as sname from public.school_subject_teachers sst
               join public.subjects s on s.id = sst.subject_id join public.schools sc on sc.id = sst.school_id
              where sst.teacher_id = p_user and (p_school is null or sst.school_id = p_school)
              group by sst.school_id, sc.name, coalesce(s.slug, s.name) order by sc.name, min(s.name) loop
    v_badges := v_badges || jsonb_build_array(jsonb_build_object('kind', 'school_subject',
      'label', case when p_school is not null then 'QL môn trường · ' || rec.sub_name else 'QL môn ' || rec.sub_name || ' · ' || rec.sname end));
  end loop;
  for rec in select c.name as cname from public.classes c where c.homeroom_teacher_id = p_user and not c.is_archived and (p_school is null or c.school_id = p_school) order by c.grade_id, c.name loop
    v_badges := v_badges || jsonb_build_array(jsonb_build_object('kind', 'homeroom', 'label', 'QL lớp ' || rec.cname));
  end loop;
  for rec in select s.name as sub_name, c.name as cname from public.class_subject_teachers cst
               join public.classes c on c.id = cst.class_id join public.subjects s on s.id = cst.subject_id
              where cst.teacher_id = p_user and not c.is_archived and (p_school is null or c.school_id = p_school) order by c.grade_id, c.name, s.sort loop
    v_badges := v_badges || jsonb_build_array(jsonb_build_object('kind', 'class_subject', 'label', 'QL môn ' || rec.sub_name || ' · Lớp ' || rec.cname));
  end loop;
  if v_p.is_teacher and (p_school is null or v_p.school_id = p_school) then
    select sc.name into v_school_name from public.schools sc where sc.id = v_p.school_id;
    v_badges := v_badges || jsonb_build_array(jsonb_build_object('kind', 'teacher',
      'label', case when p_school is null and v_school_name is not null then 'Giáo viên · ' || v_school_name else 'Giáo viên' end));
  end if;
  for rec in select c.name as cname from public.class_members cm join public.classes c on c.id = cm.class_id
              where cm.student_id = p_user and not c.is_archived and (p_school is null or c.school_id = p_school) order by c.grade_id, c.name loop
    v_badges := v_badges || jsonb_build_array(jsonb_build_object('kind', 'student', 'label', 'Học sinh · Lớp ' || rec.cname));
  end loop;
  return v_badges;
end $$;

create or replace function public.list_user_role_badges(p_users uuid[], p_school uuid default null)
returns table (user_id uuid, badges jsonb)
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if p_users is null or coalesce(array_length(p_users, 1), 0) = 0 then return; end if;
  return query select u.uid, public._user_role_badges(u.uid, p_school)
                 from (select distinct unnest(p_users[1:120]) as uid) u where u.uid is not null;
end $$;

create or replace function public.profile_card(p_user uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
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
    'role', v_p.role, 'is_teacher', v_p.is_teacher, 'joined_at', v_p.created_at,
    'approved_posts', v_posts, 'avg_rating', v_avg,
    'school_name', (select s.name from public.schools s where s.id = v_p.school_id),
    'role_badges', public._user_role_badges(v_p.id, null)
  );
  if p_user = auth.uid() then
    select count(*), round(avg(score), 2) into v_att, v_score from public.quiz_attempts where user_id = p_user;
    v_out := v_out || jsonb_build_object('attempts', v_att, 'avg_score', v_score,
      'class_names', (select coalesce(jsonb_agg(c.name), '[]'::jsonb) from public.class_members m join public.classes c on c.id = m.class_id where m.student_id = p_user));
  end if;
  return v_out;
end $$;
