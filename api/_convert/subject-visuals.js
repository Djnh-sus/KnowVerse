// api/_convert/subject-visuals.js — Xử lý chế độ mode='subject_visuals' gợi ý biểu tượng 2D & vệ tinh 3D môn học.
import { sendJson, extractBearer } from '../_server-utils.js';
import {
  RETRIABLE_HTTP_STATUSES,
  SUBJECT_CARD_ICONS,
  SUBJECT_CARD_ICON_SET,
  SUBJECT_DECO_ICONS,
  SUBJECT_DECO_ICON_SET,
  clipStr,
} from './constants.js';
import { buildModelCandidates, callGeminiWithThinkingFallback } from './gemini-client.js';
import { fetchTakeQuotaWithRetry, refundQuotaBestEffort } from './supabase-quota.js';

export function buildFallbackSubjectVisuals(name = '', fullName = '') {
  const hay = `${name} ${fullName}`
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase();

  if (/\b(van|ngu van|van hoc|tho)\b/.test(hay)) {
    return { card_icon: 'feather', deco: ['book', 'feather', 'scroll', 'speech', 'star'], satellites: ['Thơ', 'Văn', 'Ẩn dụ', '✒'] };
  }
  if (/\b(anh|english|ngoai ngu|phap|trung|nhat|han|duc|nga|ielts|toeic)\b/.test(hay)) {
    return { card_icon: 'languages', deco: ['languages', 'speech', 'book', 'globe', 'headphones'], satellites: ['Aa', 'Verb', 'A–Z', 'En'] };
  }
  if (/\b(su|lich su|history)\b/.test(hay)) {
    return { card_icon: 'hourglass', deco: ['hourglass', 'pillar', 'scroll', 'book', 'globe'], satellites: ['BC/AD', 'Sử ký', 'Niên đại', '⌛'] };
  }
  if (/\b(dia|dia ly|geography)\b/.test(hay)) {
    return { card_icon: 'globe', deco: ['globe', 'mountain', 'map_pin', 'compass', 'wave'], satellites: ['N/S', 'Kinh độ', 'Địa cầu', '🧭'] };
  }
  if (/\b(gdcd|cong dan|phap luat|ktpl|luat)\b/.test(hay)) {
    return { card_icon: 'scales', deco: ['scales', 'shield', 'book', 'coins', 'chart'], satellites: ['Luật', 'Quyền', 'Công bằng', '⚖'] };
  }
  if (/\b(kinh te|tai chinh|ke toan|thuong mai|marketing|economy)\b/.test(hay)) {
    return { card_icon: 'chart', deco: ['chart', 'coins', 'scales', 'globe', 'bulb'], satellites: ['GDP', 'Cung-Cầu', '%', '📈'] };
  }
  if (/\b(cong nghe|ky thuat|co khi|dien tu)\b/.test(hay)) {
    return { card_icon: 'gear', deco: ['gear', 'wrench', 'chip', 'bolt', 'bulb'], satellites: ['CAD', 'Mạch', 'Kỹ thuật', '⚙'] };
  }
  if (/\b(stem|robot|ai|tri tue|vu tru|thien van)\b/.test(hay)) {
    return { card_icon: 'rocket', deco: ['rocket', 'chip', 'atom', 'gear', 'orbit', 'bulb'], satellites: ['STEM', 'AI', 'Lab', '🚀'] };
  }
  if (/\b(am nhac|nhac|music)\b/.test(hay)) {
    return { card_icon: 'music', deco: ['music', 'wave', 'headphones', 'star', 'heart'], satellites: ['Do-Re', 'Nhịp', 'Hòa âm', '♪'] };
  }
  if (/\b(my thuat|hoi hoa|ve|thiet ke|art|design)\b/.test(hay)) {
    return { card_icon: 'palette', deco: ['palette', 'brush', 'compass', 'triangle', 'star'], satellites: ['Màu sắc', 'Bố cục', 'Nét', '🎨'] };
  }
  if (/\b(the duc|the chat|the thao|gdqp|quoc phong)\b/.test(hay)) {
    return { card_icon: 'trophy', deco: ['trophy', 'shield', 'pulse', 'heart', 'star'], satellites: ['Bền bỉ', 'Kỹ năng', 'Kỷ luật', '🏆'] };
  }
  if (/\b(tam ly|triet|logic|ky nang|huong nghiep)\b/.test(hay)) {
    return { card_icon: 'brain', deco: ['brain', 'bulb', 'heart', 'book', 'speech'], satellites: ['Tư duy', 'Logic', 'Nhận thức', '✦'] };
  }
  if (/\b(toan|math|dai so|hinh hoc|giai tich)\b/.test(hay)) {
    return { card_icon: 'integral', deco: ['integral', 'pi', 'sigma', 'triangle', 'parabola', 'axes'], satellites: ['∫dx', 'lim', 'x²', 'π'] };
  }
  if (/\b(ly|vat ly|physics|co hoc|quang)\b/.test(hay)) {
    return { card_icon: 'atom', deco: ['atom', 'bolt', 'wave', 'magnet', 'lens', 'emc'], satellites: ['F=ma', 'E=mc²', 'λ', 'Ω'] };
  }
  if (/\b(hoa|hoa hoc|chem)\b/.test(hay)) {
    return { card_icon: 'flask', deco: ['flask', 'benzene', 'molecule', 'tube', 'water'], satellites: ['H₂O', 'pH', 'mol', '⚗'] };
  }
  if (/\b(sinh|sinh hoc|bio|y hoc|duoc)\b/.test(hay)) {
    return { card_icon: 'dna', deco: ['dna', 'leaf', 'cell', 'microscope', 'pulse'], satellites: ['DNA', 'ATP', 'Gen', '🧬'] };
  }
  if (/\b(tin|tin hoc|lap trinh|code|cntt|it|cs)\b/.test(hay)) {
    return { card_icon: 'code', deco: ['code', 'chip', 'database', 'terminal', 'binary'], satellites: ['O(n)', '0101', '{ }', '>_'] };
  }
  return {
    card_icon: 'graduation',
    deco: ['graduation', 'book', 'bulb', 'star', 'orbit'],
    satellites: ['Kiến thức', 'Tư duy', 'Học tập', '✦'],
  };
}

