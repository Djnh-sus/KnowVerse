-- 06l: Chuyển 100% màu & visuals 5 môn gốc sang DB; tự động nhân bản môn chung về từng Trường
--      khi tạo trường mới + backfill trường hiện có (remap dữ liệu liên quan), để mọi thao tác
--      thêm / sửa / ẩn / xóa môn của Trường được cô lập hoàn toàn khỏi phạm vi Chung.

-- 1. Điền màu & visuals mặc định cho 5 môn chung hiện có (nếu đang null)
update public.subjects
   set color_light = coalesce(color_light, '#7dd3fc'),
       color_dark  = coalesce(color_dark,  '#0284c7'),
       visuals     = coalesce(visuals, jsonb_build_object(
         'card_icon', 'integral',
         'deco', jsonb_build_array('integral', 'triangle', 'pi', 'parabola', 'sigma', 'compass'),
         'satellites', jsonb_build_array('∫ f(x)dx', 'π ≈ 3.14', '∑ aₙ', 'f''(x) = 0', 'z = a + bi', 'log₂(x)', 'Oxyz', 'lim x→∞')
       ))
 where school_id is null and slug = 'toan';

update public.subjects
   set color_light = coalesce(color_light, '#c084fc'),
       color_dark  = coalesce(color_dark,  '#7c3aed'),
       visuals     = coalesce(visuals, jsonb_build_object(
         'card_icon', 'atom',
         'deco', jsonb_build_array('atom', 'wave', 'bolt', 'magnet', 'lens', 'pendulum'),
         'satellites', jsonb_build_array('E = mc²', 'Φ = B·S·cosα', 'λ = v / f', '⚛', 'pV = nRT', 'F = qvB', 'ΔU = A + Q', 'ω = 2πf')
       ))
 where school_id is null and slug = 'ly';

update public.subjects
   set color_light = coalesce(color_light, '#fbbf24'),
       color_dark  = coalesce(color_dark,  '#f59e0b'),
       visuals     = coalesce(visuals, jsonb_build_object(
         'card_icon', 'flask',
         'deco', jsonb_build_array('benzene', 'flask', 'molecule', 'tube', 'bubbles', 'water'),
         'satellites', jsonb_build_array('H₂SO₄', 'C₆H₆', 'pH = -lg[H⁺]', '⬢', 'R-COO-R''', '⇄ Kc', 'Fe³⁺ + 3e', 'ΔH°₂₉₈')
       ))
 where school_id is null and slug = 'hoa';

update public.subjects
   set color_light = coalesce(color_light, '#34d399'),
       color_dark  = coalesce(color_dark,  '#10b981'),
       visuals     = coalesce(visuals, jsonb_build_object(
         'card_icon', 'dna',
         'deco', jsonb_build_array('dna', 'leaf', 'cell', 'microscope', 'chromosome', 'pulse'),
         'satellites', jsonb_build_array('DNA ⇋ RNA', 'ATP ⚡', 'AaBb × aabb', '🧬', 'mARN → Chuỗi', '2n = 46', 'p²+2pq+q²=1', 'Operon Lac')
       ))
 where school_id is null and slug = 'sinh';

update public.subjects
   set color_light = coalesce(color_light, '#f472b6'),
       color_dark  = coalesce(color_dark,  '#db2777'),
       visuals     = coalesce(visuals, jsonb_build_object(
         'card_icon', 'code',
         'deco', jsonb_build_array('code', 'chip', 'database', 'terminal', 'wifi', 'gear'),
         'satellites', jsonb_build_array('</>', 'O(n log n)', '{ JSON }', '010110', 'SELECT *', 'AI / ML', 'TCP/IP', 'fn(x) => y')
       ))
 where school_id is null and slug = 'tin';

-- 2. Index hỗ trợ truy vấn môn riêng theo trường & khối
create index if not exists subjects_school_grade_idx
  on public.subjects (school_id, grade_id, sort)
  where school_id is not null;

-- 3. Hàm nội bộ nhân bản toàn bộ môn chung (chưa ẩn) sang 1 trường, tôn trọng trần 23 môn/khối
create or replace function public._clone_common_subjects_to_school(p_school uuid)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rec record;
  v_cnt int;
  v_inserted int := 0;
begin
  if p_school is null then
    return 0;
  end if;

  for v_rec in
    select grade_id, name, full_name, slug, sort, color_light, color_dark, visuals
      from public.subjects
     where school_id is null
       and not is_hidden
     order by grade_id, sort, created_at
  loop
    if exists (
      select 1
        from public.subjects
       where school_id = p_school
         and grade_id = v_rec.grade_id
         and slug = v_rec.slug
    ) then
      continue;
    end if;

    select count(*) into v_cnt
      from public.subjects
     where school_id = p_school
       and grade_id = v_rec.grade_id;
    if v_cnt >= 23 then
      continue;
    end if;

    insert into public.subjects (
      grade_id, name, full_name, slug, sort, school_id, color_light, color_dark, visuals
    )
    values (
      v_rec.grade_id, v_rec.name, v_rec.full_name, v_rec.slug, v_rec.sort,
      p_school, v_rec.color_light, v_rec.color_dark, v_rec.visuals
    )
    on conflict do nothing;

    if found then
      v_inserted := v_inserted + 1;
    end if;
  end loop;

  return v_inserted;
end $$;

-- 4. Trigger tự động nhân bản môn chung ngay khi tạo Trường mới
create or replace function public._trg_clone_subjects_on_school_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public._clone_common_subjects_to_school(new.id);
  return new;
