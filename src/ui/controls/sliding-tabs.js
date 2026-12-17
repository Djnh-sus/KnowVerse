// src/ui/controls/sliding-tabs.js — Thanh tab nền trắng trượt mượt trên GPU (dùng thumb-animator + updateBadges không tạo lại DOM).
import { h, clearEl } from '../dom.js';
import { createThumbAnimator } from '../thumb-animator.js';

/**
 * Thanh chọn ngang có nền pill trắng trượt mượt trên GPU (dùng cho chọn Khối, trạng thái Báo lỗi, tab thống kê...).
 */
export function createSlidingTabs({
  items = [],
  activeKey = null,
  ariaLabel = 'Chuyển mục',
  className = '',
  onChange = null,
  onReselect = null,
} = {}) {
  let list = Array.isArray(items) ? [...items] : [];
  let curKey = activeKey ?? list[0]?.key ?? null;
  const btns = new Map();

  const thumb = h('span', { className: 'kv-slide-tabs-thumb', 'aria-hidden': 'true' });
  const root = h(
    'div',
    {
      className: `kv-slide-tabs${className ? ` ${className}` : ''}`,
      role: 'tablist',
      'aria-label': ariaLabel,
    },
    thumb
  );

  const thumbAnim = createThumbAnimator(root, thumb, {
    duration: 0.28,
    widthMode: 'target',
  });

  function syncThumb(animate = true, forceMeasure = false) {
    thumbAnim.moveTo(curKey, { animate, forceMeasure });
  }

  function render() {
    clearEl(root);
    btns.clear();
    thumbAnim.invalidate();
    root.appendChild(thumb);

    list.forEach((it) => {
      const isAct = it.key === curKey;
      const extraCls = it.className ? ` ${it.className}` : '';
      const btn = h(
        'button',
        {
          type: 'button',
          role: 'tab',
          disabled: Boolean(it.disabled),
          title: it.title || null,
          'aria-selected': String(isAct),
          className: `kv-slide-tab${isAct ? ' is-active' : ''}${extraCls}`,
          onClick: () => {
            if (it.disabled) return;
            if (it.key === curKey) {
              onReselect?.(curKey, it);
              return;
            }
            curKey = it.key;
            for (const [k, b] of btns.entries()) {
              const on = k === curKey;
              b.classList.toggle('is-active', on);
              b.setAttribute('aria-selected', String(on));
            }
            syncThumb(true, true);
            onChange?.(curKey, it);
          },
        },
        it.label,
        it.badge != null ? h('span', { className: 'kv-slide-tab-badge' }, String(it.badge)) : null
      );
      btns.set(it.key, btn);
      root.appendChild(btn);
    });

    thumbAnim.setItems(btns);
    requestAnimationFrame(() => syncThumb(false, true));
  }

  /**
   * Cập nhật số đếm badge trên các tab hiện có mà không tạo lại DOM nút tab.
   * @param {Record<string, number|string|null|undefined>|Map<any, any>} badgeMap
   */
  function updateBadges(badgeMap) {
    if (!badgeMap) return;
    const entries = badgeMap instanceof Map ? Array.from(badgeMap.entries()) : Object.entries(badgeMap);
    let anyChanged = false;

    for (const [key, rawVal] of entries) {
      const item = list.find((it) => it.key === key || String(it.key) === String(key));
      const matchedKey = item ? item.key : key;
      const btn = btns.get(matchedKey);
      if (!btn) continue;

      const nextVal = rawVal === false || rawVal === '' ? null : rawVal;
      if (item) item.badge = nextVal;

      let badgeEl = btn.querySelector('.kv-slide-tab-badge');
      if (nextVal == null) {
        if (badgeEl) {
          badgeEl.remove();
          anyChanged = true;
        }
      } else {
        const text = String(nextVal);
        if (!badgeEl) {
          badgeEl = h('span', { className: 'kv-slide-tab-badge' }, text);
          btn.appendChild(badgeEl);
          anyChanged = true;
        } else if (badgeEl.textContent !== text) {
          badgeEl.textContent = text;
          anyChanged = true;
        }
      }
    }

    if (anyChanged) {
      requestAnimationFrame(() => syncThumb(false, true));
    }
  }

  const ro =
    typeof ResizeObserver === 'function'
      ? new ResizeObserver(() => {
          if (!thumbAnim.isReady() || thumbAnim.hasSizeChanged()) {
            syncThumb(Boolean(thumbAnim.isAnimating?.()), true);
          }
        })
      : null;
  ro?.observe(root);
  render();

  return {
    element: root,
    get value() {
      return curKey;
    },
    setActive(nextKey, animate = true) {
      curKey = nextKey;
      for (const [k, b] of btns.entries()) {
        const on = k === curKey;
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-selected', String(on));
      }
      requestAnimationFrame(() => syncThumb(animate, true));
    },
    setItems(nextItems, nextKey = curKey) {
      list = Array.isArray(nextItems) ? [...nextItems] : [];
      curKey = list.some((x) => x.key === nextKey) ? nextKey : list[0]?.key ?? null;
      render();
    },
    updateBadges,
    destroy() {
      ro?.disconnect();
      thumbAnim.destroy();
    },
  };
}
