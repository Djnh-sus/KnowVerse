// src/features/content/reader-view.js — Màn Đọc bài (kiến thức, tóm tắt, file HTML artifact, bài đăng lớp) + Chấm sao + Báo lỗi + Hồ sơ tác giả.
import { getMe } from '../../app/session.js';
import { translateError } from '../../app/errors.js';
import { isMissingSchemaError } from '../../app/capabilities.js';
import { buildSubjectPageVars } from '../../app/subject-backdrop.js';
import { buildContentRoutePath, buildShareUrl, copyTextToClipboard } from '../../app/content-router.js';
import { pushNavLayer, removeNavLayer, NAV_PRIORITIES } from '../../app/nav-stack.js';
import { renderDoc, renderArtifact, resolveStorageSignedUrl } from '../editor/doc.js';
import { callWithPasswordConfirm } from '../editor/confirm-action.js';
import { recordLocalView, isLocalFavorite, checkFavoriteStatus, toggleFavoriteContribution } from './history-store.js';
import { openCenteredCodeEntryDialog } from './code-entry-view.js';
import { h, clearEl, svgEl, formatDate, formatDateTime, renderStateBox, swapLoadingToContent } from '../../ui/dom.js';
import { openOverlay, openConfirmDialog, attachScopedLenis } from '../../ui/modal.js';
import { showToast } from '../../ui/toast.js';

export function buildSubjectAccentVars(subjectName) {
  return buildSubjectPageVars(subjectName);
}

export function createContributionRatingWidget({
  contributionId = null,
  authorId = null,
  initialMyStars = 0,
  compact = false,
  promptText = 'Chấm sao đánh giá bài viết này:',
  ownText = 'Đây là bài đóng góp của bạn.',
  onRated = null,
} = {}) {
  const sb = window.KV_SB;
  const me = getMe();
  if (!sb || !contributionId) return null;

  const isOwnPost = Boolean(me?.id && authorId && me.id === authorId);
  if (isOwnPost) {
    if (compact) return null;
    const bar = h('div', { className: 'kv-reader-rating-bar' });
    bar.appendChild(h('span', { className: 'kv-app-meta' }, ownText));
    return bar;
  }

  let currentMyStars = Number(initialMyStars) || 0;
  const starWrap = h('div', {
    className: 'kv-star-picker',
    role: 'radiogroup',
    'aria-label': 'Chấm sao đánh giá',
  });
  const starLabel = h(
    'span',
    { className: 'kv-app-meta' },
    currentMyStars > 0 ? `Bạn đã chấm ${currentMyStars}/5 sao` : promptText
  );

  let compactTriggerBtn = null;
  let compactLabelSpan = null;
  let closeCompactPopover = null;

  const syncStarsUI = () => {
    starBtns.forEach((b, idx) => {
      const lit = idx + 1 <= currentMyStars;
      b.classList.toggle('is-lit', lit);
      b.setAttribute('aria-checked', String(idx + 1 === currentMyStars));
    });
    starLabel.textContent = currentMyStars > 0 ? `Bạn đã chấm ${currentMyStars}/5 sao` : promptText;
    if (compactTriggerBtn && compactLabelSpan) {
      compactLabelSpan.textContent = currentMyStars > 0 ? `★ ${currentMyStars}/5` : '★ Đánh giá';
      compactTriggerBtn.classList.toggle('is-rated', currentMyStars > 0);
      compactTriggerBtn.setAttribute(
        'aria-label',
        currentMyStars > 0 ? `Đã chấm ${currentMyStars}/5 sao, bấm để đổi` : 'Chấm sao đánh giá'
      );
    }
  };

  const starBtns = [1, 2, 3, 4, 5].map((starVal) =>
    h(
      'button',
      {
        type: 'button',
        role: 'radio',
        className: `kv-star-pick-btn${starVal <= currentMyStars ? ' is-lit' : ''}`,
        'aria-label': `${starVal} sao`,
        'aria-checked': String(starVal === currentMyStars),
        onClick: async () => {
          starBtns.forEach((b) => { b.disabled = true; });
          try {
            const { error: rateErr } = await sb.rpc('rate_contribution', {
              p_contribution: contributionId,
              p_stars: starVal,
            });
            if (rateErr) throw rateErr;
            currentMyStars = starVal;
            syncStarsUI();
            closeCompactPopover?.();
            showToast(`Đã chấm ${starVal} sao!`);
            window.KV_ADAPTER?.invalidateDataCache?.();
            window.KV_ADAPTER?.reload?.();
            onRated?.(starVal);
          } catch (err) {
            showToast(translateError(err));
          } finally {
            starBtns.forEach((b) => { b.disabled = false; });
          }
        },
      },
      '★'
    )
  );

  starWrap.append(...starBtns);

  const loadExistingRating = (hostCheckEl) => {
    if (!me?.id || currentMyStars) return;
    Promise.resolve(
      sb
        .from('contribution_ratings')
        .select('stars')
        .eq('contribution_id', contributionId)
        .eq('user_id', me.id)
        .maybeSingle()
    )
      .then((res) => {
        const s = Number(res?.data?.stars || 0);
        if (s > 0 && hostCheckEl.isConnected && !currentMyStars) {
          currentMyStars = s;
          syncStarsUI();
        }
      })
      .catch(() => {});
  };

  if (compact) {
    let popOpen = false;
    compactLabelSpan = h('span', null, currentMyStars > 0 ? `★ ${currentMyStars}/5` : '★ Đánh giá');
    const chevSpan = h('span', { className: 'kv-star-dd-chev', 'aria-hidden': 'true' }, '▾');
    compactTriggerBtn = h(
      'button',
      {
        type: 'button',
        className: `kv-app-btn is-ghost is-sm kv-star-dd-btn${currentMyStars > 0 ? ' is-rated' : ''}`,
        'aria-haspopup': 'true',
        'aria-expanded': 'false',
        'aria-label': currentMyStars > 0 ? `Đã chấm ${currentMyStars}/5 sao, bấm để đổi` : 'Chấm sao đánh giá',
      },
      compactLabelSpan,
      chevSpan
    );

    const popover = h(
      'div',
      { className: 'kv-star-dd-popover', role: 'dialog', 'aria-label': 'Chấm sao đánh giá', hidden: true },
      starLabel,
      starWrap
    );

    const positionPopover = () => {
      if (!popOpen) return;
      if (!compactTriggerBtn.isConnected) {
        closePop();
        return;
      }
      const rect = compactTriggerBtn.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const popW = Math.min(236, vw - 16);
      let left = rect.left;
      if (left + popW > vw - 8) left = Math.max(8, vw - popW - 8);
      const top = Math.min(rect.bottom + 6, Math.max(8, vh - 110));
      popover.style.width = `${Math.round(popW)}px`;
      popover.style.left = `${Math.round(left)}px`;
      popover.style.top = `${Math.round(top)}px`;
    };

    const ratingNavId = 'kv-reader-rating-popover';
    const onDocDown = (e) => {
      if (!popOpen) return;
      if (compactTriggerBtn.contains(e.target) || popover.contains(e.target)) return;
      closePop();
    };
    const onViewport = () => positionPopover();

    const closePop = () => {
      if (!popOpen) return;
      popOpen = false;
      removeNavLayer(ratingNavId);
      popover.hidden = true;
      popover.remove();
      compactTriggerBtn.classList.remove('is-open');
      compactTriggerBtn.setAttribute('aria-expanded', 'false');
      document.removeEventListener('pointerdown', onDocDown, true);
      window.removeEventListener('resize', onViewport);
      window.removeEventListener('scroll', onViewport, true);
    };
    closeCompactPopover = closePop;

    const openPop = () => {
      if (popOpen) return;
      popOpen = true;
      if (!popover.isConnected) document.body.appendChild(popover);
      popover.hidden = false;
      compactTriggerBtn.classList.add('is-open');
      compactTriggerBtn.setAttribute('aria-expanded', 'true');
      positionPopover();
      document.addEventListener('pointerdown', onDocDown, true);
      window.addEventListener('resize', onViewport, { passive: true });
      window.addEventListener('scroll', onViewport, true);
      pushNavLayer({
        id: ratingNavId,
        priority: NAV_PRIORITIES.POPOVER,
        trackHistory: false,
        isOpen: () => popOpen && compactTriggerBtn.isConnected,
        onBack: () => {
          closePop();
          compactTriggerBtn.focus({ preventScroll: true });
        },
      });
    };

    compactTriggerBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (popOpen) closePop();
      else openPop();
    });

    const wrap = h('div', { className: 'kv-star-dd' }, compactTriggerBtn);
    wrap.kvClosePopover = closePop;
    loadExistingRating(wrap);
    return wrap;
  }

  loadExistingRating(starWrap);
  const bar = h('div', { className: 'kv-reader-rating-bar' });
  bar.append(starLabel, starWrap);
  return bar;
}

