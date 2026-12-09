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
    return [
      'radial-gradient(56% 44% at 88% 4%, rgba(29, 91, 224, 0.14), transparent 68%)',
      'linear-gradient(165deg, rgba(2, 4, 9, 0.62) 0%, rgba(3, 6, 13, 0.50) 52%, rgba(2, 3, 8, 0.68) 100%)',
      'linear-gradient(160deg, #030408 0%, #060a14 54%, #03050b 100%)',
    ].join(', ');
  }
  const [c0, c1, c2] = Array.isArray(tokens.bg) && tokens.bg.length >= 3
    ? tokens.bg
    : [tokens.bgHex || '#060913', '#090e1c', '#04060d'];
  const lightRgb = tokens.lightRgb || parseHexToRgbTuple(tokens.light);
  const darkRgb = tokens.darkRgb || parseHexToRgbTuple(tokens.dark);

  // Giữ nguyên chuyển sắc 2 màu đặc trưng của môn học nhưng hạ độ sáng nền để đọc bài và làm đề dịu mắt hơn
  return [
    `radial-gradient(56% 44% at 88% 4%, rgba(${darkRgb}, 0.16), transparent 68%)`,
    `radial-gradient(50% 42% at 6% 96%, rgba(${lightRgb}, 0.10), transparent 66%)`,
    'linear-gradient(165deg, rgba(2, 4, 9, 0.58) 0%, rgba(3, 5, 11, 0.44) 52%, rgba(2, 3, 8, 0.64) 100%)',
    `linear-gradient(160deg, ${c0} 0%, ${c1} 54%, ${c2} 100%)`,
  ].join(', ');
}

export function buildSubjectPageVars(subjectName) {
  const tokens = resolveSubjectThemeTokens(subjectName);
  if (!tokens) {
    return {
      '--kv-page-bg': buildSubjectBackdropCss(null),
      '--kv-page-surface': 'rgba(10, 14, 24, 0.64)',
      '--kv-page-surface-2': 'rgba(5, 8, 16, 0.76)',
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
    '--kv-page-surface': 'rgba(11, 15, 26, 0.62)',
    '--kv-page-surface-2': 'rgba(6, 9, 18, 0.76)',
    '--kv-page-border': tokens.cardBorder || 'rgba(255, 255, 255, 0.16)',
  };
}
