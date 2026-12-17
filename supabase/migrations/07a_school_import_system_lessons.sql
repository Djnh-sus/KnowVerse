-- =====================================================================
-- 07a: Cho phép trường nhập hàng loạt bài học từ danh sách bài học hệ
--      thống (school_id IS NULL) thành bản sao riêng của trường.
-- =====================================================================

create or replace function public.school_import_system_lessons(
  p_school uuid,
  p_subject uuid,
  p_lesson_ids uuid[]
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sub_school uuid;
  v_next_sort int;
  v_inserted int := 0;
  v_skipped int := 0;
  v_ids uuid[] := '{}'::uuid[];
  v_new_id uuid;
  v_src record;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if public.is_banned() then raise exception 'banned'; end if;
  if p_school is null then raise exception 'no_school'; end if;
  if p_subject is null then raise exception 'not_found'; end if;

  select school_id into v_sub_school from public.subjects where id = p_subject;
  if not found then raise exception 'not_found'; end if;
  if v_sub_school is not null and v_sub_school <> p_school then
    raise exception 'forbidden';
  end if;

  if not (
    public.is_admin()
    or public.is_school_manager(p_school)
    or exists (
      select 1 from public.school_subject_teachers t
       where t.school_id = p_school
         and t.subject_id = p_subject
         and t.teacher_id = auth.uid()
    )
  ) then
    raise exception 'forbidden';
  end if;

  if p_lesson_ids is null or cardinality(p_lesson_ids) = 0 then
    return jsonb_build_object('inserted', 0, 'skipped', 0, 'ids', '[]'::jsonb);
  end if;
  if cardinality(p_lesson_ids) > 200 then
    raise exception 'too_many_items';
  end if;

  select coalesce(max(l.sort), 0)
    into v_next_sort
    from public.lessons l
   where l.subject_id = p_subject
     and (l.school_id is null or l.school_id = p_school);

  for v_src in
    select l.id,
           btrim(l.title) as title,
           lower(btrim(l.slug)) as slug,
           coalesce(l.sort, 0) as src_sort
      from public.lessons l
     where l.id = any(p_lesson_ids)
       and l.school_id is null
       and btrim(coalesce(l.title, '')) <> ''
       and lower(btrim(coalesce(l.slug, ''))) ~ '^[a-z0-9-]+$'
     order by coalesce(l.sort, 0) asc, l.title asc, l.id asc
  loop
    if exists (
      select 1
        from public.lessons existing
       where existing.subject_id = p_subject
         and (existing.school_id is null or existing.school_id = p_school)
         and (
           lower(existing.slug) = v_src.slug
           or lower(btrim(existing.title)) = lower(v_src.title)
         )
    ) then
      v_skipped := v_skipped + 1;
      continue;
    end if;

    v_next_sort := v_next_sort + 1;
    begin
      insert into public.lessons (subject_id, school_id, title, slug, sort)
      values (p_subject, p_school, v_src.title, v_src.slug, v_next_sort)
      returning id into v_new_id;

      v_inserted := v_inserted + 1;
      v_ids := array_append(v_ids, v_new_id);
    exception when unique_violation then
      v_skipped := v_skipped + 1;
    end;
  end loop;

  return jsonb_build_object(
    'inserted', v_inserted,
    'skipped', v_skipped,
    'ids', to_jsonb(v_ids)
  );
end $$;

revoke all on function public.school_import_system_lessons(uuid, uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.school_import_system_lessons(uuid, uuid, uuid[]) to authenticated;
