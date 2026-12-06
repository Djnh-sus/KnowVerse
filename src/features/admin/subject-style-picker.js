// src/features/admin/subject-style-picker.js — Chọn cặp màu & biểu tượng cho môn học (Custom Select kính tối + chấm màu trực quan).
import { translateError } from '../../app/errors.js';
import { createCustomSelect } from '../../ui/select.js';
import { h } from '../../ui/dom.js';
import { openOverlay } from '../../ui/modal.js';
import { showToast } from '../../ui/toast.js';

const FALLBACK_PALETTE = [
  { key: 'cyan', label: 'Xanh bầu trời', light: '#7dd3fc', dark: '#0284c7' },
  { key: 'purple', label: 'Tím điện', light: '#c084fc', dark: '#7c3aed' },
  { key: 'amber', label: 'Vàng hổ phách', light: '#fbbf24', dark: '#f59e0b' },
  { key: 'emerald', label: 'Xanh ngọc lục bảo', light: '#34d399', dark: '#10b981' },
  { key: 'pink', label: 'Hồng neon', light: '#f472b6', dark: '#db2777' },
  { key: 'rose', label: 'Đỏ san hô', light: '#fb7185', dark: '#e11d48' },
  { key: 'indigo', label: 'Xanh chàm', light: '#818cf8', dark: '#4f46e5' },
  { key: 'teal', label: 'Xanh mòng két', light: '#2dd4bf', dark: '#0d9488' },
  { key: 'orange', label: 'Cam rực', light: '#fb923c', dark: '#ea580c' },
  { key: 'lime', label: 'Xanh chanh', light: '#a3e635', dark: '#65a30d' },
  { key: 'sky-violet', label: 'Cực quang Xanh-Tím', light: '#38bdf8', dark: '#7c3aed' },
  { key: 'sunset', label: 'Hoàng hôn Vàng-Hồng', light: '#fbbf24', dark: '#db2777' },
  { key: 'mint-ocean', label: 'Bạc hà-Đại dương', light: '#5eead4', dark: '#0284c7' },
  { key: 'lavender-rose', label: 'Oải hương-Hồng đào', light: '#c4b5fd', dark: '#ec4899' },
];

export const ICON_OPTIONS = [
  { key: '', label: 'Biểu tượng mặc định' },
  { key: 'star', label: 'Ngôi sao' },
  { key: 'planet', label: 'Hành tinh' },
  { key: 'orbit', label: 'Quỹ đạo' },
  { key: 'atom', label: 'Nguyên tử' },
  { key: 'flask', label: 'Bình thí nghiệm' },
  { key: 'benzene', label: 'Vòng hóa học' },
  { key: 'dna', label: 'Chuỗi DNA' },
  { key: 'leaf', label: 'Sinh học' },
  { key: 'microscope', label: 'Kính hiển vi' },
  { key: 'code', label: 'Lập trình' },
  { key: 'chip', label: 'Vi mạch' },
  { key: 'database', label: 'Cơ sở dữ liệu' },
  { key: 'terminal', label: 'Dòng lệnh' },
  { key: 'integral', label: 'Tích phân' },
  { key: 'triangle', label: 'Hình học' },
  { key: 'compass', label: 'Compa' },
  { key: 'wave', label: 'Sóng cơ' },
  { key: 'bolt', label: 'Điện năng' },
  { key: 'magnet', label: 'Nam châm' },
  { key: 'gear', label: 'Kỹ thuật' },
];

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
  return 'linear-gradient(135deg, #7dd3fc, #0284c7)';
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

export function createSubjectStyleFields({ colorLight = null, colorDark = null, iconKey = null } = {}) {
  const palette = getPaletteList();
  const initL = normHex(colorLight);
  const initD = normHex(colorDark);
  const initPreset =
    initL || initD
      ? palette.find((p) => p.light.toLowerCase() === initL && p.dark.toLowerCase() === initD)?.key || 'custom'
      : 'auto';

  const customLightInp = h('input', {
    type: 'color',
    value: initL || '#7dd3fc',
    title: 'Màu sáng',
    style: { width: '40px', height: '34px', padding: '2px', borderRadius: '8px', cursor: 'pointer' },
  });
  const customDarkInp = h('input', {
    type: 'color',
    value: initD || '#0284c7',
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
    style: { flex: '1 1 200px' },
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

  const iconSelect = createCustomSelect({
    ariaLabel: 'Chọn biểu tượng môn học',
    style: { flex: '1 1 180px' },
    value: iconKey || '',
    searchPlaceholder: 'Tìm biểu tượng...',
    options: ICON_OPTIONS.map((opt) => ({ value: opt.key, label: opt.label })),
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
    const icon = iconSelect.value.trim() || null;
    return { colorLight: light, colorDark: dark, iconKey: icon };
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
    h('div', { className: 'kv-inline-form', style: { alignItems: 'center' } }, presetSelect.element, iconSelect.element),
    customWrap
  );

  return {
    element: row,
    getValues: readValues,
    reset() {
      presetSelect.value = 'auto';
      iconSelect.value = '';
      syncPreview();
    },
    destroy() {
      presetSelect.destroy();
      iconSelect.destroy();
    },
  };
}

export function openSubjectStyleModal({ subject, subjects = null, onSaved } = {}) {
  const sb = window.KV_SB;
  const targets = Array.isArray(subjects) && subjects.length ? subjects : subject ? [subject] : [];
  if (!sb || !targets.length) return;
  const primary = targets[0];

  openOverlay({
    id: 'kvSubjectStyleOverlay',
    title: 'Màu sắc & Biểu tượng môn',
    subtitle: targets.length > 1 ? `${primary.name} · Áp dụng cho cả ${targets.length} khối` : `Khối ${primary.grade_id} · ${primary.name}`,
    size: 'narrow',
    renderBody(body, modal) {
      const fields = createSubjectStyleFields({
        colorLight: primary.color_light || null,
        colorDark: primary.color_dark || null,
        iconKey: primary.icon_key || null,
      });
      modal.onCleanup(() => fields.destroy());

      const saveBtn = h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-primary',
          onClick: async () => {
            const { colorLight, colorDark, iconKey } = fields.getValues();
            saveBtn.disabled = true;
            try {
              const results = await Promise.all(
                targets.map((t) =>
                  sb.rpc('update_subject_style', {
                    p_subject: t.id,
                    p_color_light: colorLight,
                    p_color_dark: colorDark,
                    p_icon_key: iconKey,
                  })
                )
              );
              const err = results.find((r) => r.error)?.error;
              if (err) throw err;
              showToast(`Đã cập nhật màu và biểu tượng cho môn ${primary.name}.`);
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
                    p_icon_key: null,
                  })
                )
              );
              const err = results.find((r) => r.error)?.error;
              if (err) throw err;
              showToast('Đã đặt lại màu và biểu tượng về mặc định.');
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
export function renderSubjectHead({ subject, name, isCustom = false, extraBadges = [], meta = '' }) {
  return h('div', { className: 'kv-subject-group-left' },
    h('span', {
      className: 'kv-subject-swatch-lg',
      'aria-hidden': 'true',
      style: { background: resolveSubjectSwatch(subject) },
    }),
    h('div', { style: { minWidth: 0, flex: 1 } },
      h('div', { className: 'kv-pill-row', style: { gap: '8px', marginBottom: '3px' } },
        h('strong', { style: { fontSize: '15.5px' } }, name),
        isCustom ? h('span', { className: 'kv-chip' }, 'Môn riêng') : null,
        ...extraBadges
      ),
      meta ? h('p', { className: 'kv-app-meta', style: { margin: 0 } }, meta) : null
    )
  );
}