function iconShareLink() {
  return svgEl('0 0 24 24', [
    { d: 'M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71' },
    { d: 'M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71' },
  ], { strokeWidth: 2 });
}

export function createShareActionButton({
  contributionId = null,
  classPostId = null,
  kind = 'knowledge',
  visibility = 'scope',
  scope = 'public',
  state = 'active',
  hasPublished = true,
  accessCode = null,
  authorId = null,
  me = null,
} = {}) {
  const isClassPost = Boolean(classPostId);
  if (!isClassPost) {
    if (!contributionId || state !== 'active' || !hasPublished) return null;
    if (visibility === 'private') return null;
  }

  const isOwnOrAdmin = Boolean(me?.isAdmin || (me?.id && authorId && me.id === authorId));
  if (!isClassPost && visibility === 'unlisted') {
    if (!isOwnOrAdmin || !accessCode) return null;
  }

  const shareUrl = isClassPost
    ? buildShareUrl('class_post', classPostId)
    : visibility === 'unlisted'
      ? buildShareUrl(kind, contributionId, { accessCode })
      : buildShareUrl(kind, contributionId);

  if (!shareUrl) return null;

  return h(
    'button',
    {
      type: 'button',
      className: 'kv-page-share-btn',
      title: 'Chia sẻ liên kết',
      'aria-label': 'Chia sẻ liên kết',
      onClick: async () => {
        const ok = await copyTextToClipboard(shareUrl);
        if (!ok) {
          showToast('Không sao chép được liên kết. Hãy thử lại.');
          return;
        }
        if (!isClassPost && visibility === 'unlisted' && accessCode) {
          showToast(`Đã sao chép liên kết chia sẻ (Mã: ${accessCode}).`);
        } else if (isClassPost || scope === 'class') {
          showToast('Đã sao chép liên kết bài viết (chỉ thành viên lớp mới xem được).');
        } else if (scope === 'school') {
          showToast('Đã sao chép liên kết bài viết (chỉ thành viên trường mới xem được).');
        } else {
          showToast(kind === 'quiz' ? 'Đã sao chép liên kết bộ đề.' : 'Đã sao chép liên kết bài viết.');
        }
      },
    },
    iconShareLink(),
    h('span', { className: 'kv-page-share-label' }, 'Chia sẻ')
  );
}

