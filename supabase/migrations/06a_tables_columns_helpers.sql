-- =====================================================================
-- 06a: bảng + cột + hàm phụ cho:
--   B1 Cá nhân (yêu thích, thông báo, cài đặt thông báo)   B2 mã mời lớp + yêu cầu vào lớp
--   B3 quyền xem bài (scope / unlisted / private)           B6 ẩn danh khi xóa tài khoản + màu môn
-- Chạy SAU 05d. Chạy đúng 1 lần.
-- =====================================================================

-- ---------- B1 ----------
create table public.favorites (
  user_id         uuid not null references public.profiles(id) on delete cascade,
  contribution_id uuid not null references public.contributions(id) on delete cascade,
  created_at      timestamptz not null default now(),
  primary key (user_id, contribution_id)
);
create index favorites_user_idx on public.favorites (user_id, created_at desc);

-- kind: review_assigned | review_result | class_post | join_request | join_result
create table public.notifications (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles(id) on delete cascade,
  kind       text not null,
  title      text not null,
  body       text,
  link_ref   jsonb,
  is_read    boolean not null default false,
  created_at timestamptz not null default now()
);
create index notifications_user_idx on public.notifications (user_id, created_at desc);
create index notifications_unread_idx on public.notifications (user_id) where not is_read;

-- Tách khỏi profiles vì profiles ai cũng đọc được.
create table public.user_preferences (
  user_id            uuid primary key references public.profiles(id) on delete cascade,
  notification_prefs jsonb not null default '{}'::jsonb,
  updated_at         timestamptz not null default now()
);

do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables
                      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'notifications') then
    alter publication supabase_realtime add table public.notifications;
  end if;
end $$;

-- ---------- B2 ----------
create table public.class_invites (
  class_id   uuid primary key references public.classes(id) on delete cascade,
  code       text not null unique check (code ~ '^[A-Z0-9]{8}$'),
  created_at timestamptz not null default now()
);

create table public.class_join_requests (
  id         uuid primary key default gen_random_uuid(),
  class_id   uuid not null references public.classes(id) on delete cascade,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  status     text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  handled_by uuid references public.profiles(id) on delete set null,
  handled_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index class_join_requests_one_pending on public.class_join_requests (user_id) where status = 'pending';
create index class_join_requests_class_idx on public.class_join_requests (class_id, status);

-- ---------- B3 ----------
alter table public.contributions
  add column visibility  text not null default 'scope' check (visibility in ('scope', 'unlisted', 'private')),
  add column access_code text unique check (access_code is null or access_code ~ '^[A-Z0-9]{8}$');

create table public.contribution_viewers (
  contribution_id uuid not null references public.contributions(id) on delete cascade,
  user_id         uuid not null references public.profiles(id) on delete cascade,
  added_by        uuid references public.profiles(id) on delete set null,
  created_at      timestamptz not null default now(),
  primary key (contribution_id, user_id)
);
create index contribution_viewers_user_idx on public.contribution_viewers (user_id);

-- ---------- B6: ẩn danh khi xóa tài khoản ----------
alter table public.contributions alter column author_id drop not null;
alter table public.contributions drop constraint contributions_author_id_fkey,
  add constraint contributions_author_id_fkey foreign key (author_id) references public.profiles(id) on delete set null;
alter table public.class_posts alter column author_id drop not null;
alter table public.class_posts drop constraint class_posts_author_id_fkey,
  add constraint class_posts_author_id_fkey foreign key (author_id) references public.profiles(id) on delete set null;
alter table public.reports drop constraint reports_handled_by_fkey,
  add constraint reports_handled_by_fkey foreign key (handled_by) references public.profiles(id) on delete set null;
alter table public.revisions drop constraint revisions_reviewed_by_fkey,
  add constraint revisions_reviewed_by_fkey foreign key (reviewed_by) references public.profiles(id) on delete set null;

-- ---------- B6: màu + icon môn ----------
alter table public.subjects
  add column color_light text check (color_light is null or color_light ~ '^#[0-9a-fA-F]{6}$'),
  add column color_dark  text check (color_dark  is null or color_dark  ~ '^#[0-9a-fA-F]{6}$'),
  add column icon_key    text check (icon_key    is null or icon_key    ~ '^[a-z0-9-]{1,32}$');

-- ---------- Hàm phụ ----------
create function public._gen_code() returns text
language plpgsql volatile as $$
declare
  b bytea := decode(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 'hex');
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  r text := ''; i int;
begin
  for i in 0..7 loop
    r := r || substr(alphabet, 1 + (get_byte(b, case when i < 6 then i else 10 + i end) % 32), 1);
  end loop;
  return r;
end $$;

create function public._mask_email(p_email text) returns text
language sql immutable as $$
  select case when p_email is null or position('@' in p_email) = 0 then '***'
              else substr(p_email, 1, 1) || '***@' || split_part(p_email, '@', 2) end;
$$;

create function public._pref_on(p_user uuid, p_channel text, p_category text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select (notification_prefs -> p_channel ->> p_category)::boolean
                     from public.user_preferences where user_id = p_user), true);
