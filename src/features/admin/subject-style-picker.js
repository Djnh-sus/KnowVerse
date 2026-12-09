// src/features/admin/subject-style-picker.js — Chọn cặp màu môn học (14 preset + tùy chỉnh),
// gợi ý tên tắt 3D và gọi Gemini 3.1 Flash-Lite (low) tự động sinh icon 2D + vệ tinh 3D cho môn mới.
import { translateError } from '../../app/errors.js';
import { createCustomSelect } from '../../ui/select.js';
import { h } from '../../ui/dom.js';
import { openOverlay } from '../../ui/modal.js';
import { showToast } from '../../ui/toast.js';

export const MAX_SUBJECTS_PER_GRADE = 23;

export function getMaxSubjectsPerGrade() {
  return Number(window.StudyData?.MAX_SUBJECTS_PER_GRADE) || MAX_SUBJECTS_PER_GRADE;
}

const FALLBACK_PALETTE = [
  { key: 'cyan', label: 'Xanh băng điện', light: '#22d3ee', dark: '#0284c7' },
  { key: 'purple', label: 'Tím UV sâu', light: '#a855f7', dark: '#5b21b6' },
  { key: 'amber', label: 'Vàng nắng', light: '#facc15', dark: '#b45309' },
  { key: 'emerald', label: 'Xanh lục bảo', light: '#22c55e', dark: '#15803d' },
  { key: 'pink', label: 'Hồng fuchsia', light: '#f472b6', dark: '#a21caf' },
  { key: 'rose', label: 'Đỏ ruby', light: '#ff5c6c', dark: '#b91c1c' },
  { key: 'indigo', label: 'Xanh hoàng gia', light: '#60a5fa', dark: '#1d4ed8' },
  { key: 'teal', label: 'Xanh ngọc bích', light: '#2dd4bf', dark: '#0f766e' },
  { key: 'orange', label: 'Cam lửa', light: '#fb923c', dark: '#c2410c' },
  { key: 'lime', label: 'Xanh chanh neon', light: '#bef264', dark: '#4d7c0f' },
  { key: 'sky-violet', label: 'Cực quang Lam-Tím', light: '#38bdf8', dark: '#7e22ce' },
  { key: 'sunset', label: 'Hoàng hôn Đào-Đỏ', light: '#fdba74', dark: '#be123c' },
  { key: 'mint-ocean', label: 'Bạc hà-Biển sâu', light: '#6ee7b7', dark: '#1e3a8a' },
  { key: 'lavender-rose', label: 'Bạc tinh vân', light: '#cbd5e1', dark: '#475569' },
];

const SHORT_NAME_PRESETS = new Map([
  ['toan hoc', 'Toán'],
  ['vat ly', 'Lý'],
  ['vat li', 'Lý'],
  ['hoa hoc', 'Hóa'],
  ['sinh hoc', 'Sinh'],
  ['tin hoc', 'Tin'],
  ['ngu van', 'Văn'],
  ['van hoc', 'Văn'],
  ['tieng anh', 'Anh'],
  ['lich su', 'Sử'],
  ['dia ly', 'Địa'],
  ['dia li', 'Địa'],
  ['giao duc cong dan', 'GDCD'],
  ['giao duc kinh te va phap luat', 'KTPL'],
  ['kinh te phap luat', 'KTPL'],
  ['giao duc quoc phong', 'GDQP'],
  ['giao duc the chat', 'Thể dục'],
  ['cong nghe', 'CN'],
  ['am nhac', 'Nhạc'],
  ['my thuat', 'Mỹ thuật'],
]);

function normalizeKey(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Gợi ý tên tắt gọn (hiển thị trên hình tròn hành tinh 3D 56px) từ tên đầy đủ.
 */
export function suggestShortName(fullName) {
  const clean = String(fullName || '').trim().replace(/\s+/g, ' ');
  if (!clean) return '';
  const norm = normalizeKey(clean);
  if (SHORT_NAME_PRESETS.has(norm)) return SHORT_NAME_PRESETS.get(norm);

  const words = clean.split(' ');
  if (words.length === 1) return clean.slice(0, 10);
  if (clean.length <= 6) return clean;

  // "Tiếng Pháp" -> "Pháp", "Tiếng Nhật" -> "Nhật", "Chuyên đề STEM" -> "STEM"
  const last = words[words.length - 1];
  if (words.length === 2 && /^(tiếng|ngữ|môn|học|lịch|địa|vật|hóa|sinh|tin|toán)$/i.test(words[0])) {
    return last.slice(0, 10);
  }
  if (/^[A-Z0-9]{2,6}$/.test(last)) return last;

  // 3+ từ -> viết tắt chữ cái đầu (VD: "Giáo dục công dân" -> "GDCD")
  if (words.length >= 3) {
    const acronym = words
      .filter((w) => !/^(và|của|cho|về|với)$/i.test(w))
      .map((w) => w[0]?.toUpperCase() || '')
      .join('')
      .slice(0, 6);
    if (acronym.length >= 2) return acronym;
  }
  return words[0].slice(0, 8);
}

/**
 * Gọi /api/convert (mode='subject_visuals', Gemini 3.1 Flash-Lite low) để tự động chọn
 * icon thẻ 2D, họa tiết nền 2D và 4 vệ tinh 3D phù hợp với tên môn học.
 */
export async function generateSubjectVisuals(sb, { name = '', fullName = '' } = {}) {
  try {
    const { data: sessData } = await sb.auth.getSession();
    const token = sessData?.session?.access_token;
    if (!token) return null;

    const res = await fetch('/api/convert', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        mode: 'subject_visuals',
        name: String(name || '').trim(),
        fullName: String(fullName || '').trim(),
      }),
    });
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    if (data?.ok && data.visuals && typeof data.visuals === 'object') {
      return data.visuals;
    }
    return null;
  } catch {
    return null;
  }
}