export async function openPublicProfileCard(userId, fallbackName = 'Thành viên') {
  if (!userId || !window.KV_SB) return;
  const sb = window.KV_SB;

  openOverlay({
    title: 'Hồ sơ thành viên',
    size: 'narrow',
    renderBody(body) {
      body.appendChild(renderStateBox('loading', 'Đang tải hồ sơ...'));

      (async () => {
        let card = null;
        const rpcRes = await sb.rpc('profile_card', { p_user: userId });
        if (!rpcRes.error && rpcRes.data) {
          card = rpcRes.data;
        } else if (isMissingSchemaError(rpcRes.error)) {
          const pRes = await sb
            .from('profiles')
            .select('id, display_name, avatar_path, role, created_at')
            .eq('id', userId)
            .maybeSingle();
          if (pRes.data) {
            card = {
              user_id: pRes.data.id,
              display_name: pRes.data.display_name,
              avatar_path: pRes.data.avatar_path,
              bio: null,
              is_teacher: false,
              joined_at: pRes.data.created_at,
              approved_posts: 0,
              avg_rating: null,
              school_name: null,
            };
          }
        }

        clearEl(body);
        if (!card) {
          body.appendChild(renderStateBox('error', 'Không tìm thấy hồ sơ người dùng này.'));
          return;
        }

        const name = card.display_name || fallbackName;
        const initialChar = (Array.from(String(name).trim())[0] || 'B').toUpperCase();
        const avatarBox = h('div', { className: 'kv-profile-avatar' }, initialChar);
        if (card.avatar_path) {
          const mountAvt = (url) => {
            const img = h('img', {
              src: url,
              alt: name,
              style: { width: '100%', height: '100%', borderRadius: '50%', objectFit: 'cover' },
            });
            img.onerror = () => {
              avatarBox.replaceChildren();
              avatarBox.textContent = initialChar;
            };
            avatarBox.replaceChildren(img);
          };
          const syncUrl = window.KV_PROFILE?.getCachedAvatarUrlSync?.(card.avatar_path);
          if (syncUrl) {
            mountAvt(syncUrl);
          } else {
            const resolver = window.KV_PROFILE?.resolveAvatarUrl
              ? window.KV_PROFILE.resolveAvatarUrl(card.avatar_path)
              : resolveStorageSignedUrl('avatars', card.avatar_path);
            Promise.resolve(resolver)
              .then((url) => {
                if (url && avatarBox.isConnected) mountAvt(url);
              })
              .catch(() => {});
          }
        }

        const pills = [];
        const roleBadges = Array.isArray(card.role_badges) ? card.role_badges : [];
        if (roleBadges.length > 0) {
          roleBadges.forEach((b) => {
            if (b?.label) {
              pills.push(
                h('span', { className: 'kv-role-chip', dataset: { roleKind: b.kind || '' } }, b.label)
              );
            }
          });
        } else {
          if (card.is_teacher) {
            pills.push(
              h(
                'span',
                { className: 'kv-role-chip', dataset: { roleKind: 'teacher' } },
                card.school_name ? `Giáo viên · ${card.school_name}` : 'Giáo viên'
              )
            );
          }
          if (card.school_name) pills.push(h('span', { className: 'kv-chip' }, card.school_name));
        }
        pills.push(h('span', { className: 'kv-chip' }, `Tham gia: ${formatDate(card.joined_at)}`));

        const statsRow = h(
          'div',
          { className: 'kv-stat-grid', style: { marginTop: '14px' } },
          h(
            'div',
            { className: 'kv-stat-box' },
            h('span', { className: 'kv-stat-val' }, String(card.approved_posts ?? 0)),
            h('span', { className: 'kv-stat-lbl' }, 'Bài đã duyệt')
          ),
          h(
            'div',
            { className: 'kv-stat-box' },
            h('span', { className: 'kv-stat-val' }, card.avg_rating != null ? `★ ${Number(card.avg_rating).toFixed(1)}` : 'Chưa có'),
            h('span', { className: 'kv-stat-lbl' }, 'Sao trung bình')
          )
        );

        await swapLoadingToContent(body, () => {
          body.append(
            h(
              'div',
              { className: 'kv-profile-card', style: { marginBottom: '0' } },
              avatarBox,
              h(
                'div',
                { className: 'kv-profile-info' },
                h('h3', { className: 'kv-profile-name' }, name),
                card.bio
                  ? h('p', { className: 'kv-app-desc', style: { marginBottom: '8px' } }, card.bio)
                  : h('p', { className: 'kv-app-meta', style: { marginBottom: '8px' } }, 'Chưa có giới thiệu.'),
                h('div', { className: 'kv-pill-row' }, pills)
              )
            ),
            statsRow
          );
        });
      })();
    },
  });
}

