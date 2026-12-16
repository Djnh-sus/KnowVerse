// src/ui/segmented-control.js — Điều khiển chọn phân đoạn trượt (segmented control) dùng chung cho học sinh và trình soạn.
import { h, clearEl } from './dom.js';

export function buildSegmentedControl({
  items = [],
  value = '',
  threeWay = false,
  fullWidth = false,
  ariaLabel = '',
  onChange = null,
  onReselect = null,
}) {
  let curItems = items;
  let curValue = value;
  const btns = [];
  const useFullWidth = threeWay || fullWidth;
  const root = h('div', {
    className: 'kv-seg',
    role: 'radiogroup',
    'aria-label': ariaLabel,
  });
  const thumb = h('span', { className: 'kv-seg-thumb', 'aria-hidden': 'true' });

  function syncLayoutClass() {
    root.classList.remove('kv-seg-1', 'kv-seg-2', 'kv-seg-3');
    if (useFullWidth) {
      const n = Math.max(1, Math.min(3, curItems.length));
      root.classList.add(`kv-seg-${n}`);
    } else if (curItems.length === 3) {
      root.classList.add('kv-seg-3');
    } else if (curItems.length === 1) {
      root.classList.add('kv-seg-1');
    }
  }

  function sync() {
    syncLayoutClass();
    let idx = curItems.findIndex((it) => it.value === curValue);
    if (idx < 0) idx = 0;
    if (curItems[idx]) curValue = curItems[idx].value;
    root.style.setProperty('--seg-idx', String(idx));
    btns.forEach((b, i) => {
      const it = curItems[i];
      if (!it) return;
      const on = it.value === curValue;
      b.setAttribute('aria-checked', String(on));
      b.disabled = Boolean(it.disabled);
      b.style.opacity = it.disabled ? '0.4' : '';
      b.style.cursor = it.disabled ? 'not-allowed' : '';
    });
  }

  function rebuildButtons() {
    btns.length = 0;
    clearEl(root);
    root.appendChild(thumb);
    curItems.forEach((it, i) => {
      const btn = h(
        'button',
        {
          type: 'button',
          role: 'radio',
          className: 'kv-seg-btn',
          disabled: Boolean(it.disabled),
          title: it.title || it.label,
          onClick: () => {
            const curIt = curItems[i];
            if (!curIt || curIt.disabled) return;
            if (curValue === curIt.value) {
              onReselect?.(curValue, curIt);
              return;
            }
            curValue = curIt.value;
            sync();
            onChange?.(curValue, curIt);
          },
        },
        it.label
      );
      btns.push(btn);
      root.appendChild(btn);
    });
  }

  rebuildButtons();
  sync();

  return {
    element: root,
    get value() {
      return curValue;
    },
    setValue(nextVal) {
      curValue = nextVal;
      sync();
    },
    updateItems(nextItems, nextValue = curValue) {
      const sameShape =
        nextItems.length === curItems.length &&
        nextItems.every((it, idx) => curItems[idx] && curItems[idx].value === it.value);
      curItems = nextItems;
      curValue = nextValue;
      if (!sameShape) {
        rebuildButtons();
      } else {
        btns.forEach((b, i) => {
          if (!curItems[i]) return;
          b.textContent = curItems[i].label;
          b.title = curItems[i].title || curItems[i].label;
        });
      }
      sync();
    },
  };
}
