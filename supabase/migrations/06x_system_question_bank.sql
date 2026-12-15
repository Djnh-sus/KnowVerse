-- =====================================================================
-- 06x: Ngân hàng đề hệ thống (System Question Bank) & Chống trùng 3 tầng
-- Chạy SAU 06w_class_post_rls_and_kind_fixes.sql.
-- Idempotent (an toàn để chạy lại), tương thích ngược 100% với bảng/RPC cũ.
-- Giữ nguyên pool_questions, pool_subject_questions, list_subject_question_bank.
-- =====================================================================

-- ---------- 1. Bảng mới: system_bank_sets, system_bank_set_lessons, system_bank_questions ----------

create table if not exists public.system_bank_sets (
  id             uuid primary key default gen_random_uuid(),
  subject_id     uuid not null references public.subjects(id) on delete restrict,
  title          text not null check (char_length(btrim(title)) between 1 and 200),
  description    text not null default '' check (char_length(description) <= 1000),
  tag_mode       text not null check (tag_mode in ('lessons', 'lesson_range', 'exam_period')),
  exam_period    text null check (
                   exam_period is null
                   or exam_period in ('mid_hk1', 'final_hk1', 'mid_hk2', 'final_hk2', 'chapter_review', 'comprehensive')
                 ),
  lesson_from_id uuid null references public.lessons(id) on delete restrict,
  lesson_to_id   uuid null references public.lessons(id) on delete restrict,
  state          text not null default 'active' check (state in ('active', 'deleted')),
  created_by     uuid null references public.profiles(id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint system_bank_sets_tag_consistency_check check (
    state = 'deleted'
    or (tag_mode = 'exam_period' and exam_period is not null)
    or (tag_mode = 'lesson_range' and lesson_from_id is not null and lesson_to_id is not null)
    or (tag_mode = 'lessons')
  )
);

create index if not exists idx_sys_bank_sets_subject_active
  on public.system_bank_sets (subject_id, created_at desc)
  where state = 'active';

create index if not exists idx_sys_bank_sets_period
  on public.system_bank_sets (subject_id, exam_period)
  where state = 'active' and exam_period is not null;

create index if not exists idx_sys_bank_sets_range
  on public.system_bank_sets (subject_id, lesson_from_id, lesson_to_id)
  where state = 'active' and tag_mode = 'lesson_range';

create table if not exists public.system_bank_set_lessons (
  set_id    uuid not null references public.system_bank_sets(id) on delete cascade,
  lesson_id uuid not null references public.lessons(id) on delete cascade,
  primary key (set_id, lesson_id)
);

create index if not exists idx_sys_bank_set_lessons_lesson
  on public.system_bank_set_lessons (lesson_id, set_id);

create table if not exists public.system_bank_questions (
  id                 uuid primary key default gen_random_uuid(),
  set_id             uuid not null references public.system_bank_sets(id) on delete cascade,
  question_key       uuid not null default gen_random_uuid(),
  position           int not null check (position >= 1),
  qtype              public.question_type not null,
  content            jsonb not null,
  options            jsonb,
  answer             jsonb not null,
  explain            jsonb,
  no_shuffle         boolean not null default false,
  lesson_id          uuid null references public.lessons(id) on delete set null,
  content_hash       text,
  canonical_hash     text,
  math_skeleton_hash text,
  dedupe_cluster_id  uuid,
  variant_cluster_id uuid,
  valid              boolean not null default false,
  hidden             boolean not null default false,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (set_id, question_key),
  unique (set_id, position)
);

create index if not exists idx_sys_bank_q_set_active
  on public.system_bank_questions (set_id, position)
  where valid and not hidden;

create index if not exists idx_sys_bank_q_key
  on public.system_bank_questions (question_key);

create index if not exists idx_sys_bank_q_canonical
  on public.system_bank_questions (canonical_hash)
  where canonical_hash is not null;

create index if not exists idx_sys_bank_q_dedupe
  on public.system_bank_questions (dedupe_cluster_id)
  where dedupe_cluster_id is not null;

create index if not exists idx_sys_bank_q_variant
  on public.system_bank_questions (variant_cluster_id)
  where variant_cluster_id is not null;

create index if not exists idx_sys_bank_q_lesson
  on public.system_bank_questions (lesson_id)
  where lesson_id is not null;

drop trigger if exists trg_sys_bank_questions_valid on public.system_bank_questions;
create trigger trg_sys_bank_questions_valid
  before insert or update of qtype, content, options, answer on public.system_bank_questions
  for each row execute function public.questions_set_valid();

-- ---------- 2. RLS & phân quyền trực tiếp trên 3 bảng mới ----------

alter table public.system_bank_sets        enable row level security;
alter table public.system_bank_set_lessons enable row level security;
alter table public.system_bank_questions   enable row level security;

drop policy if exists sys_bank_sets_select on public.system_bank_sets;
create policy sys_bank_sets_select on public.system_bank_sets
  for select to authenticated
  using (state = 'active' or (select public.is_admin()));

drop policy if exists sys_bank_set_lessons_select on public.system_bank_set_lessons;
create policy sys_bank_set_lessons_select on public.system_bank_set_lessons
  for select to authenticated
  using (
    (select public.is_admin())
    or exists (
      select 1
        from public.system_bank_sets s
       where s.id = system_bank_set_lessons.set_id
         and s.state = 'active'
    )
  );

drop policy if exists sys_bank_questions_select on public.system_bank_questions;
create policy sys_bank_questions_select on public.system_bank_questions
  for select to authenticated
  using (
    (select public.is_admin())
    or (
      valid
      and not hidden
      and exists (
        select 1
          from public.system_bank_sets s
         where s.id = system_bank_questions.set_id
           and s.state = 'active'
      )
    )
  );

revoke all on public.system_bank_sets, public.system_bank_set_lessons, public.system_bank_questions
  from public, anon, authenticated;
grant select on public.system_bank_sets, public.system_bank_set_lessons, public.system_bank_questions
  to authenticated;

-- ---------- 3. Điều chỉnh tương thích ngược trên các bảng hiện có ----------

-- 3a. quiz_attempts: mở rộng source CHECK ('set', 'pool', 'system_bank') + cột meta jsonb tùy chọn
alter table public.quiz_attempts
  add column if not exists meta jsonb null;

do $$
declare
  v_con name;
begin
  for v_con in
    select c.conname
      from pg_constraint c
     where c.conrelid = 'public.quiz_attempts'::regclass
       and c.contype = 'c'
       and (
         pg_get_constraintdef(c.oid) ~* '\ysource\y'
         or c.conname = 'quiz_attempts_source_check'
       )
  loop
    execute format('alter table public.quiz_attempts drop constraint if exists %I', v_con);
  end loop;
end $$;

alter table public.quiz_attempts
  add constraint quiz_attempts_source_check
  check (source in ('set', 'pool', 'system_bank'));

-- 3b. attempt_answers: thêm system_question_id, đổi PK sang (attempt_id, position), nới question_id nullable, CHECK 1-trong-2
alter table public.attempt_answers
  add column if not exists system_question_id uuid null references public.system_bank_questions(id) on delete cascade;

do $$
declare
  v_pk_name name;
  v_pk_cols text[];
begin
  select c.conname, array_agg(a.attname::text order by u.ord)
    into v_pk_name, v_pk_cols
    from pg_constraint c
    join unnest(c.conkey) with ordinality as u(attnum, ord) on true
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = u.attnum
   where c.conrelid = 'public.attempt_answers'::regclass
     and c.contype = 'p'
   group by c.conname;

  if v_pk_name is not null and v_pk_cols is distinct from array['attempt_id', 'position'] then
    execute format('alter table public.attempt_answers drop constraint %I', v_pk_name);
    v_pk_name := null;
  end if;

  -- Gỡ NOT NULL sau khi đã gỡ PK cũ (nếu PK cũ chứa question_id)
  alter table public.attempt_answers
    alter column question_id drop not null;

  if v_pk_name is null then
    alter table public.attempt_answers
      add constraint attempt_answers_pkey primary key (attempt_id, position);
  end if;
end $$;

do $$
declare
  v_con name;
begin
  for v_con in
    select c.conname
      from pg_constraint c
     where c.conrelid = 'public.attempt_answers'::regclass
       and c.contype = 'c'
       and (
         pg_get_constraintdef(c.oid) ~* '\ysystem_question_id\y'
         or c.conname = 'attempt_answers_target_check'
       )
  loop
    execute format('alter table public.attempt_answers drop constraint if exists %I', v_con);
  end loop;
end $$;

alter table public.attempt_answers
  add constraint attempt_answers_target_check
  check ((question_id is not null)::int + (system_question_id is not null)::int = 1);

create unique index if not exists idx_attempt_answers_attempt_q_uidx
  on public.attempt_answers (attempt_id, question_id)
  where question_id is not null;

create unique index if not exists idx_attempt_answers_attempt_sysq_uidx
  on public.attempt_answers (attempt_id, system_question_id)
  where system_question_id is not null;

create index if not exists idx_attempt_answers_sysq_idx
  on public.attempt_answers (system_question_id)
  where system_question_id is not null;

-- 3c. reports: thêm system_question_id & mở rộng ràng buộc mục tiêu báo lỗi
alter table public.reports
  add column if not exists system_question_id uuid null references public.system_bank_questions(id) on delete cascade;

do $$
declare
  v_con name;
begin
  for v_con in
    select c.conname
      from pg_constraint c
     where c.conrelid = 'public.reports'::regclass
       and c.contype = 'c'
       and (
         pg_get_constraintdef(c.oid) ~* '\yquestion_id\y'
         or pg_get_constraintdef(c.oid) ~* '\ycontribution_id\y'
         or pg_get_constraintdef(c.oid) ~* '\ysystem_question_id\y'
         or c.conname = 'reports_target_check'
       )
  loop
    execute format('alter table public.reports drop constraint if exists %I', v_con);
  end loop;
end $$;

alter table public.reports
  add constraint reports_target_check
  check (
    (question_id is not null)::int
    + (contribution_id is not null)::int
    + (system_question_id is not null)::int = 1
  );

create index if not exists idx_reports_system_question_idx
  on public.reports (system_question_id)
  where system_question_id is not null;

-- 3d. questions: thêm cột nullable hỗ trợ lọc trùng chéo trong Ôn câu sai
alter table public.questions
  add column if not exists canonical_hash text,
  add column if not exists dedupe_cluster_id uuid;

create index if not exists idx_questions_canonical_hash
  on public.questions (canonical_hash)
  where canonical_hash is not null;

create index if not exists idx_questions_dedupe_cluster
  on public.questions (dedupe_cluster_id)
  where dedupe_cluster_id is not null;

-- ---------- 4. Helper quy đổi môn học về môn chuẩn hệ thống ----------

create or replace function public._resolve_system_subject_id(p_subject uuid)
returns uuid
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_sub record;
  v_sys_id uuid;
begin
  if p_subject is null then
    return null;
  end if;

  select s.id, s.grade_id, s.slug, s.school_id
    into v_sub
    from public.subjects s
   where s.id = p_subject;

  if not found then
    return null;
  end if;

  if v_sub.school_id is null then
    return v_sub.id;
  end if;

  select s.id
    into v_sys_id
    from public.subjects s
   where s.school_id is null
     and s.grade_id = v_sub.grade_id
     and s.slug = v_sub.slug
   limit 1;

  return v_sys_id;
end $$;

-- ---------- 5. Admin RPCs (khóa public.is_admin()) ----------

create or replace function public.admin_list_system_bank_summary()
returns table (
  subject_id uuid,
  grade_id smallint,
  slug text,
  name text,
  full_name text,
  set_count bigint,
  question_count bigint,
  valid_question_count bigint,
  clustered_question_count bigint,
  last_updated_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if not public.is_admin() then raise exception 'forbidden'; end if;

  return query
  select
    s.id as subject_id,
    s.grade_id,
    s.slug,
    s.name,
    coalesce(s.full_name, s.name) as full_name,
    count(distinct bs.id)::bigint as set_count,
    count(q.id)::bigint as question_count,
    count(q.id) filter (where q.valid and not q.hidden)::bigint as valid_question_count,
    count(q.id) filter (where q.dedupe_cluster_id is not null or q.canonical_hash is not null)::bigint as clustered_question_count,
    max(bs.updated_at) as last_updated_at
  from public.subjects s
  left join public.system_bank_sets bs
    on bs.subject_id = s.id
   and bs.state = 'active'
  left join public.system_bank_questions q
    on q.set_id = bs.id
  where s.school_id is null
  group by s.id, s.grade_id, s.slug, s.name, s.full_name, s.sort
  order by s.grade_id asc, s.sort asc, s.name asc;
end $$;

create or replace function public.admin_list_system_bank_sets(p_subject uuid)
returns table (
  id uuid,
  subject_id uuid,
  title text,
  description text,
  tag_mode text,
  exam_period text,
  lesson_from_id uuid,
  lesson_from_title text,
  lesson_from_sort int,
  lesson_to_id uuid,
  lesson_to_title text,
  lesson_to_sort int,
  lessons jsonb,
  lesson_ids uuid[],
  question_count bigint,
  valid_count bigint,
  invalid_count bigint,
  mcq_count bigint,
  tf_count bigint,
  short_count bigint,
  dedupe_cluster_count bigint,
  created_at timestamptz,
  updated_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if not public.is_admin() then raise exception 'forbidden'; end if;

  return query
  select
    bs.id,
    bs.subject_id,
    bs.title,
    bs.description,
    bs.tag_mode,
    bs.exam_period,
    bs.lesson_from_id,
    lf.title as lesson_from_title,
    lf.sort as lesson_from_sort,
    bs.lesson_to_id,
    lt.title as lesson_to_title,
    lt.sort as lesson_to_sort,
    coalesce(ls.lessons_json, '[]'::jsonb) as lessons,
    coalesce(ls.lesson_ids_arr, array[]::uuid[]) as lesson_ids,
    coalesce(qs.total_cnt, 0)::bigint as question_count,
    coalesce(qs.valid_cnt, 0)::bigint as valid_count,
    coalesce(qs.invalid_cnt, 0)::bigint as invalid_count,
    coalesce(qs.mcq_cnt, 0)::bigint as mcq_count,
    coalesce(qs.tf_cnt, 0)::bigint as tf_count,
    coalesce(qs.short_cnt, 0)::bigint as short_count,
    coalesce(qs.cluster_cnt, 0)::bigint as dedupe_cluster_count,
    bs.created_at,
    bs.updated_at
  from public.system_bank_sets bs
  left join public.lessons lf on lf.id = bs.lesson_from_id
  left join public.lessons lt on lt.id = bs.lesson_to_id
  left join lateral (
    select
      jsonb_agg(
        jsonb_build_object('id', l.id, 'title', l.title, 'sort', l.sort)
        order by l.sort asc, l.title asc
      ) as lessons_json,
      array_agg(l.id order by l.sort asc, l.title asc) as lesson_ids_arr
    from public.system_bank_set_lessons bsl
    join public.lessons l on l.id = bsl.lesson_id
    where bsl.set_id = bs.id
  ) ls on true
  left join lateral (
    select
      count(*) as total_cnt,
      count(*) filter (where q.valid and not q.hidden) as valid_cnt,
      count(*) filter (where not q.valid) as invalid_cnt,
      count(*) filter (where q.qtype = 'mcq' and q.valid and not q.hidden) as mcq_cnt,
      count(*) filter (where q.qtype = 'tf' and q.valid and not q.hidden) as tf_cnt,
      count(*) filter (where q.qtype = 'short' and q.valid and not q.hidden) as short_cnt,
      count(distinct q.dedupe_cluster_id) filter (where q.dedupe_cluster_id is not null) as cluster_cnt
    from public.system_bank_questions q
    where q.set_id = bs.id
  ) qs on true
  where bs.subject_id = p_subject
    and bs.state = 'active'
  order by bs.created_at desc;
end $$;

create or replace function public.admin_get_system_bank_set(p_set uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_set jsonb;
  v_questions jsonb;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if not public.is_admin() then raise exception 'forbidden'; end if;

  select jsonb_build_object(
           'id', bs.id,
           'subject_id', bs.subject_id,
           'title', bs.title,
           'description', bs.description,
           'tag_mode', bs.tag_mode,
           'exam_period', bs.exam_period,
           'lesson_from_id', bs.lesson_from_id,
           'lesson_from_title', lf.title,
           'lesson_from_sort', lf.sort,
           'lesson_to_id', bs.lesson_to_id,
           'lesson_to_title', lt.title,
           'lesson_to_sort', lt.sort,
           'lessons', coalesce(ls.lessons_json, '[]'::jsonb),
           'lesson_ids', coalesce(to_jsonb(ls.lesson_ids_arr), '[]'::jsonb),
           'state', bs.state,
           'created_at', bs.created_at,
           'updated_at', bs.updated_at
         )
    into v_set
    from public.system_bank_sets bs
    left join public.lessons lf on lf.id = bs.lesson_from_id
    left join public.lessons lt on lt.id = bs.lesson_to_id
    left join lateral (
      select
        jsonb_agg(
          jsonb_build_object('id', l.id, 'title', l.title, 'sort', l.sort)
          order by l.sort asc, l.title asc
        ) as lessons_json,
        array_agg(l.id order by l.sort asc, l.title asc) as lesson_ids_arr
      from public.system_bank_set_lessons bsl
      join public.lessons l on l.id = bsl.lesson_id
      where bsl.set_id = bs.id
    ) ls on true
   where bs.id = p_set;

  if v_set is null then
    raise exception 'not_found';
  end if;

  select coalesce(jsonb_agg(
           jsonb_build_object(
             'id', q.id,
             'set_id', q.set_id,
             'question_key', q.question_key,
             'position', q.position,
             'qtype', q.qtype,
             'content', q.content,
             'options', q.options,
             'answer', q.answer,
             'explain', q.explain,
             'no_shuffle', q.no_shuffle,
             'lesson_id', q.lesson_id,
             'content_hash', q.content_hash,
             'canonical_hash', q.canonical_hash,
             'math_skeleton_hash', q.math_skeleton_hash,
             'dedupe_cluster_id', q.dedupe_cluster_id,
             'variant_cluster_id', q.variant_cluster_id,
             'valid', q.valid,
             'hidden', q.hidden,
             'question_source', 'system_bank'
           ) order by q.position asc
         ), '[]'::jsonb)
    into v_questions
    from public.system_bank_questions q
   where q.set_id = p_set;

  return jsonb_build_object(
    'set', v_set,
    'questions', v_questions
  );
end $$;

create or replace function public.admin_save_system_bank_set(
  p_set uuid,
  p_subject uuid,
  p_title text,
  p_description text,
  p_tag_mode text,
  p_lesson_ids uuid[],
  p_lesson_from uuid,
  p_lesson_to uuid,
  p_exam_period text,
  p_questions jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_sub_school uuid;
  v_title text;
  v_desc text;
  v_tag_mode text;
  v_exam_period text;
  v_lesson_ids uuid[] := array[]::uuid[];
  v_from uuid := null;
  v_to uuid := null;
  v_from_sort int;
  v_to_sort int;
  v_swap uuid;
  v_valid_lesson_cnt int;
  v_set_id uuid;
  v_q_count int;
  v_item record;
  v_raw_key text;
  v_qkey uuid;
  v_seen_keys uuid[] := array[]::uuid[];
  v_raw_dedupe text;
  v_dedupe_id uuid;
  v_raw_variant text;
  v_variant_id uuid;
  v_raw_lesson text;
  v_q_lesson uuid;
  v_total int;
  v_valid int;
  v_invalid int;
  v_saved_questions jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if not public.is_admin() then raise exception 'forbidden'; end if;

  select s.school_id into v_sub_school from public.subjects s where s.id = p_subject;
  if not found then raise exception 'not_found'; end if;
  if v_sub_school is not null then raise exception 'system_subject_required'; end if;

  v_title := btrim(coalesce(p_title, ''));
  if char_length(v_title) < 1 or char_length(v_title) > 200 then
    raise exception 'bad_title';
  end if;

  v_desc := coalesce(p_description, '');
  if char_length(v_desc) > 1000 then
    raise exception 'bad_description';
  end if;

  v_tag_mode := btrim(coalesce(p_tag_mode, ''));
  if v_tag_mode not in ('lessons', 'lesson_range', 'exam_period') then
    raise exception 'bad_tag_mode';
  end if;

  v_exam_period := nullif(btrim(coalesce(p_exam_period, '')), '');
  if v_exam_period is not null
     and v_exam_period not in ('mid_hk1', 'final_hk1', 'mid_hk2', 'final_hk2', 'chapter_review', 'comprehensive') then
    raise exception 'bad_exam_period';
  end if;

  if v_tag_mode = 'lessons' then
    select coalesce(array_agg(distinct x), array[]::uuid[])
      into v_lesson_ids
      from unnest(coalesce(p_lesson_ids, array[]::uuid[])) as x
     where x is not null;

    if coalesce(array_length(v_lesson_ids, 1), 0) < 1 then
      raise exception 'tags_required';
    end if;

    select count(*)
      into v_valid_lesson_cnt
      from public.lessons l
     where l.id = any(v_lesson_ids)
       and l.subject_id = p_subject
       and l.school_id is null;

    if v_valid_lesson_cnt <> array_length(v_lesson_ids, 1) then
      raise exception 'invalid_lesson';
    end if;
    v_from := null;
    v_to := null;
  elsif v_tag_mode = 'lesson_range' then
    if p_lesson_from is null or p_lesson_to is null then
      raise exception 'tags_required';
    end if;

    select l.sort into v_from_sort
      from public.lessons l
     where l.id = p_lesson_from and l.subject_id = p_subject and l.school_id is null;
    if not found then raise exception 'invalid_lesson'; end if;

    select l.sort into v_to_sort
      from public.lessons l
     where l.id = p_lesson_to and l.subject_id = p_subject and l.school_id is null;
    if not found then raise exception 'invalid_lesson'; end if;

    v_from := p_lesson_from;
    v_to := p_lesson_to;
    if v_from_sort > v_to_sort then
      v_swap := v_from;
      v_from := v_to;
      v_to := v_swap;
    end if;
    v_lesson_ids := array[]::uuid[];
  else
    -- exam_period
    if v_exam_period is null then
      raise exception 'tags_required';
    end if;
    v_from := null;
    v_to := null;
    v_lesson_ids := array[]::uuid[];
  end if;

  if p_questions is null or jsonb_typeof(p_questions) <> 'array' then
    raise exception 'bad_questions';
  end if;
  v_q_count := jsonb_array_length(p_questions);
  if v_q_count < 1 then
    raise exception 'empty_questions';
  end if;
  if v_q_count > 1000 then
    raise exception 'too_many_questions';
  end if;

  if p_set is null then
    insert into public.system_bank_sets (
      subject_id, title, description, tag_mode, exam_period,
      lesson_from_id, lesson_to_id, state, created_by
    )
    values (
      p_subject, v_title, v_desc, v_tag_mode, v_exam_period,
      v_from, v_to, 'active', v_uid
    )
    returning id into v_set_id;
  else
    update public.system_bank_sets
       set subject_id     = p_subject,
           title          = v_title,
           description    = v_desc,
           tag_mode       = v_tag_mode,
           exam_period    = v_exam_period,
           lesson_from_id = v_from,
           lesson_to_id   = v_to,
           updated_at     = now()
     where id = p_set
       and state = 'active'
    returning id into v_set_id;

    if v_set_id is null then
      raise exception 'not_found';
    end if;
  end if;

  -- Đồng bộ bảng nối system_bank_set_lessons
  delete from public.system_bank_set_lessons where set_id = v_set_id;
  if v_tag_mode = 'lessons' and array_length(v_lesson_ids, 1) > 0 then
    insert into public.system_bank_set_lessons (set_id, lesson_id)
    select v_set_id, lid
      from unnest(v_lesson_ids) as lid
    on conflict do nothing;
  end if;

  -- Chuẩn bị UPSERT giữ nguyên id & question_key (tránh CASCADE xóa attempt_answers của học sinh khi sửa đề)
  update public.system_bank_questions
     set position = position + 100000
   where set_id = v_set_id;

  for v_item in
    select q.value as val, q.ordinality::int as pos
      from jsonb_array_elements(p_questions) with ordinality as q(value, ordinality)
     order by q.ordinality asc
  loop
    v_raw_key := nullif(btrim(coalesce(v_item.val->>'question_key', '')), '');
    if v_raw_key is not null and v_raw_key ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      v_qkey := v_raw_key::uuid;
    else
      v_qkey := gen_random_uuid();
    end if;

    if v_qkey = any(v_seen_keys) then
      v_qkey := gen_random_uuid();
    end if;
    v_seen_keys := array_append(v_seen_keys, v_qkey);

    v_raw_dedupe := nullif(btrim(coalesce(v_item.val->>'dedupe_cluster_id', '')), '');
    v_dedupe_id := case
      when v_raw_dedupe is not null and v_raw_dedupe ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then v_raw_dedupe::uuid
      else null
    end;

    v_raw_variant := nullif(btrim(coalesce(v_item.val->>'variant_cluster_id', '')), '');
    v_variant_id := case
      when v_raw_variant is not null and v_raw_variant ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then v_raw_variant::uuid
      else null
    end;

    v_raw_lesson := nullif(btrim(coalesce(v_item.val->>'lesson_id', '')), '');
    v_q_lesson := case
      when v_raw_lesson is not null and v_raw_lesson ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then v_raw_lesson::uuid
      else null
    end;

    insert into public.system_bank_questions (
      set_id, question_key, position, qtype, content, options, answer, explain,
      no_shuffle, lesson_id, content_hash, canonical_hash, math_skeleton_hash,
      dedupe_cluster_id, variant_cluster_id, hidden, updated_at
    )
    values (
      v_set_id,
      v_qkey,
      v_item.pos,
      (v_item.val->>'qtype')::public.question_type,
      coalesce(v_item.val->'content', 'null'::jsonb),
      case when v_item.val->'options' = 'null'::jsonb then null else v_item.val->'options' end,
      coalesce(v_item.val->'answer', 'null'::jsonb),
      case when v_item.val->'explain' = 'null'::jsonb then null else v_item.val->'explain' end,
      coalesce((v_item.val->>'no_shuffle')::boolean, false),
      v_q_lesson,
      nullif(btrim(coalesce(v_item.val->>'content_hash', '')), ''),
      nullif(btrim(coalesce(v_item.val->>'canonical_hash', '')), ''),
      nullif(btrim(coalesce(v_item.val->>'math_skeleton_hash', '')), ''),
      v_dedupe_id,
      v_variant_id,
      coalesce((v_item.val->>'hidden')::boolean, false),
      now()
    )
    on conflict (set_id, question_key) do update set
      position           = excluded.position,
      qtype              = excluded.qtype,
      content            = excluded.content,
      options            = excluded.options,
      answer             = excluded.answer,
      explain            = excluded.explain,
      no_shuffle         = excluded.no_shuffle,
      lesson_id          = excluded.lesson_id,
      content_hash       = excluded.content_hash,
      canonical_hash     = excluded.canonical_hash,
      math_skeleton_hash = excluded.math_skeleton_hash,
      dedupe_cluster_id  = case
        when excluded.dedupe_cluster_id is not null then excluded.dedupe_cluster_id
        when excluded.canonical_hash is distinct from public.system_bank_questions.canonical_hash then null
        else public.system_bank_questions.dedupe_cluster_id
      end,
      variant_cluster_id = case
        when excluded.variant_cluster_id is not null then excluded.variant_cluster_id
        when excluded.math_skeleton_hash is distinct from public.system_bank_questions.math_skeleton_hash then null
        else public.system_bank_questions.variant_cluster_id
      end,
      hidden             = excluded.hidden,
      updated_at         = now();
  end loop;

  -- Xóa các câu đã bị Admin loại khỏi bộ đề
  delete from public.system_bank_questions
   where set_id = v_set_id
     and not (question_key = any(v_seen_keys));

  select
    count(*)::int,
    count(*) filter (where q.valid)::int,
    count(*) filter (where not q.valid)::int,
    coalesce(jsonb_agg(
      jsonb_build_object(
        'id', q.id,
        'question_key', q.question_key,
        'position', q.position,
        'valid', q.valid,
        'canonical_hash', q.canonical_hash,
        'math_skeleton_hash', q.math_skeleton_hash
      ) order by q.position asc
    ), '[]'::jsonb)
    into v_total, v_valid, v_invalid, v_saved_questions
    from public.system_bank_questions q
   where q.set_id = v_set_id;

  return jsonb_build_object(
    'set_id', v_set_id,
    'question_count', v_total,
    'valid_count', v_valid,
    'invalid_count', v_invalid,
    'questions', v_saved_questions
  );
end $$;

create or replace function public.admin_delete_system_bank_set(p_set uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if not public.is_admin() then raise exception 'forbidden'; end if;

  update public.system_bank_sets
     set state = 'deleted',
         updated_at = now()
   where id = p_set
     and state <> 'deleted';

  if not found then
    raise exception 'not_found';
  end if;
end $$;

create or replace function public.admin_update_system_bank_dedupe_clusters(
  p_subject uuid,
  p_updates jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sys_subject uuid;
  v_item jsonb;
  v_raw_id text;
  v_raw_key text;
  v_id uuid;
  v_qkey uuid;
  v_has_canon boolean;
  v_has_skel boolean;
  v_has_dedupe boolean;
  v_has_variant boolean;
  v_canon text;
  v_skel text;
  v_raw_dedupe text;
  v_dedupe uuid;
  v_raw_variant text;
  v_variant uuid;
  v_updated int := 0;
  v_rc int;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if not public.is_admin() then raise exception 'forbidden'; end if;
  if p_updates is null or jsonb_typeof(p_updates) <> 'array' then
    raise exception 'bad_updates';
  end if;

  v_sys_subject := public._resolve_system_subject_id(p_subject);
  if v_sys_subject is null then
    raise exception 'not_found';
  end if;

  for v_item in select elem from jsonb_array_elements(p_updates) as elem loop
    if jsonb_typeof(v_item) <> 'object' then
      continue;
    end if;

    v_raw_id := nullif(btrim(coalesce(v_item->>'id', '')), '');
    v_id := case
      when v_raw_id is not null and v_raw_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then v_raw_id::uuid
      else null
    end;

    v_raw_key := nullif(btrim(coalesce(v_item->>'question_key', '')), '');
    v_qkey := case
      when v_raw_key is not null and v_raw_key ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then v_raw_key::uuid
      else null
    end;

    if v_id is null and v_qkey is null then
      continue;
    end if;

    v_has_canon := v_item ? 'canonical_hash';
    v_has_skel := v_item ? 'math_skeleton_hash';
    v_has_dedupe := v_item ? 'dedupe_cluster_id';
    v_has_variant := v_item ? 'variant_cluster_id';

    v_canon := nullif(btrim(coalesce(v_item->>'canonical_hash', '')), '');
    v_skel := nullif(btrim(coalesce(v_item->>'math_skeleton_hash', '')), '');

    v_raw_dedupe := nullif(btrim(coalesce(v_item->>'dedupe_cluster_id', '')), '');
    v_dedupe := case
      when v_raw_dedupe is not null and v_raw_dedupe ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then v_raw_dedupe::uuid
      else null
    end;

    v_raw_variant := nullif(btrim(coalesce(v_item->>'variant_cluster_id', '')), '');
    v_variant := case
      when v_raw_variant is not null and v_raw_variant ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then v_raw_variant::uuid
      else null
    end;

    update public.system_bank_questions q
       set canonical_hash     = case when v_has_canon then v_canon else q.canonical_hash end,
           math_skeleton_hash = case when v_has_skel then v_skel else q.math_skeleton_hash end,
           dedupe_cluster_id  = case when v_has_dedupe then v_dedupe else q.dedupe_cluster_id end,
           variant_cluster_id = case when v_has_variant then v_variant else q.variant_cluster_id end,
           updated_at         = now()
      from public.system_bank_sets bs
     where q.set_id = bs.id
       and bs.subject_id = v_sys_subject
       and bs.state = 'active'
       and (
         (v_id is not null and q.id = v_id)
         or (v_id is null and v_qkey is not null and q.question_key = v_qkey)
       );

    get diagnostics v_rc = row_count;
    v_updated := v_updated + v_rc;
  end loop;

  return jsonb_build_object('updated_count', v_updated);
end $$;

-- ---------- 6. Student / Teacher RPCs ----------

create or replace function public.system_bank_draw_questions(
  p_subject uuid,
  p_filter_mode text default 'all',
  p_lesson_ids uuid[] default null,
  p_lesson_from uuid default null,
  p_lesson_to uuid default null,
  p_exam_period text default null,
  p_include_covering_ranges boolean default false
)
returns table (
  id uuid,
  set_id uuid,
  set_title text,
  question_key uuid,
  "position" int,
  qtype public.question_type,
  content jsonb,
  options jsonb,
  answer jsonb,
  explain jsonb,
  no_shuffle boolean,
  canonical_hash text,
  math_skeleton_hash text,
  dedupe_cluster_id uuid,
  variant_cluster_id uuid,
  tag_mode text,
  exam_period text,
  question_source text
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_sys_subject uuid;
  v_mode text;
  v_resolved_lesson_ids uuid[] := array[]::uuid[];
  v_selected_sorts int[] := array[]::int[];
  v_from_sort int;
  v_to_sort int;
  v_lo int;
  v_hi int;
  v_period text;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;

  v_sys_subject := public._resolve_system_subject_id(p_subject);
  if v_sys_subject is null then
    return;
  end if;

  v_mode := coalesce(nullif(btrim(coalesce(p_filter_mode, '')), ''), 'all');
  v_period := nullif(btrim(coalesce(p_exam_period, '')), '');

  if v_mode = 'lessons' then
    -- Hỗ trợ cả lesson_id hệ thống lẫn lesson_id nhân bản theo slug của trường
    with input_ids as (
      select distinct x as lid
        from unnest(coalesce(p_lesson_ids, array[]::uuid[])) as x
       where x is not null
    ),
    mapped as (
      select l_sys.id, l_sys.sort
        from input_ids i
        join public.lessons l_in on l_in.id = i.lid
        join public.lessons l_sys
          on l_sys.subject_id = v_sys_subject
         and l_sys.school_id is null
         and (l_sys.id = l_in.id or l_sys.slug = l_in.slug)
    )
    select coalesce(array_agg(distinct m.id), array[]::uuid[]),
           coalesce(array_agg(distinct m.sort), array[]::int[])
      into v_resolved_lesson_ids, v_selected_sorts
      from mapped m;

    if coalesce(array_length(v_resolved_lesson_ids, 1), 0) = 0 then
      return;
    end if;
  elsif v_mode = 'lesson_range' then
    if p_lesson_from is not null then
      select l_sys.sort
        into v_from_sort
        from public.lessons l_in
        join public.lessons l_sys
          on l_sys.subject_id = v_sys_subject
         and l_sys.school_id is null
         and (l_sys.id = l_in.id or l_sys.slug = l_in.slug)
       where l_in.id = p_lesson_from
       limit 1;
    end if;

    if p_lesson_to is not null then
      select l_sys.sort
        into v_to_sort
        from public.lessons l_in
        join public.lessons l_sys
          on l_sys.subject_id = v_sys_subject
         and l_sys.school_id is null
         and (l_sys.id = l_in.id or l_sys.slug = l_in.slug)
       where l_in.id = p_lesson_to
       limit 1;
    end if;

    if v_from_sort is null and v_to_sort is null then
      return;
    end if;
    v_lo := least(coalesce(v_from_sort, v_to_sort), coalesce(v_to_sort, v_from_sort));
    v_hi := greatest(coalesce(v_from_sort, v_to_sort), coalesce(v_to_sort, v_from_sort));
  elsif v_mode = 'exam_period' then
    if v_period is null then
      return;
    end if;
  end if;

  return query
  select
    q.id,
    bs.id as set_id,
    bs.title as set_title,
    q.question_key,
    q.position,
    q.qtype,
    q.content,
    q.options,
    q.answer,
    q.explain,
    q.no_shuffle,
    q.canonical_hash,
    q.math_skeleton_hash,
    q.dedupe_cluster_id,
    q.variant_cluster_id,
    bs.tag_mode,
    bs.exam_period,
    'system_bank'::text as question_source
  from public.system_bank_questions q
  join public.system_bank_sets bs on bs.id = q.set_id
  left join public.lessons lf on lf.id = bs.lesson_from_id
  left join public.lessons lt on lt.id = bs.lesson_to_id
  left join public.lessons ql on ql.id = q.lesson_id
  where bs.subject_id = v_sys_subject
    and bs.state = 'active'
    and q.valid
    and not q.hidden
    and (
      v_mode = 'all'
      or (
        v_mode = 'lessons'
        and (
          (
            bs.tag_mode = 'lessons'
            and exists (
              select 1
                from public.system_bank_set_lessons bsl
               where bsl.set_id = bs.id
                 and bsl.lesson_id = any(v_resolved_lesson_ids)
            )
          )
          or (q.lesson_id is not null and q.lesson_id = any(v_resolved_lesson_ids))
          or (
            coalesce(p_include_covering_ranges, false)
            and bs.tag_mode = 'lesson_range'
            and lf.sort is not null
            and lt.sort is not null
            and exists (
              select 1
                from unnest(v_selected_sorts) as s_ord
               where s_ord between least(lf.sort, lt.sort) and greatest(lf.sort, lt.sort)
            )
          )
        )
      )
      or (
        v_mode = 'lesson_range'
        and (
          (
            bs.tag_mode = 'lessons'
            and exists (
              select 1
                from public.system_bank_set_lessons bsl
                join public.lessons bl on bl.id = bsl.lesson_id
               where bsl.set_id = bs.id
                 and bl.sort between v_lo and v_hi
            )
          )
          or (
            bs.tag_mode = 'lesson_range'
            and lf.sort is not null
            and lt.sort is not null
            and least(lf.sort, lt.sort) <= v_hi
            and greatest(lf.sort, lt.sort) >= v_lo
          )
          or (ql.sort is not null and ql.sort between v_lo and v_hi)
        )
      )
      or (
        v_mode = 'exam_period'
        and bs.exam_period = v_period
      )
    )
  order by bs.created_at desc, q.position asc;
end $$;

create or replace function public.my_wrong_subject_questions_v2(
  p_subject uuid,
  p_filter_mode text default 'all',
  p_lesson_ids uuid[] default null,
  p_lesson_from uuid default null,
  p_lesson_to uuid default null,
  p_exam_period text default null
)
returns table (
  id uuid,
  question_key uuid,
  qtype public.question_type,
  content jsonb,
  options jsonb,
  answer jsonb,
  explain jsonb,
  no_shuffle boolean,
  canonical_hash text,
  math_skeleton_hash text,
  dedupe_cluster_id uuid,
  variant_cluster_id uuid,
  question_source text,
  set_id uuid,
  set_title text,
  tag_mode text,
  exam_period text,
  last_wrong_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_sub record;
  v_sys_subject uuid;
  v_sibling_subjects uuid[] := array[]::uuid[];
  v_mode text;
  v_resolved_lesson_ids uuid[] := array[]::uuid[];
  v_selected_slugs text[] := array[]::text[];
  v_from_sort int;
  v_to_sort int;
  v_lo int;
  v_hi int;
  v_period text;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;

  if p_subject is not null then
    select s.id, s.grade_id, s.slug into v_sub from public.subjects s where s.id = p_subject;
    if not found then
      return;
    end if;

    v_sys_subject := public._resolve_system_subject_id(p_subject);

    select coalesce(array_agg(s.id), array[p_subject]::uuid[])
      into v_sibling_subjects
      from public.subjects s
     where s.grade_id = v_sub.grade_id
       and s.slug = v_sub.slug;
  end if;

  v_mode := coalesce(nullif(btrim(coalesce(p_filter_mode, '')), ''), 'all');
  v_period := nullif(btrim(coalesce(p_exam_period, '')), '');

  if v_mode = 'lessons' then
    with input_ids as (
      select distinct x as lid
        from unnest(coalesce(p_lesson_ids, array[]::uuid[])) as x
       where x is not null
    ),
    in_lessons as (
      select l.id, l.slug
        from input_ids i
        join public.lessons l on l.id = i.lid
    ),
    all_ids as (
      select il.id, il.slug from in_lessons il
      union
      select l_sys.id, l_sys.slug
        from in_lessons il
        join public.lessons l_sys
          on v_sys_subject is not null
         and l_sys.subject_id = v_sys_subject
         and l_sys.school_id is null
         and (l_sys.id = il.id or l_sys.slug = il.slug)
    )
    select
      coalesce(array_agg(distinct a.id), array[]::uuid[]),
      coalesce(array_agg(distinct a.slug), array[]::text[])
      into v_resolved_lesson_ids, v_selected_slugs
      from all_ids a;

    if coalesce(array_length(v_resolved_lesson_ids, 1), 0) = 0 then
      return;
    end if;
  elsif v_mode = 'lesson_range' then
    if p_lesson_from is not null then
      select coalesce(l_sys.sort, l_in.sort)
        into v_from_sort
        from public.lessons l_in
        left join public.lessons l_sys
          on v_sys_subject is not null
         and l_sys.subject_id = v_sys_subject
         and l_sys.school_id is null
         and (l_sys.id = l_in.id or l_sys.slug = l_in.slug)
       where l_in.id = p_lesson_from
       limit 1;
    end if;

    if p_lesson_to is not null then
      select coalesce(l_sys.sort, l_in.sort)
        into v_to_sort
        from public.lessons l_in
        left join public.lessons l_sys
          on v_sys_subject is not null
         and l_sys.subject_id = v_sys_subject
         and l_sys.school_id is null
         and (l_sys.id = l_in.id or l_sys.slug = l_in.slug)
       where l_in.id = p_lesson_to
       limit 1;
    end if;

    if v_from_sort is null and v_to_sort is null then
      return;
    end if;
    v_lo := least(coalesce(v_from_sort, v_to_sort), coalesce(v_to_sort, v_from_sort));
    v_hi := greatest(coalesce(v_from_sort, v_to_sort), coalesce(v_to_sort, v_from_sort));
  elsif v_mode = 'exam_period' then
    if v_period is null then
      return;
    end if;
  end if;

  return query
  with last_ans as (
    select distinct on (aa.question_key)
           aa.question_key,
           aa.question_id,
           aa.system_question_id,
           aa.is_correct,
           a.submitted_at
      from public.attempt_answers aa
      join public.quiz_attempts a on a.id = aa.attempt_id
      left join public.lessons l on l.id = a.lesson_id
      left join public.system_bank_questions sq0 on sq0.id = aa.system_question_id
      left join public.system_bank_sets bs0 on bs0.id = sq0.set_id
     where a.user_id = v_uid
       and (
         p_subject is null
         or coalesce(a.subject_id, l.subject_id, bs0.subject_id) = any(v_sibling_subjects)
       )
     order by aa.question_key, a.submitted_at desc, aa.position desc
  ),
  wrong_keys as (
    select la.* from last_ans la where not la.is_correct
  ),
  sys_wrong as (
    select distinct on (wk.question_key)
           sq.id,
           sq.question_key,
           sq.qtype,
           sq.content,
           sq.options,
           sq.answer,
           sq.explain,
           sq.no_shuffle,
           sq.canonical_hash,
           sq.math_skeleton_hash,
           sq.dedupe_cluster_id,
           sq.variant_cluster_id,
           'system_bank'::text as question_source,
           bs.id as set_id,
           bs.title as set_title,
           bs.tag_mode,
           bs.exam_period,
           wk.submitted_at as last_wrong_at
      from wrong_keys wk
      join public.system_bank_questions sq on sq.question_key = wk.question_key
      join public.system_bank_sets bs on bs.id = sq.set_id
      left join public.lessons lf on lf.id = bs.lesson_from_id
      left join public.lessons lt on lt.id = bs.lesson_to_id
      left join public.lessons ql on ql.id = sq.lesson_id
     where bs.state = 'active'
       and sq.valid
       and not sq.hidden
       and (v_sys_subject is null or bs.subject_id = v_sys_subject)
       and (
         v_mode = 'all'
         or (
           v_mode = 'lessons'
           and (
             (
               bs.tag_mode = 'lessons'
               and exists (
                 select 1
                   from public.system_bank_set_lessons bsl
                  where bsl.set_id = bs.id
                    and bsl.lesson_id = any(v_resolved_lesson_ids)
               )
             )
             or (sq.lesson_id is not null and sq.lesson_id = any(v_resolved_lesson_ids))
           )
         )
         or (
           v_mode = 'lesson_range'
           and (
             (
               bs.tag_mode = 'lessons'
               and exists (
                 select 1
                   from public.system_bank_set_lessons bsl
                   join public.lessons bl on bl.id = bsl.lesson_id
                  where bsl.set_id = bs.id
                    and bl.sort between v_lo and v_hi
               )
             )
             or (
               bs.tag_mode = 'lesson_range'
               and lf.sort is not null
               and lt.sort is not null
               and least(lf.sort, lt.sort) <= v_hi
               and greatest(lf.sort, lt.sort) >= v_lo
             )
             or (ql.sort is not null and ql.sort between v_lo and v_hi)
           )
         )
         or (
           v_mode = 'exam_period'
           and bs.exam_period = v_period
         )
       )
     order by wk.question_key, (sq.id = wk.system_question_id) desc nulls last, sq.updated_at desc
  ),
  contrib_wrong as (
    select distinct on (wk.question_key)
           q.id,
           q.question_key,
           q.qtype,
           q.content,
           q.options,
           q.answer,
           q.explain,
           q.no_shuffle,
           q.canonical_hash,
           null::text as math_skeleton_hash,
           q.dedupe_cluster_id,
           null::uuid as variant_cluster_id,
           'contribution'::text as question_source,
           c.id as set_id,
           coalesce(r.title, 'Bộ đề') as set_title,
           null::text as tag_mode,
           null::text as exam_period,
           wk.submitted_at as last_wrong_at
      from wrong_keys wk
      join public.questions q on q.question_key = wk.question_key
      join public.contributions c on c.published_revision_id = q.revision_id
      left join public.revisions r on r.id = q.revision_id
      left join public.lessons cl on cl.id = c.lesson_id
      left join public.lessons cl_sys
        on v_sys_subject is not null
       and cl.id is not null
       and cl_sys.subject_id = v_sys_subject
       and cl_sys.school_id is null
       and (cl_sys.id = cl.id or cl_sys.slug = cl.slug)
     where c.state = 'active'
       and q.valid
       and not q.hidden
       and (p_subject is null or c.subject_id = any(v_sibling_subjects))
       and (
         c.author_id = v_uid
         or public._can_view_c(c.visibility, c.scope, c.school_id, c.class_id, c.id)
       )
       and not exists (select 1 from sys_wrong sw where sw.question_key = wk.question_key)
       and (
         v_mode = 'all'
         or (
           v_mode = 'lessons'
           and (
             (c.lesson_id is not null and c.lesson_id = any(v_resolved_lesson_ids))
             or (cl.slug is not null and cl.slug = any(v_selected_slugs))
           )
         )
         or (
           v_mode = 'lesson_range'
           and coalesce(cl_sys.sort, cl.sort) between v_lo and v_hi
         )
       )
     order by wk.question_key, (q.id = wk.question_id) desc nulls last, q.created_at desc
  ),
  combined as (
    select * from sys_wrong
    union all
    select * from contrib_wrong
  )
  select cb.*
    from combined cb
   order by cb.last_wrong_at desc;
end $$;

create or replace function public.system_bank_filter_meta(p_subject uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_sys_subject uuid;
  v_lessons jsonb := '[]'::jsonb;
  v_periods jsonb := '[]'::jsonb;
  v_total_bank bigint := 0;
  v_total_wrong bigint := 0;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;

  v_sys_subject := public._resolve_system_subject_id(p_subject);

  if v_sys_subject is not null then
    select coalesce(jsonb_agg(
             jsonb_build_object(
               'id', l.id,
               'title', l.title,
               'sort', l.sort
             ) order by l.sort asc, l.created_at asc, l.title asc
           ), '[]'::jsonb)
      into v_lessons
      from public.lessons l
     where l.subject_id = v_sys_subject
       and l.school_id is null;

    select count(*)
      into v_total_bank
      from public.system_bank_questions q
      join public.system_bank_sets bs on bs.id = q.set_id
     where bs.subject_id = v_sys_subject
       and bs.state = 'active'
       and q.valid
       and not q.hidden;

    select coalesce(jsonb_agg(
             jsonb_build_object(
               'key', p.exam_period,
               'count', p.cnt
             ) order by p.ord asc
           ), '[]'::jsonb)
      into v_periods
      from (
        select
          bs.exam_period,
          count(q.id)::int as cnt,
          case bs.exam_period
            when 'mid_hk1' then 1
            when 'final_hk1' then 2
            when 'mid_hk2' then 3
            when 'final_hk2' then 4
            when 'chapter_review' then 5
            when 'comprehensive' then 6
            else 99
          end as ord
        from public.system_bank_sets bs
        join public.system_bank_questions q
          on q.set_id = bs.id
         and q.valid
         and not q.hidden
        where bs.subject_id = v_sys_subject
          and bs.state = 'active'
          and bs.exam_period is not null
        group by bs.exam_period
      ) p;
  end if;

  select count(*)
    into v_total_wrong
    from public.my_wrong_subject_questions_v2(p_subject, 'all', null, null, null, null);

  return jsonb_build_object(
    'system_subject_id', v_sys_subject,
    'lessons', v_lessons,
    'exam_periods', v_periods,
    'total_bank_questions', v_total_bank,
    'total_wrong_questions', v_total_wrong
  );
end $$;

-- ---------- 7. Cập nhật save_attempt, get_attempt_full_review, delete_subject ----------

create or replace function public.save_attempt(p_attempt jsonb, p_answers jsonb)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
  v_n int;
  v_lesson uuid;
  v_contrib uuid;
  v_subject uuid;
  v_source text;
  v_meta jsonb;
  v_tab_count int;
  v_tab_events jsonb;
  v_fast_count int;
  v_fast_events jsonb;
  v_class_post uuid;
  v_cp public.class_posts%rowtype;
  v_prev_attempts int;
  v_first_sys_q uuid;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if p_answers is null or jsonb_typeof(p_answers) <> 'array' or jsonb_array_length(p_answers) = 0 then
    raise exception 'bad_answers';
  end if;

  v_n := jsonb_array_length(p_answers);
  v_lesson := nullif(p_attempt->>'lesson_id', '')::uuid;
  v_contrib := nullif(p_attempt->>'contribution_id', '')::uuid;
  v_class_post := nullif(p_attempt->>'class_post_id', '')::uuid;
  v_source := coalesce(nullif(btrim(coalesce(p_attempt->>'source', '')), ''), 'pool');
  if v_source not in ('set', 'pool', 'system_bank') then
    raise exception 'bad_source';
  end if;
  v_meta := case
    when jsonb_typeof(p_attempt->'meta') = 'object' then p_attempt->'meta'
    else null
  end;

  v_first_sys_q := coalesce(
    nullif(p_answers->0->>'system_question_id', '')::uuid,
    case
      when coalesce(p_answers->0->>'question_source', '') = 'system_bank' or v_source = 'system_bank'
        then nullif(p_answers->0->>'question_id', '')::uuid
      else null
    end
  );

  v_subject := coalesce(
    nullif(p_attempt->>'subject_id', '')::uuid,
    (select l.subject_id from public.lessons l where l.id = v_lesson),
    (select c.subject_id from public.contributions c where c.id = v_contrib),
    (select bs.subject_id
       from public.system_bank_questions sq
       join public.system_bank_sets bs on bs.id = sq.set_id
      where sq.id = v_first_sys_q)
  );

  v_tab_count := greatest(0, coalesce(nullif(p_attempt->>'tab_switch_count', '')::int, 0));
  v_tab_events := case
    when jsonb_typeof(p_attempt->'tab_switch_events') = 'array' then p_attempt->'tab_switch_events'
    else '[]'::jsonb
  end;
  v_fast_count := greatest(0, coalesce(nullif(p_attempt->>'fast_answer_count', '')::int, 0));
  v_fast_events := case
    when jsonb_typeof(p_attempt->'fast_answer_events') = 'array' then p_attempt->'fast_answer_events'
    else '[]'::jsonb
  end;

  if v_class_post is not null then
    select * into v_cp from public.class_posts where id = v_class_post and state = 'active';
    if found then
      if v_cp.due_at is not null and now() > v_cp.due_at then
        raise exception 'assignment_expired';
      end if;
      if v_cp.max_attempts is not null then
        select count(*) into v_prev_attempts
          from public.quiz_attempts qa
         where qa.user_id = v_uid
           and (
             qa.class_post_id = v_cp.id
             or (qa.class_post_id is null and v_cp.contribution_id is not null and qa.contribution_id = v_cp.contribution_id and qa.submitted_at >= v_cp.created_at)
           );
        if v_prev_attempts >= v_cp.max_attempts then
          raise exception 'max_attempts_reached';
        end if;
      end if;
    end if;
  end if;

  insert into public.quiz_attempts
    (user_id, subject_id, lesson_id, source, contribution_id, revision_id, question_count, correct_count, score,
     time_limit_sec, duration_sec, tab_switch_count, tab_switch_events, fast_answer_count, fast_answer_events, class_post_id, meta)
  values (
    v_uid, v_subject, v_lesson, v_source,
    v_contrib, nullif(p_attempt->>'revision_id', '')::uuid,
    v_n,
    (select count(*) from jsonb_array_elements(p_answers) a where (a->>'is_correct')::boolean),
    (p_attempt->>'score')::numeric,
    nullif(p_attempt->>'time_limit_sec', '')::int,
    nullif(p_attempt->>'duration_sec', '')::int,
    v_tab_count,
    v_tab_events,
    v_fast_count,
    v_fast_events,
    v_class_post,
    v_meta
  )
  returning id into v_id;

  with raw_ans as (
    select
      a.ordinality::int as pos,
      nullif(a.value->>'system_question_id', '')::uuid as explicit_sys_id,
      nullif(a.value->>'question_id', '')::uuid as raw_q_id,
      nullif(btrim(coalesce(a.value->>'question_source', '')), '') as q_source,
      a.value->'response' as response,
      (a.value->>'is_correct')::boolean as is_correct,
      coalesce((a.value->>'points')::numeric, case when (a.value->>'is_correct')::boolean then 1 else 0 end) as points
    from jsonb_array_elements(p_answers) with ordinality as a(value, ordinality)
  ),
  resolved as (
    select
      r.pos,
      case
        when r.explicit_sys_id is not null
             or r.q_source = 'system_bank'
             or (v_source = 'system_bank' and coalesce(r.q_source, '') <> 'contribution')
          then null
        when q.id is not null then q.id
        else null
      end as question_id,
      case
        when r.explicit_sys_id is not null
             or r.q_source = 'system_bank'
             or (v_source = 'system_bank' and coalesce(r.q_source, '') <> 'contribution')
          then sq.id
        when q.id is null and sq_fb.id is not null then sq_fb.id
        else null
      end as system_question_id,
      coalesce(
        case
          when r.explicit_sys_id is not null
               or r.q_source = 'system_bank'
               or (v_source = 'system_bank' and coalesce(r.q_source, '') <> 'contribution')
            then sq.question_key
        end,
        q.question_key,
        sq_fb.question_key
      ) as question_key,
      r.response,
      r.is_correct,
      r.points
    from raw_ans r
    left join public.system_bank_questions sq
      on (
           r.explicit_sys_id is not null
           or r.q_source = 'system_bank'
           or (v_source = 'system_bank' and coalesce(r.q_source, '') <> 'contribution')
         )
     and sq.id = coalesce(r.explicit_sys_id, r.raw_q_id)
    left join public.questions q
      on r.explicit_sys_id is null
     and coalesce(r.q_source, '') <> 'system_bank'
     and not (v_source = 'system_bank' and coalesce(r.q_source, '') <> 'contribution')
     and q.id = r.raw_q_id
    left join public.system_bank_questions sq_fb
      on r.explicit_sys_id is null
     and coalesce(r.q_source, '') <> 'system_bank'
     and not (v_source = 'system_bank' and coalesce(r.q_source, '') <> 'contribution')
     and q.id is null
     and sq_fb.id = r.raw_q_id
  )
  insert into public.attempt_answers
    (attempt_id, question_id, system_question_id, question_key, position, response, is_correct, points)
  select
    v_id, res.question_id, res.system_question_id, res.question_key, res.pos,
    res.response, res.is_correct, res.points
  from resolved res
  where res.question_key is not null
    and ((res.question_id is not null)::int + (res.system_question_id is not null)::int = 1);

  if (select count(*) from public.attempt_answers where attempt_id = v_id) <> v_n then
    raise exception 'unknown_question';
  end if;

  return v_id;
end $$;

create or replace function public.get_attempt_full_review(p_attempt uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_qa public.quiz_attempts%rowtype;
  v_author_id uuid;
  v_can_view boolean := false;
  v_questions jsonb;
  v_student_name text;
  v_title text;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  select * into v_qa from public.quiz_attempts where id = p_attempt;
  if not found then raise exception 'not_found'; end if;

  if v_qa.contribution_id is not null then
    select c.author_id into v_author_id from public.contributions c where c.id = v_qa.contribution_id;
  end if;

  v_can_view := (
    v_qa.user_id = v_uid
    or v_author_id = v_uid
    or public.is_admin()
    or exists (
      select 1 from public.class_members cm
       where cm.student_id = v_qa.user_id
         and public.is_class_staff(cm.class_id)
    )
  );
  if not v_can_view then raise exception 'forbidden'; end if;

  select display_name into v_student_name from public.profiles where id = v_qa.user_id;
  select coalesce(
           r.title,
           l.title,
           case when qa.source = 'system_bank' then 'Ngân hàng đề hệ thống' else 'Bài tự luyện' end
         )
    into v_title
    from public.quiz_attempts qa
    left join public.revisions r on r.id = qa.revision_id
    left join public.lessons l on l.id = qa.lesson_id
   where qa.id = p_attempt;

  select coalesce(jsonb_agg(jsonb_build_object(
           'question_id', coalesce(q.id, sq.id),
           'system_question_id', sq.id,
           'question_source', case when sq.id is not null then 'system_bank' else 'contribution' end,
           'question_key', coalesce(q.question_key, sq.question_key, aa.question_key),
           'position', aa.position,
           'qtype', coalesce(q.qtype, sq.qtype),
           'content', coalesce(q.content, sq.content),
           'options', coalesce(q.options, sq.options),
           'answer', coalesce(q.answer, sq.answer),
           'explain', coalesce(q.explain, sq.explain),
           'response', aa.response,
           'is_correct', aa.is_correct,
           'points', aa.points
         ) order by aa.position), '[]'::jsonb)
    into v_questions
    from public.attempt_answers aa
    left join public.questions q on q.id = aa.question_id
    left join public.system_bank_questions sq on sq.id = aa.system_question_id
   where aa.attempt_id = p_attempt
     and (q.id is not null or sq.id is not null);

  return jsonb_build_object(
    'attempt', jsonb_build_object(
      'attempt_id', v_qa.id,
      'user_id', v_qa.user_id,
      'student_name', coalesce(v_student_name, 'Học sinh'),
      'title', v_title,
      'source', v_qa.source,
      'score', v_qa.score,
      'correct_count', v_qa.correct_count,
      'question_count', v_qa.question_count,
      'duration_sec', v_qa.duration_sec,
      'submitted_at', v_qa.submitted_at,
      'tab_switch_count', v_qa.tab_switch_count,
      'tab_switch_events', v_qa.tab_switch_events,
      'fast_answer_count', v_qa.fast_answer_count,
      'fast_answer_events', v_qa.fast_answer_events
    ),
    'questions', v_questions
  );
end $$;

create or replace function public.delete_subject(p_subject uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare v_school uuid;
begin
  select school_id into v_school from public.subjects where id = p_subject;
  if not found then raise exception 'not_found'; end if;
  if not (public.is_admin() or public.is_school_manager(v_school)) then raise exception 'forbidden'; end if;
  if exists (select 1 from public.contributions c where c.subject_id = p_subject)
     or exists (select 1 from public.system_bank_sets s where s.subject_id = p_subject) then
    raise exception 'subject_has_content';
  end if;
  delete from public.subjects where id = p_subject;
end $$;

-- ---------- 8. Thu hồi quyền anon/public & cấp EXECUTE cho authenticated ----------

revoke all on function public._resolve_system_subject_id(uuid) from public, anon, authenticated;
grant execute on function public._resolve_system_subject_id(uuid) to authenticated;

revoke all on function public.admin_list_system_bank_summary() from public, anon, authenticated;
grant execute on function public.admin_list_system_bank_summary() to authenticated;

revoke all on function public.admin_list_system_bank_sets(uuid) from public, anon, authenticated;
grant execute on function public.admin_list_system_bank_sets(uuid) to authenticated;

revoke all on function public.admin_get_system_bank_set(uuid) from public, anon, authenticated;
grant execute on function public.admin_get_system_bank_set(uuid) to authenticated;

revoke all on function public.admin_save_system_bank_set(uuid, uuid, text, text, text, uuid[], uuid, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.admin_save_system_bank_set(uuid, uuid, text, text, text, uuid[], uuid, uuid, text, jsonb) to authenticated;

revoke all on function public.admin_delete_system_bank_set(uuid) from public, anon, authenticated;
grant execute on function public.admin_delete_system_bank_set(uuid) to authenticated;

revoke all on function public.admin_update_system_bank_dedupe_clusters(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.admin_update_system_bank_dedupe_clusters(uuid, jsonb) to authenticated;

revoke all on function public.system_bank_filter_meta(uuid) from public, anon, authenticated;
grant execute on function public.system_bank_filter_meta(uuid) to authenticated;

revoke all on function public.system_bank_draw_questions(uuid, text, uuid[], uuid, uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.system_bank_draw_questions(uuid, text, uuid[], uuid, uuid, text, boolean) to authenticated;

revoke all on function public.my_wrong_subject_questions_v2(uuid, text, uuid[], uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.my_wrong_subject_questions_v2(uuid, text, uuid[], uuid, uuid, text) to authenticated;

revoke all on function public.save_attempt(jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.save_attempt(jsonb, jsonb) to authenticated;

revoke all on function public.get_attempt_full_review(uuid) from public, anon, authenticated;
grant execute on function public.get_attempt_full_review(uuid) to authenticated;

revoke all on function public.delete_subject(uuid) from public, anon, authenticated;
grant execute on function public.delete_subject(uuid) to authenticated;
