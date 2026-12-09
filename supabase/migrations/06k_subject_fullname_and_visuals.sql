-- 06k: Bỏ cột icon_key; thêm full_name (tên đầy đủ) + visuals jsonb (icon 2D & vệ tinh 3D do AI sinh tự động);
--      khóa trần tối đa 23 môn/khối (4 vòng quỹ đạo 3D: 5 + 5 + 6 + 7); thêm RPC update_subject_meta.

alter table public.subjects
  drop column if exists icon_key,
  add column if not exists full_name text check (full_name is null or (char_length(btrim(full_name)) between 1 and 80)),
  add column if not exists visuals jsonb check (visuals is null or jsonb_typeof(visuals) = 'object');

update public.subjects set full_name = 'Toán học' where school_id is null and slug = 'toan' and full_name is null;
update public.subjects set full_name = 'Vật lý'   where school_id is null and slug = 'ly'   and full_name is null;
update public.subjects set full_name = 'Hóa học'  where school_id is null and slug = 'hoa'  and full_name is null;
update public.subjects set full_name = 'Sinh học' where school_id is null and slug = 'sinh' and full_name is null;
update public.subjects set full_name = 'Tin học'  where school_id is null and slug = 'tin'  and full_name is null;

drop function if exists public.admin_create_subject(text, text, smallint[], text, text, text);
drop function if exists public.school_create_subject(uuid, text, text, smallint[], text, text, text);
drop function if exists public.update_subject_style(uuid, text, text, text);
drop function if exists public.update_subject_meta(uuid, text, text, jsonb, boolean);

create function public.admin_create_subject(
  p_name text,
  p_slug text,
  p_grades smallint[] default array[10, 11, 12]::smallint[],
  p_color_light text default null,
  p_color_dark text default null,
  p_full_name text default null,
  p_visuals jsonb default null
) returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_n int;
  v_g smallint;
  v_cnt int;
  v_clean_name text;
  v_clean_full text;
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  v_clean_name := btrim(coalesce(p_name, ''));
  v_clean_full := nullif(btrim(coalesce(p_full_name, '')), '');
  if v_clean_name = '' or char_length(v_clean_name) > 40 then raise exception 'name_required'; end if;
  if v_clean_full is not null and char_length(v_clean_full) > 80 then raise exception 'bad_full_name'; end if;
  if p_slug is null or p_slug !~ '^[a-z0-9-]+$' then raise exception 'bad_slug'; end if;
  if (p_color_light is not null and p_color_light !~ '^#[0-9a-fA-F]{6}$')
     or (p_color_dark is not null and p_color_dark !~ '^#[0-9a-fA-F]{6}$') then raise exception 'bad_color'; end if;
  if p_visuals is not null and jsonb_typeof(p_visuals) <> 'object' then raise exception 'bad_visuals'; end if;

  foreach v_g in array coalesce(p_grades, array[]::smallint[]) loop
    if not exists (
      select 1 from public.subjects where grade_id = v_g and school_id is null and slug = p_slug
    ) then
      select count(*) into v_cnt
        from public.subjects
       where grade_id = v_g and school_id is null;
      if v_cnt >= 23 then
        raise exception 'subject_limit_reached';
      end if;
    end if;
  end loop;

  insert into public.subjects (grade_id, name, full_name, slug, sort, color_light, color_dark, visuals)
  select g.id, v_clean_name, v_clean_full, p_slug,
         coalesce((select max(sort) from public.subjects), 0) + 1,
         p_color_light, p_color_dark, p_visuals
    from public.grades g
   where g.id = any (p_grades)
  on conflict do nothing;

  get diagnostics v_n = row_count;
  return v_n;
end $$;

create function public.school_create_subject(
  p_school uuid,
  p_name text,
  p_slug text,
  p_grades smallint[] default array[10, 11, 12]::smallint[],
  p_color_light text default null,
  p_color_dark text default null,
  p_full_name text default null,
  p_visuals jsonb default null
) returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_n int;
  v_g smallint;
  v_cnt int;
  v_clean_name text;
  v_clean_full text;