end $$;

drop trigger if exists trg_schools_clone_common_subjects on public.schools;
create trigger trg_schools_clone_common_subjects
  after insert on public.schools
  for each row
  execute function public._trg_clone_subjects_on_school_insert();

-- 5. RPC cho Admin / QL Trường lấy thêm các môn Chung mới về Trường
create or replace function public.school_sync_common_subjects(p_school uuid)
returns int
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if not (public.is_admin() or public.is_school_manager(p_school)) then raise exception 'forbidden'; end if;
  return public._clone_common_subjects_to_school(p_school);
end $$;

-- 6. Cập nhật school_create_subject: chỉ đếm trần 23 môn/khối trong chính trường đó (không cộng đúp môn chung)
create or replace function public.school_create_subject(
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
       where grade_id = v_g and school_id = p_school;
      if v_cnt >= 23 then
        raise exception 'subject_limit_reached';
      end if;
    end if;
  end loop;

  insert into public.subjects (grade_id, name, full_name, slug, sort, school_id, color_light, color_dark, visuals)
  select g.id, v_clean_name, v_clean_full, p_slug,
         coalesce((select max(sort) from public.subjects where school_id = p_school), 0) + 1,
         p_school, p_color_light, p_color_dark, p_visuals
    from public.grades g
   where g.id = any (p_grades)
  on conflict do nothing;

  get diagnostics v_n = row_count;
  return v_n;
end $$;

revoke all on function public._clone_common_subjects_to_school(uuid) from public, anon, authenticated;
revoke all on function public._trg_clone_subjects_on_school_insert() from public, anon, authenticated;
revoke all on function public.school_sync_common_subjects(uuid) from public, anon, authenticated;
grant execute on function public.school_sync_common_subjects(uuid) to authenticated;
grant execute on function public.school_create_subject(uuid, text, text, smallint[], text, text, text, jsonb) to authenticated;

-- 7. Backfill an toàn cho toàn bộ trường đã tồn tại + remap subject_id ở bảng con thuộc trường
do $$
declare
  v_sc record;
begin
  for v_sc in select id from public.schools loop
    perform public._clone_common_subjects_to_school(v_sc.id);

    -- Remap lessons riêng của trường
    update public.lessons l
       set subject_id = s_new.id
      from public.subjects s_old
      join public.subjects s_new
        on s_new.school_id = v_sc.id
       and s_new.grade_id = s_old.grade_id
       and s_new.slug = s_old.slug
     where l.school_id = v_sc.id
       and l.subject_id = s_old.id
       and s_old.school_id is null
       and not exists (
         select 1 from public.lessons lx
          where lx.subject_id = s_new.id
            and lx.school_id = v_sc.id
            and lx.slug = l.slug
            and lx.id <> l.id
       );

    -- Remap contributions thuộc phạm vi trường hoặc lớp của trường
    update public.contributions c
       set subject_id = s_new.id
      from public.subjects s_old
      join public.subjects s_new
        on s_new.school_id = v_sc.id
       and s_new.grade_id = s_old.grade_id
       and s_new.slug = s_old.slug
     where c.subject_id = s_old.id
       and s_old.school_id is null
       and (
         c.school_id = v_sc.id
         or c.class_id in (select id from public.classes where school_id = v_sc.id)
       );

    -- Remap class_posts thuộc lớp của trường
    update public.class_posts cp
       set subject_id = s_new.id
      from public.classes cl,
           public.subjects s_old
      join public.subjects s_new
        on s_new.school_id = v_sc.id
       and s_new.grade_id = s_old.grade_id
       and s_new.slug = s_old.slug
     where cp.class_id = cl.id
       and cl.school_id = v_sc.id
       and cp.subject_id = s_old.id
       and s_old.school_id is null;

    -- Remap school_subject_teachers của trường
    update public.school_subject_teachers sst
       set subject_id = s_new.id
      from public.subjects s_old
      join public.subjects s_new
        on s_new.school_id = v_sc.id
       and s_new.grade_id = s_old.grade_id
       and s_new.slug = s_old.slug
     where sst.school_id = v_sc.id
       and sst.subject_id = s_old.id
       and s_old.school_id is null
       and not exists (
         select 1 from public.school_subject_teachers x
          where x.school_id = v_sc.id
            and x.subject_id = s_new.id
            and x.teacher_id = sst.teacher_id
       );

    -- Remap class_subject_teachers của các lớp thuộc trường
    update public.class_subject_teachers cst
       set subject_id = s_new.id
      from public.classes cl,
           public.subjects s_old
      join public.subjects s_new
        on s_new.school_id = v_sc.id
       and s_new.grade_id = s_old.grade_id
       and s_new.slug = s_old.slug
     where cst.class_id = cl.id
       and cl.school_id = v_sc.id
       and cst.subject_id = s_old.id
       and s_old.school_id is null
       and not exists (
         select 1 from public.class_subject_teachers x
          where x.class_id = cst.class_id
            and x.subject_id = s_new.id
            and x.teacher_id = cst.teacher_id
       );

    -- Đồng bộ subject_id trên quiz_attempts khớp bài đóng góp đã remap
    update public.quiz_attempts qa
       set subject_id = c.subject_id
      from public.contributions c
     where qa.contribution_id = c.id
       and c.subject_id is not null
       and qa.subject_id is distinct from c.subject_id;
  end loop;
end $$;
