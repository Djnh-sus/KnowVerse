-- 06u_web_push_and_realtime.sql
-- Web Push PWA (push_subscriptions, push_outbox, RPCs, preference channel 'push', fallback email khi chua bat Push)
-- va bat Supabase Realtime cho class_members, school_join_requests, class_join_requests de tu dong cap nhat pham vi khong can tai lai trang.

-- 1. Bang luu dang ky Web Push theo thiet bi cua nguoi dung
create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  user_agent text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_push_subscriptions_user_id
  on public.push_subscriptions (user_id);

alter table public.push_subscriptions enable row level security;

revoke all on table public.push_subscriptions from anon;
grant select, insert, update, delete on table public.push_subscriptions to authenticated;

drop policy if exists push_subscriptions_own_select on public.push_subscriptions;
create policy push_subscriptions_own_select
  on public.push_subscriptions for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists push_subscriptions_own_insert on public.push_subscriptions;
create policy push_subscriptions_own_insert
  on public.push_subscriptions for insert to authenticated
  with check (user_id = (select auth.uid()));

drop policy if exists push_subscriptions_own_update on public.push_subscriptions;
create policy push_subscriptions_own_update
  on public.push_subscriptions for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists push_subscriptions_own_delete on public.push_subscriptions;
create policy push_subscriptions_own_delete
  on public.push_subscriptions for delete to authenticated
  using (user_id = (select auth.uid()));

-- 2. Hang doi gui Web Push (chi server service_role / ham SECURITY DEFINER ghi & doc)
create table if not exists public.push_outbox (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null,
  title text not null,
  body text,
  link_ref jsonb,
  status text not null default 'pending' check (status in ('pending', 'sent', 'failed', 'skipped')),
  attempts int not null default 0,
  last_error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);

create index if not exists idx_push_outbox_pending
  on public.push_outbox (status, created_at)
  where status = 'pending';

create index if not exists idx_push_outbox_user
  on public.push_outbox (user_id, created_at desc);

alter table public.push_outbox enable row level security;

revoke all on table public.push_outbox from anon, authenticated;

-- 3. Mo rong kenh 'push' trong my_notification_prefs & update_notification_prefs
create or replace function public.my_notification_prefs()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  return jsonb_build_object(
    'web', jsonb_build_object(
      'review_result', public._pref_on(v_uid, 'web', 'review_result'),
      'class_posts', public._pref_on(v_uid, 'web', 'class_posts'),
      'join_requests', public._pref_on(v_uid, 'web', 'join_requests')
    ),
    'email', jsonb_build_object(
      'review_result', public._pref_on(v_uid, 'email', 'review_result'),
      'class_posts', public._pref_on(v_uid, 'email', 'class_posts'),
      'join_requests', public._pref_on(v_uid, 'email', 'join_requests')
    ),
    'push', jsonb_build_object(
      'review_result', public._pref_on(v_uid, 'push', 'review_result'),
      'class_posts', public._pref_on(v_uid, 'push', 'class_posts'),
      'join_requests', public._pref_on(v_uid, 'push', 'join_requests')
    )
  );
end;
$$;