export function buildSubjectVisualsSystemInstruction() {
  return [
    'Bạn là trợ lý chọn biểu tượng trực quan (icon 2D & vệ tinh 3D) cho một môn học trên nền tảng học tập KnowVerse.',
    'Trả về đúng JSON theo schema:',
    '- card_icon: CHỈ chọn 1 mã hợp lệ trong danh sách CARD_ICONS phù hợp nhất với bản chất môn học.',
    '- deco: chọn 5 hoặc 6 mã hợp lệ (không trùng) trong danh sách DECO_ICONS để vẽ họa tiết nền mờ 2D của môn học.',
    '- satellites: mảng ĐÚNG 4 chuỗi cực ngắn (1–9 ký tự mỗi chuỗi, KHÔNG chứa HTML) gồm công thức/khái niệm/ký hiệu tiêu biểu bay quanh hành tinh 3D của môn học (phần tử thứ 4 ưu tiên ký hiệu 1–2 ký tự như π, Ω, ✒, ♪, ⚖, 🧭, ⌛, En, ✦).',
    `CARD_ICONS: ${SUBJECT_CARD_ICONS.join(', ')}`,
    `DECO_ICONS: ${SUBJECT_DECO_ICONS.join(', ')}`,
  ].join('\n');
}

export function buildSubjectVisualsSchema() {
  return {
    type: 'OBJECT',
    required: ['card_icon', 'deco', 'satellites'],
    properties: {
      card_icon: { type: 'STRING' },
      deco: { type: 'ARRAY', items: { type: 'STRING' } },
      satellites: { type: 'ARRAY', items: { type: 'STRING' } },
    },
  };
}

export function sanitizeSubjectVisuals(raw, name, fullName) {
  const fb = buildFallbackSubjectVisuals(name, fullName);
  if (!raw || typeof raw !== 'object') return fb;

  const rawCard = String(raw.card_icon || '').trim().toLowerCase();
  const card_icon = SUBJECT_CARD_ICON_SET.has(rawCard) ? rawCard : fb.card_icon;

  const decoSet = new Set();
  if (Array.isArray(raw.deco)) {
    for (const k of raw.deco) {
      const clean = String(k || '').trim().toLowerCase();
      if (SUBJECT_DECO_ICON_SET.has(clean)) decoSet.add(clean);
      if (decoSet.size >= 6) break;
    }
  }
  if (!decoSet.has(card_icon)) decoSet.add(card_icon);
  for (const k of fb.deco) {
    if (decoSet.size >= 5) break;
    decoSet.add(k);
  }
  const deco = Array.from(decoSet).slice(0, 6);

  const sats = [];
  if (Array.isArray(raw.satellites)) {
    for (const item of raw.satellites) {
      const clean = String(item ?? '')
        .replace(/[<>]/g, '')
        .replace(/[\r\n\t]+/g, ' ')
        .trim()
        .slice(0, 12);
      if (clean && !sats.includes(clean)) sats.push(clean);
      if (sats.length >= 4) break;
    }
  }
  for (const s of fb.satellites) {
    if (sats.length >= 4) break;
    if (!sats.includes(s)) sats.push(s);
  }

  return { card_icon, deco, satellites: sats.slice(0, 4) };
}

