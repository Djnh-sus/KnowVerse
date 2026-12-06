// src/app/subject-backdrop.js — Tạo bộ biến CSS và nền toàn trang đồng bộ màu môn học cho cả 3D và Giao diện Nhẹ.

function parseHexToRgbTuple(hex) {
  let clean = String(hex || '').replace('#', '').trim();
  if (clean.length === 3) clean = clean.split('').map((c) => c + c).join('');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return '125, 211, 252';
  const n = parseInt(clean, 16);
  return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
}

export function resolveSubjectThemeTokens(subjectName) {
  const SD = window.StudyData;
  if (!SD) return null;
  if (subjectName && SD.SUBJECTS?.[subjectName]) {
    const direct = SD.getSubjectTheme?.(subjectName);
    if (direct) return direct;
  }
  return SD.getHomeTheme?.() || null;
}

export function buildSubjectBackdropCss(tokens) {
  if (!tokens) {
    return 'radial-gradient(56% 44% at 88% 4%, rgba(29, 91, 224, 0.2), transparent 68%), linear-gradient(160deg, #04050a 0%, #0a0f20 54%, #060913 100%)';
  }
  const [c0, c1, c2] = Array.isArray(tokens.bg) && tokens.bg.length >= 3
    ? tokens.bg
    : [tokens.bgHex || '#060913', '#090e1c', '#04060d'];
  const lightRgb = tokens.lightRgb || parseHexToRgbTuple(tokens.light);
  const darkRgb = tokens.darkRgb || parseHexToRgbTuple(tokens.dark);

  return [
    `radial-gradient(56% 44% at 88% 4%, rgba(${darkRgb}, 0.24), transparent 68%)`,
    `radial-gradient(50% 42% at 6% 96%, rgba(${lightRgb}, 0.14), transparent 66%)`,
    `linear-gradient(160deg, ${c0} 0%, ${c1} 54%, ${c2} 100%)`,
  ].join(', ');
}

export function buildSubjectPageVars(subjectName) {
  const tokens = resolveSubjectThemeTokens(subjectName);
  if (!tokens) {
    return {
      '--kv-page-bg': buildSubjectBackdropCss(null),
      '--kv-page-surface': 'rgba(13, 18, 32, 0.78)',
      '--kv-page-border': 'rgba(255, 255, 255, 0.14)',
    };
  }

  return {
    '--accent': tokens.light,
    '--accent-dark': tokens.dark,
    '--glow': tokens.glow || tokens.glow2d,
    '--glow-dark': tokens.glowDark || tokens.glow2dDark,
    '--btn-grad': tokens.btnGrad,
    '--on-accent': tokens.onAccent || '#060913',
    '--kv-page-bg': buildSubjectBackdropCss(tokens),
    '--kv-page-surface': tokens.cardBg1 || 'rgba(13, 18, 32, 0.80)',
    '--kv-page-surface-2': tokens.cardBg2 || 'rgba(7, 10, 20, 0.88)',
    '--kv-page-border': tokens.cardBorder || 'rgba(255, 255, 255, 0.16)',
  };
}
