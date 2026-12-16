// src/features/content/reader/contribution-rating.js — Widget chấm sao 1–5 cho bài đóng góp (dạng thanh đầy đủ hoặc popover gọn).
import { getMe } from '../../../app/session.js';
import { translateError } from '../../../app/errors.js';
import { pushNavLayer, removeNavLayer, NAV_PRIORITIES } from '../../../app/nav-stack.js';
import { h } from '../../../ui/dom.js';
import { showToast } from '../../../ui/toast.js';

const RATING_NAV_ID = 'kv-reader-rating-popover';

function ratedLabel(stars) {
  return `Bạn đã chấm ${stars}/5 sao`;
}

/**
 * Bộ chọn 5 ngôi sao: giữ trạng thái số sao hiện tại và gọi RPC khi bấm.
 * `hooks.onStarsChange` / `hooks.onSaved` được gán sau để giao diện gọn (compact) bám theo.
 */
function createStarPicker({ sb, contributionId, initialStars, promptText, onRated, hooks }) {
  let currentStars = Number(initialStars) || 0;

  const starWrap = h('div', {
    className: 'kv-star-picker',
    role: 'radiogroup',
    'aria-label': 'Chấm sao đánh giá',
  });
  const starLabel = h('span', { className: 'kv-app-meta' }, currentStars > 0 ? ratedLabel(currentStars) : promptText);

  let starBtns = [];

  const syncStarsUI = () => {
    starBtns.forEach((b, idx) => {
      b.classList.toggle('is-lit', idx + 1 <= currentStars);
      b.setAttribute('aria-checked', String(idx + 1 === currentStars));
    });
    starLabel.textContent = currentStars > 0 ? ratedLabel(currentStars) : promptText;
    hooks.onStarsChange?.(currentStars);
  };

  const submitStars = async (starVal) => {
    starBtns.forEach((b) => { b.disabled = true; });
    try {
      const { error: rateErr } = await sb.rpc('rate_contribution', {
        p_contribution: contributionId,
        p_stars: starVal,
      });
      if (rateErr) throw rateErr;
      currentStars = starVal;
      syncStarsUI();
      hooks.onSaved?.();
      showToast(`Đã chấm ${starVal} sao!`);
      window.KV_ADAPTER?.invalidateDataCache?.();
      window.KV_ADAPTER?.reload?.();
      onRated?.(starVal);
    } catch (err) {
      showToast(translateError(err));
    } finally {
      starBtns.forEach((b) => { b.disabled = false; });
    }
  };

  starBtns = [1, 2, 3, 4, 5].map((starVal) =>
    h(
      'button',
      {
        type: 'button',
        role: 'radio',
        className: `kv-star-pick-btn${starVal <= currentStars ? ' is-lit' : ''}`,
        'aria-label': `${starVal} sao`,
        'aria-checked': String(starVal === currentStars),
        onClick: () => submitStars(starVal),
      },
      '★'
    )
  );
  starWrap.append(...starBtns);

  return {
    starWrap,
    starLabel,
    getStars: () => currentStars,
    // Nạp sao đã chấm trước đó của người dùng (nếu có) rồi đồng bộ lại giao diện.
    loadExisting(hostCheckEl, me) {
      if (!me?.id || currentStars) return;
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
          if (s > 0 && hostCheckEl.isConnected && !currentStars) {
            currentStars = s;
            syncStarsUI();
          }
        })
        .catch(() => {});
    },
  };
}