$$;

create function public._notify(p_user uuid, p_kind text, p_title text, p_body text, p_link jsonb default null) returns void
language plpgsql security definer set search_path = public as $$
declare v_cat text := case p_kind when 'class_post' then 'class_posts'
                                  when 'join_request' then 'join_requests'
                                  when 'join_result' then 'join_requests'
                                  else 'review_result' end;
begin
  if p_user is null then return; end if;
  if not public._pref_on(p_user, 'web', v_cat) then return; end if;
  insert into public.notifications (user_id, kind, title, body, link_ref) values (p_user, p_kind, p_title, p_body, p_link);
  delete from public.notifications where user_id = p_user and created_at < now() - interval '90 days';
end $$;

create or replace function public._enqueue_mail(p_event text, p_to_user uuid, p_payload jsonb) returns void
language sql security definer set search_path = public as $$
  insert into public.mail_outbox (event, to_user_id, payload)
  select p_event, p_to_user, p_payload
   where p_to_user is null
      or public._pref_on(p_to_user, 'email', case when p_event in ('review_requested', 'review_result') then 'review_result' else p_event end);
$$;

create function public._is_class_manager(p_class uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin()
      or exists (select 1 from public.classes c
                  where c.id = p_class and (c.homeroom_teacher_id = auth.uid() or public.is_school_manager(c.school_id)));
$$;

create function public._is_viewer(p_contribution uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.contribution_viewers v where v.contribution_id = p_contribution and v.user_id = auth.uid());
$$;

create function public._is_contribution_author(p_contribution uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.contributions c where c.id = p_contribution and c.author_id = auth.uid());
$$;

create function public._can_view_c(p_vis text, p_scope text, p_school uuid, p_class uuid, p_contribution uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select case p_vis
    when 'scope'    then public._can_view_scope(p_scope, p_school, p_class)
    when 'unlisted' then public.is_admin() or public._is_viewer(p_contribution)
    else false end;
$$;

create function public._can_moderate(p_scope text, p_school uuid, p_class uuid, p_subject uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin()
      or (p_scope in ('school', 'class') and p_school is not null and (
            public.is_school_manager(p_school)
            or exists (select 1 from public.school_subject_teachers t
                        where t.school_id = p_school and t.subject_id = p_subject and t.teacher_id = auth.uid())))
      or (p_scope = 'class' and p_class is not null and (
            exists (select 1 from public.classes c where c.id = p_class and c.homeroom_teacher_id = auth.uid())
            or exists (select 1 from public.class_subject_teachers t
                        where t.class_id = p_class and t.subject_id = p_subject and t.teacher_id = auth.uid())));
$$;

-- ---------- RLS + quyền ----------
alter table public.favorites            enable row level security;
alter table public.notifications        enable row level security;
alter table public.user_preferences     enable row level security;
alter table public.class_invites        enable row level security;
alter table public.class_join_requests  enable row level security;
alter table public.contribution_viewers enable row level security;

create policy favorites_select on public.favorites for select to authenticated using (user_id = (select auth.uid()));
create policy notifications_select on public.notifications for select to authenticated using (user_id = (select auth.uid()));
create policy user_preferences_select on public.user_preferences for select to authenticated using (user_id = (select auth.uid()));
create policy class_invites_select on public.class_invites for select to authenticated using (public._is_class_manager(class_id));
create policy class_join_requests_select on public.class_join_requests for select to authenticated
  using (user_id = (select auth.uid()) or public._is_class_manager(class_id));
create policy contribution_viewers_select on public.contribution_viewers for select to authenticated
  using (user_id = (select auth.uid()) or public._is_contribution_author(contribution_id) or (select public.is_admin()));

revoke all on public.favorites, public.notifications, public.user_preferences, public.class_invites,
              public.class_join_requests, public.contribution_viewers from anon, authenticated;
grant select on public.favorites, public.notifications, public.user_preferences, public.class_invites,
                public.class_join_requests, public.contribution_viewers to authenticated;

revoke all on function
  public._gen_code(), public._mask_email(text), public._pref_on(uuid, text, text),
  public._notify(uuid, text, text, text, jsonb), public._is_class_manager(uuid), public._is_viewer(uuid),
  public._is_contribution_author(uuid), public._can_view_c(text, text, uuid, uuid, uuid),
  public._can_moderate(text, uuid, uuid, uuid)
from public, anon, authenticated;
grant execute on function public._is_class_manager(uuid), public._is_viewer(uuid),
  public._is_contribution_author(uuid), public._can_view_c(text, text, uuid, uuid, uuid) to authenticated;