export async function handleSubjectVisualsRequest({
  req,
  res,
  bodyData,
  startedAt,
  clientAbortSignal,
  GEMINI_API_KEY,
  GEMINI_LITE_MODEL,
  GEMINI_MODEL,
  SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY,
}) {
  const token = extractBearer(req);
  if (!token) return sendJson(res, 401, { error: 'unauthorized' });

  const name = clipStr(bodyData.name || '', 40).trim();
  const fullName = clipStr(bodyData.fullName || '', 80).trim();
  if (!name && !fullName) return sendJson(res, 400, { error: 'bad_request' });

  const sbBase = SUPABASE_URL.replace(/\/+$/, '');
  const sbHeaders = {
    apikey: SUPABASE_PUBLISHABLE_KEY,
    Authorization: `Bearer ${token}`,
  };
  const quotaRes = await fetchTakeQuotaWithRetry(sbBase, sbHeaders, 'take_subject_visuals_quota');
  if (!quotaRes.ok) {
    if (quotaRes.logTag) {
      console.error(`[api/convert] ${quotaRes.logTag}`, {
        mode: 'subject_visuals',
        ...(quotaRes.httpStatus ? { status: quotaRes.httpStatus } : {}),
        ms: Date.now() - startedAt,
      });
    }
    return sendJson(res, quotaRes.status, { error: quotaRes.error });
  }
  const quotaInfo = quotaRes.data;
  const quotaUserId = quotaInfo?.user_id || null;
  const shouldRefund = Boolean(!quotaInfo?.unlimited && quotaUserId);

  if (clientAbortSignal?.aborted) return;

  const fallback = buildFallbackSubjectVisuals(name, fullName);
  const candidates = buildModelCandidates('scan', GEMINI_LITE_MODEL, GEMINI_MODEL);
  const systemInstruction = buildSubjectVisualsSystemInstruction();
  const responseSchema = buildSubjectVisualsSchema();
  const userPrompt = `Môn học: ${fullName || name}${fullName && name && fullName !== name ? ` (tên tắt: ${name})` : ''}. Hãy chọn card_icon, deco (5-6 icon nền) và 4 satellites 3D đặc trưng nhất.`;
  const getRemainingMs = () => 12000 - (Date.now() - startedAt);

  for (let i = 0; i < candidates.length; i += 1) {
    if (clientAbortSignal?.aborted) return;
    const modelName = candidates[i];
    if (getRemainingMs() < 2000) break;

    const callRes = await callGeminiWithThinkingFallback({
      apiKey: GEMINI_API_KEY,
      model: modelName,
      mode: 'subject_visuals',
      systemInstruction,
      userPrompt,
      responseSchema,
      timeoutCapMs: 7500,
      fallbackTimeoutCapMs: 6000,
      getRemainingMs,
      externalSignal: clientAbortSignal,
    });

    if (callRes.canceled || clientAbortSignal?.aborted) return;

    if (!callRes.ok) {
      if (i < candidates.length - 1 && (callRes.timeout || RETRIABLE_HTTP_STATUSES.has(callRes.status))) {
        continue;
      }
      break;
    }

    try {
      const parsed = JSON.parse(callRes.rawText);
      const visuals = sanitizeSubjectVisuals(parsed, name, fullName);
      return sendJson(res, 200, { ok: true, mode: 'subject_visuals', model: modelName, visuals });
    } catch {
      continue;
    }
  }

  if (clientAbortSignal?.aborted) return;
  if (shouldRefund) {
    await refundQuotaBestEffort(sbBase, quotaUserId);
  }
  return sendJson(res, 200, { ok: true, mode: 'subject_visuals', fallback: true, visuals: fallback });
}