export function openReportContributionDialog({
  contributionId = null,
  questionId = null,
  systemQuestionId = null,
  title = '',
}) {
  const me = getMe();
  const sb = window.KV_SB;
  if (!me?.id || !sb) {
    showToast('Bạn cần đăng nhập.');
    return;
  }

  const isQuestionReport = Boolean(questionId || systemQuestionId);

  openConfirmDialog({
    title: isQuestionReport ? 'Báo lỗi câu hỏi' : 'Báo lỗi / báo cáo bài viết',
    message: title ? `Nội dung: ${title}` : 'Mô tả ngắn gọn lỗi kiến thức, công thức hỏng hoặc nội dung không phù hợp (từ 1 đến 1000 ký tự).',
    confirmText: 'Gửi báo cáo',
    inputLabel: 'Lý do báo lỗi',
    inputPlaceholder: 'Ví dụ: Công thức ở mục 2 sai dấu, đáp án câu 3 bị nhầm...',
    inputRequired: true,
    async onConfirm(reason) {
      const clean = String(reason || '').trim().slice(0, 1000);
      const payload = {
        reporter_id: me.id,
        reason: clean,
        contribution_id: isQuestionReport ? null : contributionId,
        question_id: systemQuestionId ? null : (questionId || null),
        system_question_id: systemQuestionId || null,
      };
      const { error } = await sb.from('reports').insert(payload);
      if (error) {
        throw new Error(translateError(error));
      }
      showToast('Đã gửi báo lỗi thành công.');
      return true;
    },
  });
}

function canModerateContribution(me, meta) {
  if (!me || !meta) return false;
  if (me.isAdmin) return true;
  if (meta.visibility === 'private') return false;

  const scope = meta.scope || 'public';
  const schoolId = meta.school_id || null;
  const classId = meta.class_id || null;
  const subjectId = meta.subject_id || meta.lessons?.subject_id || null;

  if (scope === 'school' || scope === 'class') {
    if (schoolId && me.managedSchoolIds?.includes(schoolId)) return true;
    if (
      schoolId &&
      subjectId &&
      me.schoolSubjectEntries?.some((e) => e.school_id === schoolId && e.subject_id === subjectId)
    ) {
      return true;
    }
  }
  if (scope === 'class' && classId && Array.isArray(me.classes)) {
    if (me.classes.some((c) => c.class_id === classId && c.my_role === 'homeroom')) return true;
    if (
      subjectId &&
      me.classes.some((c) => c.class_id === classId && c.my_role === 'subject_teacher' && c.subject_id === subjectId)
    ) {
      return true;
    }
  }
  return false;
}

function createArtifactLoadingVeil(parentEl) {
  const mountedAt = Date.now();
  const veilEl = h(
    'div',
    { className: 'kv-artifact-veil' },
    renderStateBox('loading', 'Đang tải trang tương tác...')
  );
  parentEl?.appendChild(veilEl);

  let settled = false;
  let safetyTimer = 0;
  let holdTimer = 0;
  let removeTimer = 0;
  let raf1 = 0;
  let raf2 = 0;

  const clearTimers = () => {
    clearTimeout(safetyTimer);
    clearTimeout(holdTimer);
    clearTimeout(removeTimer);
    if (raf1) cancelAnimationFrame(raf1);
    if (raf2) cancelAnimationFrame(raf2);
    safetyTimer = 0;
    holdTimer = 0;
    removeTimer = 0;
    raf1 = 0;
    raf2 = 0;
  };

  const fadeOutNow = () => {
    if (settled) return;
    settled = true;
    clearTimers();
    if (!veilEl.isConnected) return;
    veilEl.classList.add('is-out');
    removeTimer = setTimeout(() => {
      veilEl.remove();
    }, 360);
  };

  return {
    armSafetyTimeout(ms = 4500) {
      clearTimeout(safetyTimer);
      safetyTimer = setTimeout(fadeOutNow, ms);
    },
    reveal() {
      if (settled) return;
      clearTimeout(safetyTimer);
      const waitHold = Math.max(0, 290 - (Date.now() - mountedAt));
      holdTimer = setTimeout(() => {
        raf1 = requestAnimationFrame(() => {
          raf2 = requestAnimationFrame(fadeOutNow);
        });
      }, waitHold);
    },
    destroy() {
      settled = true;
      clearTimers();
      veilEl.remove();
    },
  };
}

function buildArtifactFloatBar(modal) {
  const barEl = h(
    'div',
    { className: 'kv-artifact-float-bar', hidden: true },
    h(
      'button',
      {
        type: 'button',
        className: 'kv-app-btn is-ghost is-sm',
        onClick: () => modal.requestClose(),
      },
      '← Quay về'
    ),
    h(
      'button',
      {
        type: 'button',
        className: 'kv-app-btn is-ghost is-sm',
        onClick: () => {
          modal.panel.classList.remove('is-bar-hidden');
          barEl.hidden = true;
        },
      },
      'Hiện thanh'
    )
  );
  return barEl;
}

