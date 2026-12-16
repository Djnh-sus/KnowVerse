// src/features/content/reader/contribution-reader.js — Màn đọc bài đóng góp (kiến thức, tóm tắt, trang HTML tương tác artifact).
import { getMe } from '../../../app/session.js';
import { translateError } from '../../../app/errors.js';
import { isMissingSchemaError } from '../../../app/capabilities.js';
import { buildContentRoutePath } from '../../../app/content-router.js';
import { renderDoc, renderArtifact } from '../../editor/doc.js';
import {
  recordLocalView,
  isLocalFavorite,
  checkFavoriteStatus,
  toggleFavoriteContribution,
} from '../history-store.js';
import { invalidateFavoritesCache } from '../../profile/personal-favorites.js';
import { h, clearEl, formatDate, renderStateBox, swapLoadingToContent } from '../../../ui/dom.js';
import { openOverlay, attachScopedLenis } from '../../../ui/modal.js';
import { showToast } from '../../../ui/toast.js';
import { buildSubjectAccentVars } from './accent-vars.js';
import { createContributionRatingWidget } from './contribution-rating.js';
import { createShareActionButton } from './share-action.js';
import { openPublicProfileCard } from './public-profile-card.js';
import { openReportContributionDialog } from './report-dialog.js';
import { buildModerationButtons } from './moderation-policy.js';
import { createArtifactLoadingVeil, buildArtifactFloatBar } from './artifact-fullscreen.js';

// Tải siêu dữ liệu bài đóng góp; nếu DB chưa có các cột mới thì lấy bản rút gọn
async function fetchContributionMeta(sb, contributionId) {
  if (!contributionId) return null;
  let res = await sb
    .from('contributions')
    .select(
      'id, subject_id, author_id, kind, scope, school_id, class_id, visibility, access_code, state, published_revision_id, lessons(subject_id)'
    )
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
}

// Tải song song revision + metadata (nếu đã có revId) hoặc tra published_revision_id trước rồi tải revision
async function loadContributionRevision({ sb, contributionId, initialRevisionId, initialAuthorId, initialKind }) {
  let revId = initialRevisionId;
  let authorId = initialAuthorId;
  let actualKind = initialKind;
  let contribMeta = null;

  if (revId) {
    const [revRes, cData] = await Promise.all([
      sb.from('revisions').select('id, contribution_id, title, body, reviewed_at').eq('id', revId).maybeSingle(),
      fetchContributionMeta(sb, contributionId),
    ]);
    if (revRes.error || !revRes.data) throw revRes.error || new Error('not_found');
    contribMeta = cData;
    if (cData) {
      authorId = authorId || cData.author_id || null;
      actualKind = cData.kind || actualKind;
    }
    return { rev: revRes.data, contribMeta, authorId, actualKind, missingPublished: false };
  }

  contribMeta = await fetchContributionMeta(sb, contributionId);
  if (contribMeta) {
    revId = contribMeta.published_revision_id;
    authorId = authorId || contribMeta.author_id || null;
    actualKind = contribMeta.kind || actualKind;
  }
  if (!revId) {
    return { rev: null, contribMeta, authorId, actualKind, missingPublished: true };
  }

  const { data: revData, error: revErr } = await sb
    .from('revisions')
    .select('id, contribution_id, title, body, reviewed_at')
    .eq('id', revId)
    .maybeSingle();
  if (revErr || !revData) throw revErr || new Error('not_found');
  return { rev: revData, contribMeta, authorId, actualKind, missingPublished: false };
}

function buildAuthorControl(authorId, authorName) {
  if (!authorId) return h('span', { className: 'kv-app-meta' }, `Tác giả: ${authorName}`);
  return h(
    'button',
    {
      type: 'button',
      className: 'kv-author-link',
      onClick: () => openPublicProfileCard(authorId, authorName),
    },
    `Tác giả: ${authorName}`
  );
}

// Nút Yêu thích + tự đồng bộ trạng thái từ server và xóa cache danh sách Yêu thích khi đổi
function buildFavoriteButton({ contributionId, rev, actualKind, subjectName, lessonTitle }) {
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
          invalidateFavoritesCache();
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
  return favBtn;
}