begin
  if not (public.is_admin() or public.is_school_manager(p_school)) then raise exception 'forbidden'; end if;
  v_clean_name := btrim(coalesce(p_name, ''));
  v_clean_full := nullif(btrim(coalesce(p_full_name, '')), '');
  if v_clean_name = '' or char_length(v_clean_name) > 40 then raise exception 'name_required'; end if;
  if v_clean_full is not null and char_length(v_clean_full) > 80 then raise exception 'bad_full_name'; end if;
  if p_slug is null or p_slug !~ '^[a-z0-9-]+$' then raise exception 'bad_slug'; end if;
  if (p_color_light is not null and p_color_light !~ '^#[0-9a-fA-F]{6}$')
     or (p_color_dark is not null and p_color_dark !~ '^#[0-9a-fA-F]{6}$') then raise exception 'bad_color'; end if;
  if p_visuals is not null and jsonb_typeof(p_visuals) <> 'object' then raise exception 'bad_visuals'; end if;

  foreach v_g in array coalesce(p_grades, array[]::smallint[]) loop
    if not exists (
      select 1 from public.subjects where grade_id = v_g and school_id = p_school and slug = p_slug
    ) then
      select count(*) into v_cnt
        from public.subjects
       where grade_id = v_g
         and ((school_id is null and not is_hidden) or school_id = p_school);
      if v_cnt >= 23 then
        raise exception 'subject_limit_reached';
      end if;
    end if;
  end loop;

  insert into public.subjects (grade_id, name, full_name, slug, sort, school_id, color_light, color_dark, visuals)
  select g.id, v_clean_name, v_clean_full, p_slug,
         coalesce((select max(sort) from public.subjects), 0) + 1,
         p_school, p_color_light, p_color_dark, p_visuals
    from public.grades g
   where g.id = any (p_grades)
  on conflict do nothing;

  get diagnostics v_n = row_count;
  return v_n;
end $$;

create function public.update_subject_style(
  p_subject uuid,
  p_color_light text,
  p_color_dark text
) returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if not exists (select 1 from public.subjects where id = p_subject) then raise exception 'not_found'; end if;
  if not public._can_edit_subject(p_subject) then raise exception 'forbidden'; end if;
  if (p_color_light is not null and p_color_light !~ '^#[0-9a-fA-F]{6}$')
     or (p_color_dark is not null and p_color_dark !~ '^#[0-9a-fA-F]{6}$') then raise exception 'bad_color'; end if;
  update public.subjects
     set color_light = p_color_light,
         color_dark = p_color_dark
   where id = p_subject;
end $$;

create function public.update_subject_meta(
  p_subject uuid,
  p_name text,
  p_full_name text default null,
  p_visuals jsonb default null,
  p_update_visuals boolean default false
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_clean_name text;
  v_clean_full text;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if not exists (select 1 from public.subjects where id = p_subject) then raise exception 'not_found'; end if;
  if not public._can_edit_subject(p_subject) then raise exception 'forbidden'; end if;
  v_clean_name := btrim(coalesce(p_name, ''));
  v_clean_full := nullif(btrim(coalesce(p_full_name, '')), '');
  if v_clean_name = '' or char_length(v_clean_name) > 40 then raise exception 'name_required'; end if;
  if v_clean_full is not null and char_length(v_clean_full) > 80 then raise exception 'bad_full_name'; end if;
  if p_update_visuals and p_visuals is not null and jsonb_typeof(p_visuals) <> 'object' then
    raise exception 'bad_visuals';
  end if;

  update public.subjects
     set name = v_clean_name,
         full_name = v_clean_full,
         visuals = case when p_update_visuals then p_visuals else visuals end
   where id = p_subject;
end $$;

grant execute on function public.admin_create_subject(text, text, smallint[], text, text, text, jsonb) to authenticated;
grant execute on function public.school_create_subject(uuid, text, text, smallint[], text, text, text, jsonb) to authenticated;
grant execute on function public.update_subject_style(uuid, text, text) to authenticated;
grant execute on function public.update_subject_meta(uuid, text, text, jsonb, boolean) to authenticated;
