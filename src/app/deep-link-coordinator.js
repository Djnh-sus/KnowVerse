// src/app/deep-link-coordinator.js — Điều phối deep-link (/bai/<id>, /de/<id>, ?code=, ?class_post=, ?contribution=, ?review_token=, kv_pending_deep_route_v1, push click).
import { consumeInitialContentRoute, parseInitialRouteInput, slugifySegment } from './content-router.js';

// Mở bài duyệt nhanh từ link email (?review_token=...) ngay cả trước khi đăng nhập
export function handleEmailReviewTokenOnLoad() {
  try {
    const initUrl = new URL(window.location.href);
    const reviewToken = (initUrl.searchParams.get('review_token') || '').trim();
    if (!reviewToken) return;
    initUrl.searchParams.delete('review_token');
    window.history.replaceState(null, '', initUrl.pathname + initUrl.search + initUrl.hash);
    window.setTimeout(() => {
      import('../features/review/email-review-view.js')
        .then((m) => m.openEmailReviewByToken(reviewToken))
        .catch(() => {});
    }, 260);
  } catch {
    // Bỏ qua nếu không đọc được URL
  }
}

async function resolveSubjectBySlug(slug) {
  const cleanSlug = String(slug || '').trim().toLowerCase();
  if (!cleanSlug) return null;

  const subjects = window.StudyData?.SUBJECTS || {};
  for (const [name, rec] of Object.entries(subjects)) {
    if (String(rec?.slug || '').toLowerCase() === cleanSlug || slugifySegment(name) === cleanSlug) {
      return { id: rec?.id || null, name, gradeId: rec?.gradeId ?? null };
    }
  }

  try {
    const sb = window.KV_SB;
    if (!sb) return null;
    const activeGrade = window.KV_ADAPTER?.getEffectiveGrade?.() || 12;
    const { data: rows } = await sb
      .from('subjects')
      .select('id, name, slug, grade_id, school_id')
      .eq('slug', cleanSlug)
      .is('school_id', null)
      .order('grade_id', { ascending: false });
    const list = Array.isArray(rows) ? rows : [];
    const picked = list.find((r) => Number(r.grade_id) === Number(activeGrade)) || list[0] || null;
    if (picked?.id) {
      return { id: picked.id, name: picked.name || '', gradeId: picked.grade_id ?? null };
    }
    const { data: anyRow } = await sb
      .from('subjects')
      .select('id, name, slug, grade_id')
      .eq('slug', cleanSlug)
      .limit(1)
      .maybeSingle();
    if (anyRow?.id) {
      return { id: anyRow.id, name: anyRow.name || '', gradeId: anyRow.grade_id ?? null };
    }
  } catch {
    // Bỏ qua lỗi phụ
  }
  return null;
}

export function openResolvedInitialRoute(route) {
  if (!route) return;
  if (route.type === 'code' && route.code) {
    import('../features/content/code-entry-view.js')
      .then((m) =>
        m.openShareLinkLanding({
          badgeText: 'Mở bài bằng mã',
          heading: `Đang mở mã ${String(route.code).toUpperCase()}`,
          subText: 'Đang xác thực mã chia sẻ và tải nội dung.',
          loadFn: () => window.KV_CONTENT?.openByCode?.(route.code),
        })
      )
      .catch(() => window.KV_CONTENT?.openByCode?.(route.code));
    return;
  }
  if (route.type === 'class_post' && route.id) {
    import('../features/content/code-entry-view.js')
      .then((m) =>
        m.openShareLinkLanding({
          badgeText: 'Bài giao lớp',
          heading: 'Đang mở bài tập lớp',
          subText: 'Đang tải nội dung bài giao lớp.',
          loadFn: () => window.KV_CONTENT?.openClassPostById?.(route.id),
        })
      )
      .catch(() => window.KV_CONTENT?.openClassPostById?.(route.id));
    return;
  }
  if (route.type === 'quiz_pool' || route.type === 'quiz_wrong') {
    resolveSubjectBySlug(route.slug).then((subObj) => {
      const initialTab = route.type === 'quiz_wrong' ? 'wrong' : 'bank';
      window.KV_CONTENT?.openStudyBank?.({
        subject: subObj?.name || '',
        subjectId: subObj?.id || null,
        gradeId: subObj?.gradeId ?? null,
        initialTab,
      });
    });
    return;
  }
  if (route.id) {
    import('../features/content/code-entry-view.js')
      .then((m) =>
        m.openShareLinkLanding({
          badgeText: 'Liên kết chia sẻ',
          heading: route.preferQuiz ? 'Đang mở bộ đề luyện tập' : 'Đang mở bài viết',
          subText: 'Đang tải nội dung...',
          loadFn: () => window.KV_CONTENT?.openById?.(route.id, { preferQuiz: route.preferQuiz }),
        })
      )
      .catch(() => window.KV_CONTENT?.openById?.(route.id, { preferQuiz: route.preferQuiz }));
  }
}

export function createDeepLinkCoordinator({ getLatestMe }) {
  let handledInitialRoute = false;

  function tryConsumeInitialDeepRoute() {
    if (handledInitialRoute) return false;
    if (!getLatestMe()?.id) return false;
    if (!window.KnowVersePortal?.state?.bootReady) return false;

    try {
      const route = consumeInitialContentRoute();
      if (!route) return false;
      handledInitialRoute = true;
      requestAnimationFrame(() => {
        openResolvedInitialRoute(route);
      });
      return true;
    } catch {
      return false;
    }
  }

  function bindPushClickListener() {
    if (typeof navigator === 'undefined' || !navigator.serviceWorker) return;
    navigator.serviceWorker.addEventListener('message', (event) => {
      const msg = event?.data;
      if (!msg || msg.type !== 'kv:push-click') return;
      if (!getLatestMe()?.id) return;
      const ref = msg.linkRef && typeof msg.linkRef === 'object' ? msg.linkRef : null;
      if (ref?.type === 'class_post' && ref.post_id) {
        window.KV_CONTENT?.openClassPostById?.(ref.post_id);
        return;
      }
      if (ref?.type === 'review') {
        window.KV_MANAGE?.open?.('review');
        return;
      }
      if (ref?.type === 'class_requests') {
        window.KV_MANAGE?.open?.('classes');
        return;
      }
      if (ref?.type === 'school_requests') {
        window.KV_MANAGE?.open?.('school');
        return;
      }
      if (ref?.type === 'revision' && ref.contribution_id) {
        window.KV_MY_POSTS?.openModal?.(ref.contribution_id);
        return;
      }
      if (typeof msg.url === 'string' && msg.url !== '/') {
        const parsed = parseInitialRouteInput(msg.url);
        if (parsed) {
          openResolvedInitialRoute(parsed);
          return;
        }
      }
      window.KV_PERSONAL?.openNotifications?.();
    });
  }

  return {
    tryConsumeInitialDeepRoute,
    bindPushClickListener,
    hasHandledInitialRoute: () => handledInitialRoute,
    reset: () => {
      handledInitialRoute = false;
    },
  };
}