export function openContributionReader(cardInfo, context = {}) {
  const sb = window.KV_SB;
  const me = getMe();
  if (!sb) return;

  const {
    subjectId = cardInfo.subject_id || null,
    subjectName = '',
    lessonTitle = '',
    kind = cardInfo.kind || 'knowledge',
    onRated = null,
    onModerated = null,
  } = context;

  const contributionId = cardInfo.contribution_id || cardInfo.contributionId;
  const initialRevisionId = cardInfo.revision_id || cardInfo.revisionId;
  const initialIsArtifact = kind === 'artifact';

  openOverlay({
    title: cardInfo.title || 'Đọc bài',
    subtitle: [subjectName, lessonTitle].filter(Boolean).join(' · '),
    size: 'page',
    subjectPill: subjectName,
    routePath: buildContentRoutePath('contribution', contributionId),
    accentVars: buildSubjectAccentVars(subjectName),
    renderBody(body, modal) {
      const stage = h('div', { className: 'kv-manage-stage kv-reader-stage' });
      const scrollWrap = h('div', { className: 'kv-manage-scroll', 'data-lenis-prevent': '' });
      const host = h('div', { className: 'kv-reader-host' });
      scrollWrap.appendChild(host);
      stage.appendChild(scrollWrap);
      body.appendChild(stage);

      let artifactVeil = null;
      if (initialIsArtifact) {
        modal.setArtifactFullscreen(true);
        artifactVeil = createArtifactLoadingVeil(modal.overlay);
        artifactVeil.armSafetyTimeout(5500);
      } else {
        host.appendChild(renderStateBox('loading', 'Đang mở nội dung bài...'));
      }

      let lenisCtrl = null;
      let artifactCleanup = null;
      let floatBarEl = null;

      modal.onCleanup(() => {
        lenisCtrl?.destroy?.();
        artifactCleanup?.();
        artifactVeil?.destroy?.();
        floatBarEl?.remove?.();
      });

      (async () => {
        try {
          let revId = initialRevisionId;
          let authorId = cardInfo.author_id || cardInfo.authorId || null;
          let actualKind = kind;
          let contribMeta = null;
          let rev = null;

          const fetchContribMeta = async () => {
            if (!contributionId) return null;
            let res = await sb
              .from('contributions')
              .select('id, subject_id, author_id, kind, scope, school_id, class_id, visibility, access_code, state, published_revision_id, lessons(subject_id)')
              .eq('id', contributionId)
              .maybeSingle();
            if (res.error && isMissingSchemaError(res.error)) {
              res = await sb
                .from('contributions')
                .select('id, author_id, kind, published_revision_id')
                .eq('id', contributionId)
                .maybeSingle();
            }
            return res.data || null;
          };

          if (revId) {
            const [revRes, cData] = await Promise.all([
              sb
                .from('revisions')
                .select('id, contribution_id, title, body, reviewed_at')
                .eq('id', revId)
                .maybeSingle(),
              fetchContribMeta(),
            ]);
            if (revRes.error || !revRes.data) throw revRes.error || new Error('not_found');
            rev = revRes.data;
            contribMeta = cData;
            if (cData) {
              authorId = authorId || cData.author_id || null;
              actualKind = cData.kind || actualKind;
            }
          } else {
            contribMeta = await fetchContribMeta();
            if (contribMeta) {
              revId = contribMeta.published_revision_id;
              authorId = authorId || contribMeta.author_id || null;
              actualKind = contribMeta.kind || actualKind;
            }
            if (!revId) {
              artifactVeil?.destroy?.();
              artifactVeil = null;
              modal.setArtifactFullscreen(false);
              clearEl(host);
              host.appendChild(renderStateBox('error', 'Bài này hiện chưa có phiên bản công khai.'));
              return;
            }
            const { data: revData, error: revErr } = await sb
              .from('revisions')
              .select('id, contribution_id, title, body, reviewed_at')
              .eq('id', revId)
              .maybeSingle();
            if (revErr || !revData) throw revErr || new Error('not_found');
            rev = revData;
          }

          modal.setTitle(rev.title || cardInfo.title || 'Bài học', [subjectName, lessonTitle].filter(Boolean).join(' · '));

          // Ghi nhận 1 lượt xem (server tự bỏ qua nếu tác giả tự mở)
          if (contributionId) {
            Promise.resolve(sb.rpc('record_view', { p_contribution: contributionId })).catch(() => {});
            recordLocalView({
              contributionId,
              revisionId: rev.id,
              title: rev.title,
              kind: actualKind,
              subjectName,
              lessonTitle,
              authorName: cardInfo.author_name || '',
            });
          }

          // Thanh thông tin tác giả + thao tác Yêu thích / Báo lỗi / Kiểm duyệt theo ma trận 2.4
          const authorName = cardInfo.author_name || 'Ẩn danh';
          const authorBtn = authorId
            ? h(
                'button',
                {
                  type: 'button',
                  className: 'kv-author-link',
                  onClick: () => openPublicProfileCard(authorId, authorName),
                },
                `Tác giả: ${authorName}`
              )
            : h('span', { className: 'kv-app-meta' }, `Tác giả: ${authorName}`);

          let favState = isLocalFavorite(contributionId);
          const favBtn = h(
            'button',
            {
              type: 'button',
              className: `kv-app-btn is-ghost is-sm${favState ? ' is-fav-on' : ''}`,
              onClick: async () => {
                favBtn.disabled = true;
                try {
                  favState = await toggleFavoriteContribution({
                    contributionId,
                    revisionId: rev.id,
                    title: rev.title,
                    kind: actualKind,
                    subjectName,
                    lessonTitle,
                  });
                  favBtn.classList.toggle('is-fav-on', favState);
                  favBtn.textContent = favState ? '★ Đã yêu thích' : '☆ Yêu thích';
                  showToast(favState ? 'Đã lưu vào mục Yêu thích' : 'Đã bỏ khỏi Yêu thích');
                } finally {
                  favBtn.disabled = false;
                }
              },
            },
            favState ? '★ Đã yêu thích' : '☆ Yêu thích'
          );

          if (contributionId) {
            checkFavoriteStatus(contributionId)
              .then((on) => {
                favState = Boolean(on);
                if (favBtn.isConnected) {
                  favBtn.classList.toggle('is-fav-on', favState);
                  favBtn.textContent = favState ? '★ Đã yêu thích' : '☆ Yêu thích';
                }
              })
              .catch(() => {});
          }

          const reportBtn = h(
            'button',
            {
              type: 'button',
              className: 'kv-app-btn is-ghost is-sm',
              onClick: () => openReportContributionDialog({ contributionId, title: rev.title }),
            },
            'Báo lỗi'
          );

          const shareBtn = contribMeta
            ? createShareActionButton({
                contributionId,
                kind: actualKind,
                visibility: contribMeta.visibility || 'scope',
                scope: contribMeta.scope || cardInfo.scope || 'public',
                state: contribMeta.state || 'active',
                hasPublished: Boolean(contribMeta.published_revision_id),
                accessCode: contribMeta.access_code || null,
                authorId,
                me,
              })
            : null;

          const isOwnPost = Boolean(me?.id && authorId && me.id === authorId);
          const canMod =
            Boolean(contributionId && contribMeta && !isOwnPost) &&
            canModerateContribution(me, {
              ...contribMeta,
              subject_id: subjectId || contribMeta.subject_id || contribMeta.lessons?.subject_id || null,
            });

          const modHideBtn = canMod
            ? h(
                'button',
                {
                  type: 'button',
                  className: 'kv-app-btn is-ghost is-sm',
                  onClick: () => {
                    const nextHidden = contribMeta.state !== 'hidden';
                    openConfirmDialog({
                      title: nextHidden ? 'Ẩn bài viết này?' : 'Hiện lại bài viết này?',
                      message: nextHidden
                        ? `Ẩn "${rev.title || 'bài viết này'}" khỏi danh sách hiển thị?`
                        : `Hiện lại "${rev.title || 'bài viết này'}" cho người học?`,
                      confirmText: nextHidden ? 'Ẩn bài' : 'Hiện lại',
                      danger: nextHidden,
                      onConfirm: async () => {
                        const { error: sErr } = await sb.rpc('set_contribution_state', {
                          p_contribution: contributionId,
                          p_state: nextHidden ? 'hidden' : 'active',
                        });
                        if (sErr) {
                          showToast(translateError(sErr));
                          return false;
                        }
                        showToast(nextHidden ? 'Đã ẩn bài viết.' : 'Đã hiện lại bài viết.');
                        onModerated?.();
                        modal.close();
                        return true;
                      },
                    });
                  },
                },
                contribMeta.state === 'hidden' ? 'Hiện lại' : 'Ẩn bài'
              )
            : null;

          const modDelBtn = canMod
            ? h(
                'button',
                {
                  type: 'button',
                  className: 'kv-app-btn is-danger is-sm',
                  onClick: () => {
                    openConfirmDialog({
                      title: 'Xóa bài viết này?',
                      message: `Xóa "${rev.title || 'bài viết này'}" khỏi phạm vi quản lý? Thao tác không thể hoàn tác.`,
                      confirmText: 'Xóa bài',
                      danger: true,
                      onConfirm: async () => {
                        const res = await callWithPasswordConfirm(() =>
                          sb.rpc('delete_contribution', { p_contribution: contributionId })
                        );
                        if (res?.cancelled) return false;
                        if (res?.error) {
                          showToast(translateError(res.error));
                          return false;
                        }
                        showToast('Đã xóa bài viết.');
                        onModerated?.();
                        modal.close();
                        return true;
                      },
                    });
                  },
                },
                'Xóa bài'
              )
            : null;

          const isArtifactView = actualKind === 'artifact' || (rev.body && typeof rev.body.html === 'string');

          // Thanh chấm sao 1–5 (ẩn với chính tác giả)
          const initialMyStars = Number(cardInfo.my_stars) || 0;

          if (isArtifactView) {
            modal.setArtifactFullscreen(true);
            if (!artifactVeil) {
              artifactVeil = createArtifactLoadingVeil(modal.overlay);
            }
            artifactVeil.armSafetyTimeout(4500);

            const compactStars = createContributionRatingWidget({
              contributionId,
              authorId,
              initialMyStars,
              compact: true,
              onRated,
            });
            if (compactStars?.kvClosePopover) {
              modal.onCleanup(() => compactStars.kvClosePopover());
            }
            const hideBarBtn = h(
              'button',
              {
                type: 'button',
                className: 'kv-app-btn is-ghost is-sm',
                onClick: () => {
                  compactStars?.kvClosePopover?.();
                  modal.panel.classList.add('is-bar-hidden');
                  if (floatBarEl) floatBarEl.hidden = false;
                },
              },
              'Toàn trang'
            );

            modal.setHeaderExtra(authorBtn, compactStars, shareBtn, favBtn, reportBtn, modHideBtn, modDelBtn, hideBarBtn);
            floatBarEl = buildArtifactFloatBar(modal);

            clearEl(body);
            const artifactHost = h('div', { className: 'kv-artifact-full-host' });
            body.append(artifactHost, floatBarEl);
            artifactCleanup = renderArtifact(rev.body, artifactHost, {
              fullscreen: true,
              onLoad: () => artifactVeil?.reveal(),
            });
            return;
          }

          if (artifactVeil) {
            artifactVeil.destroy();
            artifactVeil = null;
            modal.setArtifactFullscreen(false);
          }

          const metaBar = h(
            'div',
            { className: 'kv-reader-meta-bar' },
            h(
              'div',
              { className: 'kv-reader-meta-left' },
              authorBtn,
              rev.reviewed_at ? h('span', { className: 'kv-app-meta' }, `· Cập nhật ${formatDate(rev.reviewed_at)}`) : null
            ),
            h('div', { className: 'kv-reader-meta-actions' }, shareBtn, favBtn, reportBtn, modHideBtn, modDelBtn)
          );

          const tocSlot = h('nav', { className: 'kv-reader-toc', 'aria-label': 'Mục lục bài viết', hidden: true });
          const articleEl = h('article', { className: 'kv-reader-article' });

          const { headings } = renderDoc(rev.body, articleEl);
          if (headings.length >= 2) {
            tocSlot.hidden = false;
            tocSlot.appendChild(h('span', { className: 'kv-reader-toc-label' }, 'Mục lục:'));
            for (const hd of headings) {
              tocSlot.appendChild(
                h(
                  'button',
                  {
                    type: 'button',
                    className: `kv-reader-toc-item is-h${hd.level}`,
                    onClick: () => {
                      const targetEl = articleEl.querySelector(`#${hd.id}`);
                      if (!targetEl) return;
                      if (lenisCtrl?.instance) {
                        lenisCtrl.instance.scrollTo(targetEl, { offset: -12, duration: 0.45 });
                      } else {
                        targetEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
                      }
                    },
                  },
                  hd.text
                )
              );
            }
          }

          const ratingBar = createContributionRatingWidget({
            contributionId,
            authorId,
            initialMyStars,
            compact: false,
            promptText: 'Chấm sao đánh giá bài viết này:',
            ownText: 'Đây là bài đóng góp của bạn.',
            onRated,
          });

          await swapLoadingToContent(host, () => {
            host.append(...[metaBar, tocSlot, articleEl, ratingBar].filter(Boolean));
            lenisCtrl = attachScopedLenis(scrollWrap, host);
          });
        } catch (err) {
          artifactVeil?.destroy?.();
          artifactVeil = null;
          modal.setArtifactFullscreen(false);
          if (!host.isConnected) {
            clearEl(body);
            body.appendChild(stage);
          }
          clearEl(host);
          host.appendChild(renderStateBox('error', translateError(err)));
        }
      })();
    },
  });
}

