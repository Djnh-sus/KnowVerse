-- =====================================================================
-- 06z_system_bank_reports.sql
-- Mo rong list_reports, handle_report va set_question_hidden ho tro
-- bao loi cau hoi thuoc Ngan hang de he thong (reports.system_question_id),
-- dong thoi them index composite (status, created_at desc) cho public.reports.
-- Chay SAU 06x_system_question_bank.sql (va 06y_notifications_summary_and_bulk.sql).
-- Idempotent 100%, chi Admin moi xem va xu ly bao loi Ngan hang de he thong.
-- =====================================================================

-- 1. Index composite giup list_reports loc theo status va sap xep created_at desc khong phai sort toan bang
create index if not exists idx_reports_status_created
  on public.reports (status, created_at desc);

-- 2. Mo rong set_question_hidden: giu nguyen luong questions cu, bo sung system_bank_questions (chi Admin)
create or replace function public.set_question_hidden(p_question uuid, p_hidden boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_scope text;
  v_school uuid;
  v_class uuid;
  v_subject uuid;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;

  select c.scope, c.school_id, c.class_id, coalesce(c.subject_id, l.subject_id)
    into v_scope, v_school, v_class, v_subject
    from public.questions q
    join public.revisions rv on rv.id = q.revision_id
    join public.contributions c on c.id = rv.contribution_id
    left join public.lessons l on l.id = c.lesson_id
   where q.id = p_question;

  if found then
    if not public._can_moderate(v_scope, v_school, v_class, v_subject) then
      raise exception 'forbidden';
    end if;
    update public.questions set hidden = p_hidden where id = p_question;
    return;
  end if;

  perform 1 from public.system_bank_questions where id = p_question;
  if found then
    if not public.is_admin() then
      raise exception 'forbidden';
    end if;
    update public.system_bank_questions
       set hidden = p_hidden,
           updated_at = now()
     where id = p_question;
    return;
  end if;

  raise exception 'not_found';
end;
$$;

-- 3. Mo rong handle_report: cho phep Admin xu ly va an cau hoi trong system_bank_questions
create or replace function public.handle_report(
  p_report uuid,
  p_status public.report_status,
  p_note text default null,
  p_hide_question boolean default false
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_r public.reports%rowtype;
  v_cid uuid;
  v_scope text;
  v_school uuid;
  v_class uuid;
  v_subject uuid;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;

  select * into v_r from public.reports where id = p_report for update;
  if not found then
    raise exception 'not_found';
  end if;

  -- Nhanh bao loi cau hoi thuoc Ngan hang de he thong: chi Admin duoc xu ly
  if v_r.system_question_id is not null then
    if not public.is_admin() then
      raise exception 'forbidden';
    end if;
    update public.reports
       set status = p_status,
           admin_note = p_note,
           handled_by = auth.uid(),
           handled_at = now()
     where id = p_report;
    if p_hide_question then
      update public.system_bank_questions
         set hidden = true,
             updated_at = now()
       where id = v_r.system_question_id;
    end if;
    return;
  end if;

  -- Nhanh bao loi bai viet hoac cau hoi dong gop thuong (giu nguyen quy tac 06i)
  select c.id, c.scope, c.school_id, c.class_id, coalesce(c.subject_id, l.subject_id)
    into v_cid, v_scope, v_school, v_class, v_subject
    from public.contributions c
    left join public.lessons l on l.id = c.lesson_id
   where c.id = coalesce(
     v_r.contribution_id,
     (
       select rv.contribution_id
         from public.questions q
         join public.revisions rv on rv.id = q.revision_id
        where q.id = v_r.question_id
     )
   );

  if not (public.is_admin() or (v_cid is not null and public._can_moderate(v_scope, v_school, v_class, v_subject))) then
    raise exception 'forbidden';
  end if;

  if p_hide_question and v_r.question_id is null then
    raise exception 'no_question';
  end if;

  update public.reports
     set status = p_status,
         admin_note = p_note,
         handled_by = auth.uid(),
         handled_at = now()
   where id = p_report;

  if p_hide_question then
    update public.questions set hidden = true where id = v_r.question_id;
  end if;
end;
$$;

-- 4. Mo rong list_reports: join them system_bank_questions & system_bank_sets (can DROP truoc de bo sung 3 cot cuoi)
drop function if exists public.list_reports(public.report_status, uuid, uuid);

create function public.list_reports(
  p_status public.report_status default 'open',
  p_school uuid default null,
  p_class uuid default null
)
returns table (
  report_id uuid,
  status public.report_status,
  reason text,
  created_at timestamptz,
  handled_at timestamptz,
  admin_note text,
  reporter_id uuid,
  reporter_name text,
  question_id uuid,
  question_preview text,
  contribution_id uuid,
  contribution_title text,
  kind public.content_kind,
  lesson_id uuid,
  lesson_title text,
  subject_id uuid,
  subject_name text,
  scope text,
  school_id uuid,
  class_id uuid,
  system_question_id uuid,
  system_set_id uuid,
  system_set_title text
)
language sql
stable
security definer
set search_path = public
as $$
  select rp.id,
         rp.status,
         rp.reason,
         rp.created_at,
         rp.handled_at,
         rp.admin_note,
         rp.reporter_id,
         pr.display_name,
         rp.question_id,
         left(
           nullif(
             btrim(
               coalesce(
                 (
                   select string_agg(t #>> '{}', ' ')
                     from jsonb_path_query(coalesce(q.content, sq.content), '$.**.text') t
                 ),
                 ''
               )
             ),
             ''
           ),
           140
         ),
         c.id,
         rv.title,
         case when rp.system_question_id is not null then 'quiz'::public.content_kind else c.kind end,
         l.id,
         l.title,
         s.id,
         s.name,
         case when rp.system_question_id is not null then 'public' else c.scope end,
         c.school_id,
         c.class_id,
         rp.system_question_id,
         sbs.id,
         sbs.title
    from public.reports rp
    left join public.questions q on q.id = rp.question_id
    left join public.revisions qrv on qrv.id = q.revision_id
    left join public.contributions c on c.id = coalesce(rp.contribution_id, qrv.contribution_id)
    left join public.system_bank_questions sq on sq.id = rp.system_question_id
    left join public.system_bank_sets sbs on sbs.id = sq.set_id
    left join public.lessons l on l.id = coalesce(c.lesson_id, sq.lesson_id)
    left join public.subjects s on s.id = coalesce(c.subject_id, l.subject_id, sbs.subject_id)
    left join public.revisions rv on rv.id = coalesce(c.published_revision_id, qrv.id)
    left join public.profiles pr on pr.id = rp.reporter_id
   where rp.status = p_status
     and auth.uid() is not null
     and (
       (
         rp.system_question_id is not null
         and public.is_admin()
         and p_school is null
         and p_class is null
       )
       or (
         rp.system_question_id is null
         and (
           (c.id is null and public.is_admin())
           or (c.id is not null and public._can_moderate(c.scope, c.school_id, c.class_id, s.id))
         )
         and (p_school is null or c.school_id = p_school)
         and (p_class is null or c.class_id = p_class)
       )
     )
   order by rp.created_at desc
   limit 200;
$$;

-- 5. Khoa quyen thuc thi 3 ham SECURITY DEFINER (chi authenticated, thu hoi khoi public/anon)
revoke all on function public.set_question_hidden(uuid, boolean) from public, anon, authenticated;
grant execute on function public.set_question_hidden(uuid, boolean) to authenticated;

revoke all on function public.handle_report(uuid, public.report_status, text, boolean) from public, anon, authenticated;
grant execute on function public.handle_report(uuid, public.report_status, text, boolean) to authenticated;

revoke all on function public.list_reports(public.report_status, uuid, uuid) from public, anon, authenticated;
grant execute on function public.list_reports(public.report_status, uuid, uuid) to authenticated;
