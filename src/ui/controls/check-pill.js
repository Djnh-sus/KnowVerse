// src/ui/controls/check-pill.js — Nút chọn khối (Check Pill Group) & nút bật/tắt Check Pill đơn lẻ.
import { h } from '../dom.js';
import { iconCheck } from '../icons.js';

/**
 * Nút chọn nhiều khối (Khối 10 · Khối 11 · Khối 12) dạng pill kính tối thay thế checkbox mặc định.
 */
export function createGradeCheckPills({
  grades = [10, 11, 12],
  initial = [10, 11, 12],
  minSelected = 1,
  onChange = null,
} = {}) {
  const selected = new Set((initial || []).map(Number));
  const wrap = h('div', { className: 'kv-check-pill-group', role: 'group', 'aria-label': 'Chọn khối lớp' });
  const btns = new Map();

  function sync() {
    for (const [g, btn] of btns.entries()) {
      const on = selected.has(g);
      btn.classList.toggle('is-checked', on);
      btn.setAttribute('aria-pressed', String(on));
    }
  }

  function getSelected() {
    return grades.map(Number).filter((g) => selected.has(g));
  }

  grades.forEach((g) => {
    const num = Number(g);
    const btn = h(
      'button',
      {
        type: 'button',
        className: 'kv-check-pill',
        'aria-pressed': String(selected.has(num)),
        onClick: () => {
          if (selected.has(num)) {
            if (selected.size <= minSelected) return;
            selected.delete(num);
          } else {
            selected.add(num);
          }
          sync();
          onChange?.(getSelected());
        },
      },
      h('span', { className: 'kv-check-pill-box', 'aria-hidden': 'true' }, iconCheck()),
      h('span', null, `Khối ${num}`)
    );
    btns.set(num, btn);
    wrap.appendChild(btn);
  });

  sync();

  return {
    element: wrap,
    getSelected,
    setSelected(list) {
      selected.clear();
      (list || []).forEach((g) => selected.add(Number(g)));
      sync();
    },
    reset() {
      selected.clear();
      (initial || []).forEach((g) => selected.add(Number(g)));
      sync();
    },
  };
}

/**
 * Một nút bật/tắt dạng Check Pill đơn lẻ (thay <input type="checkbox"> đơn lẻ).
 */
export function createCheckPill({ label = '', checked = false, onChange = null } = {}) {
  let state = Boolean(checked);
  const btn = h(
    'button',
    {
      type: 'button',
      className: `kv-check-pill${state ? ' is-checked' : ''}`,
      'aria-pressed': String(state),
      onClick: () => {
        state = !state;
        btn.classList.toggle('is-checked', state);
        btn.setAttribute('aria-pressed', String(state));
        onChange?.(state);
      },
    },
    h('span', { className: 'kv-check-pill-box', 'aria-hidden': 'true' }, iconCheck()),
    h('span', null, label)
  );
  return {
    element: btn,
    get checked() {
      return state;
    },
    set checked(v) {
      state = Boolean(v);
      btn.classList.toggle('is-checked', state);
      btn.setAttribute('aria-pressed', String(state));
    },
  };
}