export function openClassPostReader(post, subjectName = '') {
  openOverlay({
    title: post.title || 'Thông báo lớp',
    subtitle: post.due_at ? `${subjectName} · Hạn nộp: ${formatDateTime(post.due_at)}` : subjectName,
    size: 'page',
    subjectPill: subjectName,
    routePath: buildContentRoutePath('class_post', post?.id),
    accentVars: buildSubjectAccentVars(subjectName),
    renderBody(body, modal) {
      const shareBtn = createShareActionButton({
        classPostId: post?.id || null,
        scope: 'class',
      });
      if (shareBtn) modal.setHeaderExtra(shareBtn);

      const stage = h('div', { className: 'kv-manage-stage' });
      const scrollWrap = h('div', { className: 'kv-manage-scroll', 'data-lenis-prevent': '' });
      const host = h('div', { className: 'kv-reader-host' });
      const articleEl = h('article', { className: 'kv-reader-article' });

      if (post.body) {
        renderDoc(post.body, articleEl);
      } else {
        articleEl.appendChild(h('p', { className: 'kv-app-desc' }, 'Không có mô tả chi tiết.'));
      }

      host.appendChild(articleEl);

      if (post.contribution_id) {
        host.appendChild(
          h(
            'div',
            { className: 'kv-app-actions-end', style: { marginTop: '16px' } },
            h(
              'button',
              {
                type: 'button',
                className: 'kv-app-btn is-primary',
                onClick: async () => {
                  const sb = window.KV_SB;
                  if (!sb) return;
                  const { data } = await sb
                    .from('contributions')
                    .select('id, subject_id, lesson_id, kind, published_revision_id, author_id')
                    .eq('id', post.contribution_id)
                    .maybeSingle();
                  if (!data?.published_revision_id) {
                    showToast('Tài liệu đính kèm chưa sẵn sàng.');
                    return;
                  }
                  if (data.kind === 'quiz') {
                    window.KV_CONTENT?.openQuizSet?.({
                      contributionId: data.id,
                      revisionId: data.published_revision_id,
                      subjectId: data.subject_id || post.subject_id || null,
                      lessonId: data.lesson_id,
                      title: post.title,
                      subjectName,
                      classPostMeta: {
                        postId: post.id,
                        dueAt: post.due_at || null,
                        maxAttempts: post.max_attempts ?? null,
                        createdAt: post.created_at || null,
                        body: post.body || null,
                      },
                    });
                  } else {
                    openContributionReader(
                      {
                        contribution_id: data.id,
                        revision_id: data.published_revision_id,
                        author_id: data.author_id,
                        title: post.title,
                        kind: data.kind,
                      },
                      { subjectId: data.subject_id || null, subjectName }
                    );
                  }
                },
              },
              'Mở bài đính kèm'
            )
          )
        );
      }

      scrollWrap.appendChild(host);
      stage.appendChild(scrollWrap);
      body.appendChild(stage);

      const lenisCtrl = attachScopedLenis(scrollWrap, host);
      modal.onCleanup(() => lenisCtrl?.destroy?.());
    },
  });
}