// Dựng mục lục đầu bài nếu có từ 2 đề mục trở lên
function buildTocNav(headings, articleEl, getLenisCtrl) {
  const tocSlot = h('nav', { className: 'kv-reader-toc', 'aria-label': 'Mục lục bài viết', hidden: true });
  if (headings.length < 2) return tocSlot;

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
            const lenisCtrl = getLenisCtrl();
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
  return tocSlot;
}

// Gắn nội dung bài dạng trang HTML tương tác (artifact) toàn màn hình
function mountArtifactView({ body, modal, rev, contributionId, authorId, initialMyStars, onRated, controls, state }) {
  modal.setArtifactFullscreen(true);
  if (!state.artifactVeil) {
    state.artifactVeil = createArtifactLoadingVeil(modal.overlay);
  }
  state.artifactVeil.armSafetyTimeout(4500);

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
        if (state.floatBarEl) state.floatBarEl.hidden = false;
      },
    },
    'Toàn trang'
  );

  modal.setHeaderExtra(
    controls.authorBtn,
    compactStars,
    controls.shareBtn,
    controls.favBtn,
    controls.reportBtn,
    controls.modHideBtn,
    controls.modDelBtn,
    hideBarBtn
  );
  state.floatBarEl = buildArtifactFloatBar(modal);

  clearEl(body);
  const artifactHost = h('div', { className: 'kv-artifact-full-host' });
  body.append(artifactHost, state.floatBarEl);
  state.artifactCleanup = renderArtifact(rev.body, artifactHost, {
    fullscreen: true,
    onLoad: () => state.artifactVeil?.reveal(),
  });
}

/** Mở màn đọc một bài đóng góp (kiến thức, tóm tắt hoặc trang HTML tương tác). */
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

      const state = {
        lenisCtrl: null,
        artifactCleanup: null,
        artifactVeil: null,
        floatBarEl: null,
      };

      if (initialIsArtifact) {
        modal.setArtifactFullscreen(true);
        state.artifactVeil = createArtifactLoadingVeil(modal.overlay);
        state.artifactVeil.armSafetyTimeout(5500);
      } else {
        host.appendChild(renderStateBox('loading', 'Đang mở nội dung bài...'));
      }

      modal.onCleanup(() => {
        state.lenisCtrl?.destroy?.();
        state.artifactCleanup?.();
        state.artifactVeil?.destroy?.();
        state.floatBarEl?.remove?.();
      });

      (async () => {
        try {
          const loaded = await loadContributionRevision({
            sb,
            contributionId,
            initialRevisionId,
            initialAuthorId: cardInfo.author_id || cardInfo.authorId || null,
            initialKind: kind,
          });

          if (loaded.missingPublished) {
            state.artifactVeil?.destroy?.();
            state.artifactVeil = null;
            modal.setArtifactFullscreen(false);
            clearEl(host);
            host.appendChild(renderStateBox('error', 'Bài này hiện chưa có phiên bản công khai.'));
            return;
          }

          const { rev, contribMeta, authorId, actualKind } = loaded;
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

          const authorName = cardInfo.author_name || 'Ẩn danh';
          const authorBtn = buildAuthorControl(authorId, authorName);
          const favBtn = buildFavoriteButton({ contributionId, rev, actualKind, subjectName, lessonTitle });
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
          const { modHideBtn, modDelBtn } = buildModerationButtons({
            sb,
            modal,
            me,
            contribMeta,
            rev,
            contributionId,
            subjectId,
            authorId,
            onModerated,
          });

          const isArtifactView = actualKind === 'artifact' || (rev.body && typeof rev.body.html === 'string');
          const initialMyStars = Number(cardInfo.my_stars) || 0;

          if (isArtifactView) {
            mountArtifactView({
              body,
              modal,
              rev,
              contributionId,
              authorId,
              initialMyStars,
              onRated,
              controls: { authorBtn, shareBtn, favBtn, reportBtn, modHideBtn, modDelBtn },
              state,
            });
            return;
          }

          if (state.artifactVeil) {
            state.artifactVeil.destroy();
            state.artifactVeil = null;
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

          const articleEl = h('article', { className: 'kv-reader-article' });
          const { headings } = renderDoc(rev.body, articleEl);
          const tocSlot = buildTocNav(headings, articleEl, () => state.lenisCtrl);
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
            state.lenisCtrl = attachScopedLenis(scrollWrap, host);
          });
        } catch (err) {
          state.artifactVeil?.destroy?.();
          state.artifactVeil = null;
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
