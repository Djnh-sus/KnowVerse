-- =====================================================================
-- 06p: Siết xác nhận mật khẩu khi xóa bài (mọi vai trò) + batch RPC thống kê thẻ bài.
-- Chạy SAU 06o_school_class_membership_flow.sql.
-- =====================================================================

-- 1. delete_contribution: mọi thao tác xóa bài không phải riêng tư (tác giả, GV, QL trường/lớp, Admin)
--    đều yêu cầu xác nhận mật khẩu gần đây (has_recent_confirmation).
create or replace function public.delete_contribution(p_contribution uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_c public.contributions%rowtype;
  v_subject uuid;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  select * into v_c from public.contributions where id = p_contribution for update;
  if not found then raise exception 'not_found'; end if;

  v_subject := coalesce(v_c.subject_id, (select l.subject_id from public.lessons l where l.id = v_c.lesson_id));
  if v_c.author_id is distinct from v_uid
     and not public._can_moderate(v_c.scope, v_c.school_id, v_c.class_id, v_subject) then
    raise exception 'forbidden';
  end if;

  if v_c.visibility <> 'private' and not public.has_recent_confirmation() then
    raise exception 'confirmation_required';
  end if;

  update public.contributions set state = 'deleted' where id = p_contribution;
end $$;

-- 2. delete_class_post: yêu cầu xác nhận mật khẩu gần đây khi xóa bài tập/thông báo lớp.
create or replace function public.delete_class_post(p_post uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_cp public.class_posts%rowtype;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  select * into v_cp from public.class_posts where id = p_post and state <> 'deleted' for update;
  if not found then raise exception 'not_found'; end if;

  if v_cp.author_id is distinct from v_uid
     and not public.is_admin()
     and not public._is_class_manager(v_cp.class_id) then
    raise exception 'forbidden';
  end if;

  if not public.has_recent_confirmation() then
    raise exception 'confirmation_required';
  end if;

  update public.class_posts
     set state = 'deleted', updated_at = now()
   where id = p_post;
end $$;

-- 3. list_scope_contribution_stats: gom toàn bộ chỉ số rating/view/my_stars trong 1 RPC thay cho N+1 RPC.
create or replace function public.list_scope_contribution_stats(p_contributions uuid[])
returns table (
  contribution_id uuid,
  rating_avg numeric,
  rating_count bigint,
  view_count bigint,
  my_stars smallint
)
language sql
stable
security definer
set search_path = public
as $$
  select
    c.id as contribution_id,
    round(rt.avg_stars, 2) as rating_avg,
    coalesce(rt.n, 0)::bigint as rating_count,
    coalesce(vw.n, 0)::bigint as view_count,
    my.stars as my_stars
  from (select distinct unnest((coalesce(p_contributions, '{}'::uuid[]))[1:500]) as cid) ids
  join public.contributions c on c.id = ids.cid
  left join lateral (
    select count(*) as n, avg(x.stars) as avg_stars
      from public.contribution_ratings x
     where x.contribution_id = c.id
  ) rt on true
  left join lateral (
    select count(*) as n
      from public.contribution_views v
     where v.contribution_id = c.id
  ) vw on true
  left join public.contribution_ratings my
    on my.contribution_id = c.id and my.user_id = auth.uid()
  where auth.uid() is not null
    and c.state = 'active'
    and (
      c.author_id = auth.uid()
      or (c.visibility = 'scope' and public._can_view_scope(c.scope, c.school_id, c.class_id))
      or (c.visibility = 'unlisted' and exists (
        select 1 from public.contribution_viewers cv
         where cv.contribution_id = c.id and cv.user_id = auth.uid()
      ))
    );
$$;

revoke all on function
  public.delete_contribution(uuid),
  public.delete_class_post(uuid),
  public.list_scope_contribution_stats(uuid[])
from public, anon, authenticated;

grant execute on function
  public.delete_contribution(uuid),
  public.delete_class_post(uuid),
  public.list_scope_contribution_stats(uuid[])
to authenticated;