export async function openClassPostDirect(post, subjectName = '') {
  if (!post) return false;
  if (!post.contribution_id) {
    openClassPostReader(post, subjectName);
    return true;
  }

  const sb = window.KV_SB;
  if (!sb) {
    openClassPostReader(post, subjectName);
    return true;
  }

  try {
    const { data, error } = await sb
      .from('contributions')
      .select('id, subject_id, lesson_id, kind, published_revision_id, author_id')
      .eq('id', post.contribution_id)
      .maybeSingle();

    if (error || !data?.published_revision_id) {
      openClassPostReader(post, subjectName);
      return true;
    }

    if (data.kind === 'quiz') {
      window.KV_CONTENT?.openQuizSet?.({
        contributionId: data.id,
        revisionId: data.published_revision_id,
        subjectId: data.subject_id || post.subject_id || null,
        lessonId: data.lesson_id || null,
        title: post.title || 'Bài tập lớp',
        subjectName,
        classPostMeta: {
          postId: post.id,
          dueAt: post.due_at || null,
          maxAttempts: post.max_attempts ?? null,
          createdAt: post.created_at || null,
          body: post.body || null,
        },
      });
      return true;
    }

    openContributionReader(
      {
        contribution_id: data.id,
        revision_id: data.published_revision_id,
        author_id: data.author_id || null,
        title: post.title || 'Bài giảng lớp',
        kind: data.kind,
      },
      {
        subjectId: data.subject_id || post.subject_id || null,
        subjectName,
        kind: data.kind,
      }
    );
    return true;
  } catch {
    openClassPostReader(post, subjectName);
    return true;
  }
}