create or replace function public.update_notification_prefs(p_prefs jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_cur jsonb;
  ch text;
  v jsonb;
  k text;
  vv jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if not exists (select 1 from public.profiles where id = v_uid) then raise exception 'profile_required'; end if;
  if p_prefs is null or jsonb_typeof(p_prefs) <> 'object' then raise exception 'bad_prefs'; end if;

  for ch, v in select * from jsonb_each(p_prefs) loop
    if ch not in ('web', 'email', 'push') or jsonb_typeof(v) <> 'object' then raise exception 'bad_prefs'; end if;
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

  insert into public.user_preferences (user_id, notification_prefs)
  values (v_uid, v_cur)
  on conflict (user_id) do update
    set notification_prefs = excluded.notification_prefs,
        updated_at = now();

  return public.my_notification_prefs();
end;
$$;

-- 4. Cap nhat _notify de dong thoi xep hang doi Web Push neu nguoi nhan da bat Push tren thiet bi
create or replace function public._notify(
  p_user uuid,
  p_kind text,
  p_title text,
  p_body text,
  p_link jsonb default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cat text := case p_kind
    when 'class_post' then 'class_posts'
    when 'join_request' then 'join_requests'
    when 'join_result' then 'join_requests'
    else 'review_result'
  end;
begin
  if p_user is null then return; end if;

  if public._pref_on(p_user, 'web', v_cat) then
    insert into public.notifications (user_id, kind, title, body, link_ref)
    values (p_user, p_kind, p_title, p_body, p_link);
    delete from public.notifications
     where user_id = p_user and created_at < now() - interval '90 days';
  end if;

  if public._pref_on(p_user, 'push', v_cat)
     and exists (select 1 from public.push_subscriptions ps where ps.user_id = p_user) then
    insert into public.push_outbox (user_id, kind, title, body, link_ref)
    values (p_user, p_kind, p_title, p_body, p_link);
    delete from public.push_outbox
     where user_id = p_user and created_at < now() - interval '30 days';
  end if;
end;
$$;

-- 5. Cap nhat remind_missing_class_post_students: uu tien Web Push, chi fallback Email khi hoc sinh chua bat Push
create or replace function public.remind_missing_class_post_students(p_post uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_cp public.class_posts%rowtype;
  v_contrib_kind text;
  v_class_name text;
  v_subject_name text;
  v_teacher_name text;
  v_reminded int := 0;
  v_queued_push int := 0;
  v_queued_mail int := 0;
  v_has_push boolean;
  m record;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if public.is_banned() then raise exception 'banned'; end if;
  select * into v_cp from public.class_posts where id = p_post and state = 'active' for update;
  if not found then raise exception 'not_found'; end if;

  if not (public.is_admin() or public.is_class_staff(v_cp.class_id) or v_cp.author_id = v_uid) then
    raise exception 'forbidden';
  end if;

  if v_cp.last_reminded_at is not null and v_cp.last_reminded_at > now() - interval '30 minutes' then
    raise exception 'reminder_cooldown';
  end if;

  select name into v_class_name from public.classes where id = v_cp.class_id;
  select name into v_subject_name from public.subjects where id = v_cp.subject_id;
  select display_name into v_teacher_name from public.profiles where id = v_uid;
  if v_cp.contribution_id is not null then
    select kind::text into v_contrib_kind from public.contributions where id = v_cp.contribution_id;
  end if;

  for m in
    select cm.student_id
      from public.class_members cm
     where cm.class_id = v_cp.class_id
       and cm.student_id <> v_uid
       and (
         (v_contrib_kind = 'quiz' and not exists (
           select 1 from public.quiz_attempts qa
            where qa.user_id = cm.student_id
              and (qa.class_post_id = v_cp.id or (qa.class_post_id is null and qa.contribution_id = v_cp.contribution_id))
         ))
         or (coalesce(v_contrib_kind, '') <> 'quiz' and not exists (
           select 1 from public.contribution_views cv
            where cv.user_id = cm.student_id
              and v_cp.contribution_id is not null
              and cv.contribution_id = v_cp.contribution_id
         ))
       )
  loop
    v_reminded := v_reminded + 1;

    v_has_push := public._pref_on(m.student_id, 'push', 'class_posts')
      and exists (select 1 from public.push_subscriptions ps where ps.user_id = m.student_id);

    perform public._notify(
      m.student_id,
      'class_post',
      'Nhắc hoàn thành bài - ' || coalesce(v_subject_name, 'Lớp học'),
      v_cp.title,
      jsonb_build_object('type', 'class_post', 'class_id', v_cp.class_id, 'post_id', v_cp.id, 'section', v_cp.section)
    );

    if v_has_push then
      v_queued_push := v_queued_push + 1;
    elsif public._pref_on(m.student_id, 'email', 'class_posts') then
      insert into public.mail_outbox (event, to_user_id, payload)
      values (
        'class_post_reminder',
        m.student_id,
        jsonb_build_object(
          'post_id', v_cp.id,
          'class_id', v_cp.class_id,
          'class_name', coalesce(v_class_name, ''),
          'subject_name', coalesce(v_subject_name, ''),
          'title', v_cp.title,
          'due_at', v_cp.due_at,
          'teacher_name', coalesce(v_teacher_name, 'Giáo viên')
        )
      );
      v_queued_mail := v_queued_mail + 1;
    end if;
  end loop;

  if v_reminded > 0 then
    update public.class_posts set last_reminded_at = now() where id = v_cp.id;
  end if;

  return jsonb_build_object(
    'reminded_count', v_reminded,
    'queued_push', v_queued_push,
    'queued_emails', v_queued_mail,
    'last_reminded_at', case when v_reminded > 0 then now() else v_cp.last_reminded_at end
  );
end;
$$;

-- 6. RPC dang ky / huy / kiem tra trang thai Web Push cua nguoi dung
create or replace function public.upsert_push_subscription(
  p_endpoint text,
  p_p256dh text,
  p_auth text,
  p_user_agent text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_ep text := btrim(coalesce(p_endpoint, ''));
  v_p256dh text := btrim(coalesce(p_p256dh, ''));
  v_auth text := btrim(coalesce(p_auth, ''));
  v_ua text := left(btrim(coalesce(p_user_agent, '')), 260);
  v_cnt int;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if public.is_banned() then raise exception 'banned'; end if;
  if v_ep = '' or v_p256dh = '' or v_auth = '' then
    raise exception 'invalid_subscription';
  end if;
  if not (v_ep ~* '^https://') then
    raise exception 'invalid_subscription';
  end if;

  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, user_agent, updated_at)
  values (v_uid, v_ep, v_p256dh, v_auth, nullif(v_ua, ''), now())
  on conflict (endpoint) do update
    set user_id = v_uid,
        p256dh = excluded.p256dh,
        auth = excluded.auth,
        user_agent = excluded.user_agent,
        updated_at = now();

  select count(*)::int into v_cnt from public.push_subscriptions where user_id = v_uid;
  return jsonb_build_object('ok', true, 'subscription_count', v_cnt);
end;
$$;

create or replace function public.delete_push_subscription(p_endpoint text default null)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_ep text := nullif(btrim(coalesce(p_endpoint, '')), '');
  v_deleted int := 0;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if v_ep is null then
    delete from public.push_subscriptions where user_id = v_uid;
  else
    delete from public.push_subscriptions where user_id = v_uid and endpoint = v_ep;
  end if;
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

create or replace function public.my_push_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_cnt int := 0;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  select count(*)::int into v_cnt from public.push_subscriptions where user_id = v_uid;
  return jsonb_build_object(
    'subscription_count', v_cnt,
    'push_enabled', v_cnt > 0 and (
      public._pref_on(v_uid, 'push', 'class_posts')
      or public._pref_on(v_uid, 'push', 'review_result')
      or public._pref_on(v_uid, 'push', 'join_requests')
    )
  );
end;
$$;

revoke all on function public.upsert_push_subscription(text, text, text, text) from anon, public;
grant execute on function public.upsert_push_subscription(text, text, text, text) to authenticated;

revoke all on function public.delete_push_subscription(text) from anon, public;
grant execute on function public.delete_push_subscription(text) to authenticated;

revoke all on function public.my_push_status() from anon, public;
grant execute on function public.my_push_status() to authenticated;

revoke all on function public.remind_missing_class_post_students(uuid) from anon, public;
grant execute on function public.remind_missing_class_post_students(uuid) to authenticated;

revoke all on function public.my_notification_prefs() from anon, public;
grant execute on function public.my_notification_prefs() to authenticated;

revoke all on function public.update_notification_prefs(jsonb) from anon, public;
grant execute on function public.update_notification_prefs(jsonb) to authenticated;

-- 7. Bat Supabase Realtime cho class_members, school_join_requests, class_join_requests
do $$
declare
  t text;
begin
  foreach t in array array['class_members', 'school_join_requests', 'class_join_requests'] loop
    if not exists (
      select 1
        from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end;
$$;