export function getSubjectFullName(subject) {
  const f = String(subject?.full_name || subject?.fullName || '').trim();
  return f || String(subject?.name || '').trim() || 'Môn học';
}

function getPaletteList() {
  const fromStudy = window.StudyData?.getColorPalette?.();
  if (Array.isArray(fromStudy) && fromStudy.length) return fromStudy;
  return FALLBACK_PALETTE;
}

function normHex(v) {
  const s = String(v || '').trim().toLowerCase();
  return /^#[0-9a-f]{6}$/.test(s) ? s : null;
}

export function resolveSubjectSwatch(subject) {
  const l = normHex(subject?.color_light);
  const d = normHex(subject?.color_dark);
  if (l && d) return `linear-gradient(135deg, ${l}, ${d})`;
  if (l || d) return l || d;
  const theme = subject?.name ? window.StudyData?.getSubjectTheme?.(subject.name) : null;
  if (theme?.accent && theme?.accentDark) {
    return `linear-gradient(135deg, ${theme.accent}, ${theme.accentDark})`;
  }
  return 'linear-gradient(135deg, #38bdf8, #1d4ed8)';
}

export function renderColorDot(colorLight, colorDark, fallbackName = '') {
  const bg = resolveSubjectSwatch({ color_light: colorLight, color_dark: colorDark, name: fallbackName });
  return h('span', {
    'aria-hidden': 'true',
    style: {
      display: 'inline-block',
      width: '13px',
      height: '13px',
      borderRadius: '999px',
      background: bg,
      border: '1px solid rgba(255, 255, 255, 0.28)',
      flexShrink: '0',
      verticalAlign: 'middle',
    },
  });
}

export function createSubjectStyleFields({ colorLight = null, colorDark = null } = {}) {
  const palette = getPaletteList();
  const initL = normHex(colorLight);
  const initD = normHex(colorDark);
  const initPreset =
    initL || initD
      ? palette.find((p) => p.light.toLowerCase() === initL && p.dark.toLowerCase() === initD)?.key || 'custom'
      : 'auto';

  const customLightInp = h('input', {
    type: 'color',
    value: initL || '#38bdf8',
    title: 'Màu sáng',
    style: { width: '40px', height: '34px', padding: '2px', borderRadius: '8px', cursor: 'pointer' },
  });
  const customDarkInp = h('input', {
    type: 'color',
    value: initD || '#1d4ed8',
    title: 'Màu đậm',
    style: { width: '40px', height: '34px', padding: '2px', borderRadius: '8px', cursor: 'pointer' },
  });
  const customWrap = h(
    'div',
    { className: 'kv-pill-row', hidden: initPreset !== 'custom' },
    h('span', { className: 'kv-app-meta', style: { margin: 0 } }, 'Sáng:'),
    customLightInp,
    h('span', { className: 'kv-app-meta', style: { margin: 0 } }, 'Đậm:'),
    customDarkInp
  );

  const presetSelect = createCustomSelect({
    ariaLabel: 'Chọn cặp màu môn học',
    style: { flex: '1 1 220px' },
    value: initPreset,
    searchable: false,
    options: [
      { value: 'auto', label: 'Màu tự động' },
      ...palette.map((p) => ({
        value: p.key,
        label: p.label,
        swatch: { light: p.light, dark: p.dark },
      })),
      { value: 'custom', label: 'Tùy chọn mã màu...' },
    ],
    onChange: () => syncPreview(),
  });

  function readValues() {
    const mode = presetSelect.value;
    let light = null;
    let dark = null;
    if (mode === 'custom') {
      light = normHex(customLightInp.value);
      dark = normHex(customDarkInp.value);
    } else if (mode !== 'auto') {
      const found = palette.find((p) => p.key === mode);
      if (found) {
        light = found.light;
        dark = found.dark;
      }
    }
    return { colorLight: light, colorDark: dark };
  }

  function syncPreview() {
    customWrap.hidden = presetSelect.value !== 'custom';
  }

  customLightInp.addEventListener('input', syncPreview);
  customDarkInp.addEventListener('input', syncPreview);
  syncPreview();

  const row = h(
    'div',
    { className: 'kv-app-stack', style: { gap: '8px' } },
    h('div', { className: 'kv-inline-form', style: { alignItems: 'center' } }, presetSelect.element),
    customWrap
  );

  return {
    element: row,
    getValues: readValues,
    reset() {
      presetSelect.value = 'auto';
      syncPreview();
    },
    destroy() {
      presetSelect.destroy();
    },
  };
}