export async function openClassPostById(postId) {
  const sb = window.KV_SB;
  const cleanId = String(postId || '').trim();
  if (!sb || !cleanId) return false;
  try {
    let res = await sb
      .from('class_posts')
      .select('id, class_id, subject_id, author_id, kind, section, title, body, due_at, max_attempts, contribution_id, state, created_at, subjects(name)')
      .eq('id', cleanId)
      .maybeSingle();
    if (res.error && isMissingSchemaError(res.error)) {
      res = await sb
        .from('class_posts')
        .select('id, class_id, subject_id, author_id, kind, section, title, body, due_at, contribution_id, state, created_at, subjects(name)')
        .eq('id', cleanId)
        .maybeSingle();
    }
    const { data, error } = res;
    if (error || !data) {
      window.__kvPendingDeepRoute = null;
      showToast(translateError(error, 'Không tìm thấy bài giao lớp hoặc bạn không có quyền xem.'));
      return false;
    }
    const subName = data.subjects?.name || '';
    return openClassPostDirect(data, subName);
  } catch (err) {
    showToast(translateError(err, 'Không mở được bài giao lớp này.'));
    return false;
  }
}

export async function openContributionById(contributionId, { preferQuiz = false } = {}) {
  const sb = window.KV_SB;
  const cleanId = String(contributionId || '').trim();
  if (!sb || !cleanId) return false;
  try {
    const { data, error } = await sb
      .from('contributions')
      .select(
        'id, subject_id, lesson_id, kind, author_id, published_revision_id, subjects!contributions_subject_id_fkey(name), lessons(title, subjects(name)), profiles!contributions_author_id_fkey(display_name), revisions!revisions_contribution_id_fkey(id, title)'
      )
      .eq('id', cleanId)
      .maybeSingle();
    if (error || !data) {
      window.__kvPendingDeepRoute = null;
      showToast(translateError(error, 'Không tìm thấy bài viết hoặc bạn không có quyền xem.'));
      return false;
    }
    const revs = Array.isArray(data.revisions) ? data.revisions : [];
    const pub = revs.find((r) => r.id === data.published_revision_id) || revs[0];
    const subjectName = data.subjects?.name || data.lessons?.subjects?.name || '';
    const lessonTitle = data.lessons?.title || '';
    const title = pub?.title || 'Bài viết';

    if (data.kind === 'quiz' || (!data.kind && preferQuiz)) {
      window.KV_CONTENT?.openQuizSet?.({
        title,
        subjectId: data.subject_id || null,
        subjectName,
        lessonId: data.lesson_id || null,
        lessonTitle,
        contributionId: data.id,
        revisionId: data.published_revision_id || pub?.id || null,
      });
    } else {
      openContributionReader(
        {
          contribution_id: data.id,
          revision_id: data.published_revision_id || pub?.id || null,
          subject_id: data.subject_id || null,
          author_id: data.author_id || null,
          author_name: data.profiles?.display_name || 'Ẩn danh',
          title,
          kind: data.kind,
        },
        {
          subjectId: data.subject_id || null,
          subjectName,
          lessonTitle,
          kind: data.kind,
        }
      );
    }
    return true;
  } catch (err) {
    showToast(translateError(err, 'Không mở được bài viết này.'));
    return false;
  }
}

export async function openContributionByCode(rawCode) {
  const sb = window.KV_SB;
  const code = String(rawCode || '').trim().toUpperCase();
  if (!sb || !code) return false;
  try {
    const { data, error } = await sb.rpc('get_contribution_by_code', { p_code: code });
    if (error || !data) {
      window.__kvPendingDeepRoute = null;
      showToast(translateError(error, 'Mã bài không đúng hoặc không còn hiệu lực.'));
      return false;
    }
    if (data.kind === 'quiz') {
      window.__kvPendingDeepRoute = buildContentRoutePath('quiz', data.contribution_id);
      window.KV_CONTENT?.openQuizSet?.({
        title: data.title,
        subjectId: data.subject_id || null,
        subjectName: data.subject_name || '',
        lessonTitle: data.lesson_title || 'Chung của môn',
        lessonId: data.lesson_id || null,
        contributionId: data.contribution_id,
        revisionId: data.revision_id,
      });
    } else {
      window.__kvPendingDeepRoute = buildContentRoutePath('contribution', data.contribution_id);
      openContributionReader(
        {
          contribution_id: data.contribution_id,
          revision_id: data.revision_id,
          title: data.title,
          author_name: data.author_name,
          kind: data.kind,
        },
        {
          subjectId: data.subject_id || null,
          subjectName: data.subject_name || '',
          lessonTitle: data.lesson_title || 'Chung của môn',
          kind: data.kind,
        }
      );
    }
    return true;
  } catch (err) {
    showToast(translateError(err, 'Không mở được bài từ mã này.'));
    return false;
  }
}

export function openContributionByCodeDialog() {
  openCenteredCodeEntryDialog({
    onSubmitCode: (code) => openContributionByCode(code),
  });
}
