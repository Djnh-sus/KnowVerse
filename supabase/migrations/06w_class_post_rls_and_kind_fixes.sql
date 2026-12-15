-- =====================================================================
-- 06w: Vá RLS bài giao nhiều lớp (_can_view_c) & giữ đúng kind/max_attempts
--      cho bài Dặn dò trong create_class_post / update_class_post.
-- Chạy SAU 06v. An toàn để chạy lại (idempotent).
-- =====================================================================

-- 1. Index hỗ trợ kiểm tra bài đóng góp được gắn qua class_posts
create index if not exists idx_class_posts_contribution_active
  on public.class_posts (contribution_id)
  where state = 'active' and contribution_id is not null;

-- 2. Mở rộng _can_view_c: học sinh và giáo viên ở mọi lớp được giao qua class_posts
--    đều xem được bài đóng góp/bộ đề đính kèm (kể cả khi bài tạo một lần và giao nhiều lớp).
create or replace function public._can_view_c(
  p_vis text,
  p_scope text,
  p_school uuid,
  p_class uuid,
  p_contribution uuid
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select case p_vis
    when 'scope' then
      public._can_view_scope(p_scope, p_school, p_class)
      or (
        p_contribution is not null
        and exists (
          select 1
            from public.class_posts cp
           where cp.contribution_id = p_contribution
             and cp.state = 'active'
             and (public.is_class_member(cp.class_id) or public.is_class_staff(cp.class_id))
        )
      )
    when 'unlisted' then public.is_admin() or public._is_viewer(p_contribution)
    else false
  end;
$$;

-- 3. Cập nhật create_class_post:
--    - Tôn trọng p_kind = 'notice' (Dặn dò) ở mọi phân mục kể cả tu-luyen.
--    - Chỉ lưu max_attempts khi là bài tự luyện có đính kèm đề và không phải notice.
--    - Tiêu đề thông báo phù hợp khi bài là Dặn dò không đính kèm đề.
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

  v_kind := case
    when p_kind = 'notice' then 'notice'
    when v_sec = 'ly-thuyet' and nullif(btrim(coalesce(p_kind, '')), '') is null then 'notice'
    else coalesce(nullif(btrim(p_kind), ''), 'assignment')
  end;

  v_max_att := case
    when v_sec = 'tu-luyen' and v_kind <> 'notice' and p_contribution is not null
         and p_max_attempts is not null and p_max_attempts >= 1
      then least(99, p_max_attempts)
    else null
  end;

  insert into public.class_posts (class_id, subject_id, author_id, kind, section, title, body, due_at, contribution_id, max_attempts)
  values (p_class, p_subject, v_uid, v_kind, v_sec, p_title, p_body, p_due, p_contribution, v_max_att)
  returning id into v_id;

  select name into v_cname from public.classes where id = p_class;
  select name into v_sname from public.subjects where id = p_subject;
  for m in select student_id from public.class_members where class_id = p_class and student_id <> v_uid loop
    perform public._notify(m.student_id, 'class_post',
      (case
         when v_kind = 'notice' and p_contribution is null then 'Dặn dò mới'
         when v_sec = 'ly-thuyet' then 'Bài lý thuyết mới'
         when v_sec = 'tai-len' then 'Tóm tắt mới'
         else 'Bài tự luyện mới'
       end)
      || ' - ' || v_sname,
      p_title,
      jsonb_build_object('type', 'class_post', 'class_id', p_class, 'post_id', v_id, 'section', v_sec));
  end loop;
  return v_id;
end $$;

-- 4. Cập nhật update_class_post:
--    - Không ghi đè kind thành 'assignment' khi bài là Dặn dò (contribution_id IS NULL và kind = 'notice').
--    - Tự xóa max_attempts khi bài không còn ở mục tu-luyen hoặc không có contribution_id / là notice.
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
         kind = case
           when contribution_id is null and kind = 'notice' then 'notice'
           when v_sec is null then kind
           when v_sec = 'ly-thuyet' then 'notice'
           else 'assignment'
         end,
         max_attempts = case
           when contribution_id is null
                or coalesce(v_sec, section) <> 'tu-luyen' then null
           when p_max_attempts is null or p_max_attempts = 0 then null
           when p_max_attempts < 0 then max_attempts
           else least(99, p_max_attempts)
         end,
         updated_at = now()
   where id = p_post and state = 'active'
     and (author_id = auth.uid() or public.is_admin() or public._is_class_manager(class_id));
  if not found then raise exception 'not_found'; end if;
end $$;

-- 5. Khóa quyền thực thi đồng bộ với 06a & 06t
revoke all on function public._can_view_c(text, text, uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public._can_view_c(text, text, uuid, uuid, uuid) to authenticated;

revoke all on function public.create_class_post(uuid, uuid, text, text, jsonb, timestamp with time zone, uuid, text, int) from public, anon, authenticated;
grant execute on function public.create_class_post(uuid, uuid, text, text, jsonb, timestamp with time zone, uuid, text, int) to authenticated;

revoke all on function public.update_class_post(uuid, text, jsonb, timestamp with time zone, text, int) from public, anon, authenticated;
grant execute on function public.update_class_post(uuid, text, jsonb, timestamp with time zone, text, int) to authenticated;