export function openSubjectStyleModal({ subject, subjects = null, onSaved } = {}) {
  const sb = window.KV_SB;
  const targets = Array.isArray(subjects) && subjects.length ? subjects : subject ? [subject] : [];
  if (!sb || !targets.length) return;
  const primary = targets[0];
  const displayName = getSubjectFullName(primary);

  openOverlay({
    id: 'kvSubjectStyleOverlay',
    title: 'Màu sắc môn học',
    subtitle: targets.length > 1 ? `${displayName} · Áp dụng cho cả ${targets.length} khối` : `Khối ${primary.grade_id} · ${displayName}`,
    size: 'narrow',
    renderBody(body, modal) {
      const fields = createSubjectStyleFields({
        colorLight: primary.color_light || null,
        colorDark: primary.color_dark || null,
      });
      modal.onCleanup(() => fields.destroy());

      const saveBtn = h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-primary',
          onClick: async () => {
            const { colorLight, colorDark } = fields.getValues();
            saveBtn.disabled = true;
            try {
              const results = await Promise.all(
                targets.map((t) =>
                  sb.rpc('update_subject_style', {
                    p_subject: t.id,
                    p_color_light: colorLight,
                    p_color_dark: colorDark,
                  })
                )
              );
              const err = results.find((r) => r.error)?.error;
              if (err) throw err;
              showToast(`Đã cập nhật màu cho môn ${displayName}.`);
              onSaved?.();
              modal.close();
            } catch (err) {
              showToast(translateError(err));
            } finally {
              saveBtn.disabled = false;
            }
          },
        },
        'Lưu thay đổi'
      );

      const resetBtn = h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-ghost',
          onClick: async () => {
            resetBtn.disabled = true;
            try {
              const results = await Promise.all(
                targets.map((t) =>
                  sb.rpc('update_subject_style', {
                    p_subject: t.id,
                    p_color_light: null,
                    p_color_dark: null,
                  })
                )
              );
              const err = results.find((r) => r.error)?.error;
              if (err) throw err;
              showToast('Đã đặt lại màu về mặc định.');
              onSaved?.();
              modal.close();
            } catch (err) {
              showToast(translateError(err));
            } finally {
              resetBtn.disabled = false;
            }
          },
        },
        'Về mặc định'
      );

      body.appendChild(
        h(
          'div',
          { className: 'kv-app-stack' },
          fields.element,
          h(
            'div',
            { className: 'kv-app-actions-end', style: { marginTop: '8px' } },
            resetBtn,
            h('button', { type: 'button', className: 'kv-app-btn is-ghost', onClick: () => modal.close() }, 'Hủy'),
            saveBtn
          )
        )
      );
    },
  });
}

export function renderSubjectHead({ subject, name, fullName = '', isCustom = false, extraBadges = [], meta = '' }) {
  const displayFull = String(fullName || subject?.full_name || name || '').trim();
  const shortName = String(name || subject?.name || '').trim();
  const showShortChip = Boolean(shortName && displayFull && shortName.toLowerCase() !== displayFull.toLowerCase());

  return h('div', { className: 'kv-subject-group-left' },
    h('span', {
      className: 'kv-subject-swatch-lg',
      'aria-hidden': 'true',
      style: { background: resolveSubjectSwatch(subject) },
    }),
    h('div', { style: { minWidth: 0, flex: 1 } },
      h('div', { className: 'kv-pill-row', style: { gap: '8px', marginBottom: '3px' } },
        h('strong', { style: { fontSize: '15.5px' } }, displayFull),
        showShortChip ? h('span', { className: 'kv-chip', title: 'Tên hiển thị trên hành tinh 3D' }, shortName) : null,
        isCustom ? h('span', { className: 'kv-chip' }, 'Môn riêng') : null,
        ...extraBadges
      ),
      meta ? h('p', { className: 'kv-app-meta', style: { margin: 0 } }, meta) : null
    )
  );
}