/** Dạng gọn: một nút trên thanh tiêu đề, bấm mở popover chứa bộ chọn sao. */
function createCompactRating(picker, hooks) {
  const initial = picker.getStars();
  let popOpen = false;
  let posRaf = 0;

  const labelSpan = h('span', null, initial > 0 ? `★ ${initial}/5` : '★ Đánh giá');
  const chevSpan = h('span', { className: 'kv-star-dd-chev', 'aria-hidden': 'true' }, '▾');
  const triggerBtn = h(
    'button',
    {
      type: 'button',
      className: `kv-app-btn is-ghost is-sm kv-star-dd-btn${initial > 0 ? ' is-rated' : ''}`,
      'aria-haspopup': 'true',
      'aria-expanded': 'false',
      'aria-label': initial > 0 ? `Đã chấm ${initial}/5 sao, bấm để đổi` : 'Chấm sao đánh giá',
    },
    labelSpan,
    chevSpan
  );

  const popover = h(
    'div',
    { className: 'kv-star-dd-popover', role: 'dialog', 'aria-label': 'Chấm sao đánh giá', hidden: true },
    picker.starLabel,
    picker.starWrap
  );

  // Cập nhật nhãn nút khi số sao đổi
  hooks.onStarsChange = (stars) => {
    labelSpan.textContent = stars > 0 ? `★ ${stars}/5` : '★ Đánh giá';
    triggerBtn.classList.toggle('is-rated', stars > 0);
    triggerBtn.setAttribute('aria-label', stars > 0 ? `Đã chấm ${stars}/5 sao, bấm để đổi` : 'Chấm sao đánh giá');
  };

  const positionPopover = () => {
    if (!popOpen) return;
    if (!triggerBtn.isConnected) {
      closePop();
      return;
    }
    const rect = triggerBtn.getBoundingClientRect();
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

  const onDocDown = (e) => {
    if (!popOpen) return;
    if (triggerBtn.contains(e.target) || popover.contains(e.target)) return;
    closePop();
  };

  // Gộp resize/scroll vào một lần tính lại vị trí mỗi khung hình (requestAnimationFrame)
  const onViewport = () => {
    if (!popOpen || posRaf) return;
    posRaf = requestAnimationFrame(() => {
      posRaf = 0;
      positionPopover();
    });
  };

  function closePop() {
    if (!popOpen) return;
    popOpen = false;
    if (posRaf) {
      cancelAnimationFrame(posRaf);
      posRaf = 0;
    }
    removeNavLayer(RATING_NAV_ID);
    popover.hidden = true;
    popover.remove();
    triggerBtn.classList.remove('is-open');
    triggerBtn.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', onDocDown, true);
    window.removeEventListener('resize', onViewport);
    window.removeEventListener('scroll', onViewport, { capture: true });
  }

  function openPop() {
    if (popOpen) return;
    popOpen = true;
    if (!popover.isConnected) document.body.appendChild(popover);
    popover.hidden = false;
    triggerBtn.classList.add('is-open');
    triggerBtn.setAttribute('aria-expanded', 'true');
    positionPopover();
    document.addEventListener('pointerdown', onDocDown, true);
    window.addEventListener('resize', onViewport, { passive: true });
    window.addEventListener('scroll', onViewport, { passive: true, capture: true });
    pushNavLayer({
      id: RATING_NAV_ID,
      priority: NAV_PRIORITIES.POPOVER,
      trackHistory: false,
      isOpen: () => popOpen && triggerBtn.isConnected,
      onBack: () => {
        closePop();
        triggerBtn.focus({ preventScroll: true });
      },
    });
  }

  triggerBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (popOpen) closePop();
    else openPop();
  });

  const wrap = h('div', { className: 'kv-star-dd' }, triggerBtn);
  wrap.kvClosePopover = closePop;
  return { wrap, closePop };
}

/**
 * Tạo widget chấm sao. Trả null nếu thiếu Supabase/contributionId;
 * với bài của chính mình: dạng đầy đủ hiện lời nhắn, dạng gọn không hiện gì.
 */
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

  const hooks = {};
  const picker = createStarPicker({
    sb,
    contributionId,
    initialStars: initialMyStars,
    promptText,
    onRated,
    hooks,
  });

  if (compact) {
    const { wrap, closePop } = createCompactRating(picker, hooks);
    hooks.onSaved = closePop;
    picker.loadExisting(wrap, me);
    return wrap;
  }

  picker.loadExisting(picker.starWrap, me);
  const bar = h('div', { className: 'kv-reader-rating-bar' });
  bar.append(picker.starLabel, picker.starWrap);
  return bar;
}
