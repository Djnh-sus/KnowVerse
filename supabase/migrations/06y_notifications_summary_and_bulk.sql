-- =====================================================================
-- 06y_notifications_summary_and_bulk.sql
-- Gop tai danh sach thong bao + tong chua doc vao 1 RPC duy nhat (1 round-trip)
-- va bo sung RPC danh dau da doc toan bo thong bao cua nguoi dung (ke ca ngoai p_limit).
-- Idempotent 100%, an toan chay lai nhieu lan.
-- Luu y schema thuc te cua public.notifications (tu 06a):
--   id, user_id, kind, title, body, link_ref, is_read, created_at
-- =====================================================================

-- 1. Index composite ban phan cho cac truy van thong bao chua doc sap theo created_at desc
create index if not exists idx_notifications_user_unread_created
  on public.notifications (user_id, created_at desc)
  where not is_read;

-- 2. RPC gop: tra ve { rows: [...], unread_count: <int> } trong dung 1 round-trip
create or replace function public.my_notifications_summary(p_limit int default 50)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_limit int := greatest(1, least(coalesce(p_limit, 50), 200));
  v_rows jsonb := '[]'::jsonb;
  v_unread_count int := 0;
begin
  if v_uid is null then
    return jsonb_build_object('rows', '[]'::jsonb, 'unread_count', 0);
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', t.id,
        'kind', t.kind,
        'title', t.title,
        'body', t.body,
        'link_ref', t.link_ref,
        'is_read', t.is_read,
        'created_at', t.created_at
      )
      order by t.created_at desc, t.id desc
    ),
    '[]'::jsonb
  )
    into v_rows
    from (
      select n.id, n.kind, n.title, n.body, n.link_ref, n.is_read, n.created_at
        from public.notifications n
       where n.user_id = v_uid
       order by n.created_at desc, n.id desc
       limit v_limit
    ) t;

  select count(*)::int
    into v_unread_count
    from public.notifications n
   where n.user_id = v_uid
     and not n.is_read;

  return jsonb_build_object(
    'rows', v_rows,
    'unread_count', coalesce(v_unread_count, 0)
  );
end;
$$;

-- 3. RPC danh dau da doc toan bo thong bao cua nguoi dung hien tai (ke ca vi tri #51+)
create or replace function public.mark_all_notifications_read()
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_count int := 0;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  update public.notifications
     set is_read = true
   where user_id = v_uid
     and not is_read;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- 4. Quyen thuc thi
revoke all on function public.my_notifications_summary(int) from public, anon, authenticated;
grant execute on function public.my_notifications_summary(int) to authenticated;

revoke all on function public.mark_all_notifications_read() from public, anon, authenticated;
grant execute on function public.mark_all_notifications_read() to authenticated;
