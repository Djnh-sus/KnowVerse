// src/features/classroom/class-post-excel-export.js — Xuất báo cáo Excel (.xlsx) 3 sheet cho bài giao lớp bằng JSZip.
import JSZip from 'jszip';

const STATUS_VI = {
  submitted: 'Đã nộp',
  late: 'Nộp trễ',
  missing: 'Chưa làm',
};

const QTYPE_VI = {
  mcq: 'Nhiều lựa chọn',
  tf: 'Đúng / Sai',
  short: 'Trả lời ngắn',
};

function escapeXml(raw) {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function colIndexToLetters(idx) {
  let n = idx + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function sanitizeSheetName(raw, fallback) {
  const cleaned = String(raw || fallback || 'Sheet')
    .replace(/[\\/?*[\]:]/g, ' ')
    .trim()
    .slice(0, 31);
  return cleaned || fallback || 'Sheet';
}

function sanitizeFileSlug(raw) {
  return String(raw || 'bao-cao-bai-giao')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48) || 'bao_cao_bai_giao';
}

function formatViDateTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('vi-VN', { hour12: false });
}

function formatDistractorCell(dist) {
  if (!dist || typeof dist !== 'object') return '';
  if (dist.kind === 'mcq') {
    return `${dist.option_letter || ''}. ${dist.label || ''} (${dist.picked_rate ?? 0}%)`.trim();
  }
  if (dist.kind === 'tf') {
    return `Ý ${dist.statement_letter || ''}) ${dist.label || ''} (sai ${dist.picked_rate ?? 0}%)`.trim();
  }
  if (dist.kind === 'short') {
    return `"${dist.text || ''}" (${dist.picked_rate ?? 0}%)`;
  }
  return '';
}

function buildWorksheetXml(rows, colWidths = []) {
  const colsXml = colWidths.length
    ? `<cols>${colWidths
        .map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${Math.max(8, Number(w) || 14)}" customWidth="1"/>`)
        .join('')}</cols>`
    : '';

  const rowsXml = rows
    .map((row, rIdx) => {
      const rNum = rIdx + 1;
      const styleId = rIdx === 0 ? '1' : '0';
      const cellsXml = (row || [])
        .map((val, cIdx) => {
          const ref = `${colIndexToLetters(cIdx)}${rNum}`;
          if (val === null || val === undefined || val === '') {
            return `<c r="${ref}" s="${styleId}" t="inlineStr"><is><t></t></is></c>`;
          }
          if (typeof val === 'number' && Number.isFinite(val)) {
            return `<c r="${ref}" s="${styleId}"><v>${val}</v></c>`;
          }
          return `<c r="${ref}" s="${styleId}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(val)}</t></is></c>`;
        })
        .join('');
      return `<row r="${rNum}">${cellsXml}</row>`;
    })
    .join('');

  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    colsXml +
    `<sheetData>${rowsXml}</sheetData>` +
    '</worksheet>'
  );
}

/**
 * Đóng gói danh sách sheet thành dữ liệu file .xlsx chuẩn OOXML (trả về Uint8Array).
 * @param {Array<{ name: string, rows: Array<Array<string|number|null>>, widths?: number[] }>} sheets
 * @returns {Promise<Uint8Array>}
 */
export async function buildWorkbookXlsxBytes(sheets) {
  const safeSheets = (Array.isArray(sheets) ? sheets : []).map((sh, i) => ({
    name: sanitizeSheetName(sh?.name, `Sheet${i + 1}`),
    rows: Array.isArray(sh?.rows) ? sh.rows : [],
    widths: Array.isArray(sh?.widths) ? sh.widths : [],
  }));

  const zip = new JSZip();

  const contentTypeOverrides = safeSheets
    .map(
      (_, i) =>
        `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
    )
    .join('');

  zip.file(
    '[Content_Types].xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      contentTypeOverrides +
      '</Types>'
  );

  zip.file(
    '_rels/.rels',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
      '</Relationships>'
  );

  const sheetEntries = safeSheets
    .map((sh, i) => `<sheet name="${escapeXml(sh.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
    .join('');

  zip.file(
    'xl/workbook.xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
      `<sheets>${sheetEntries}</sheets>` +
      '</workbook>'
  );

  const wbRels = safeSheets
    .map(
      (_, i) =>
        `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`
    )
    .concat(
      `<Relationship Id="rId${safeSheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`
    )
    .join('');

  zip.file(
    'xl/_rels/workbook.xml.rels',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      wbRels +
      '</Relationships>'
  );

  // Style 0: thường; Style 1: tiêu đề cột in đậm + nền xám nhạt
  zip.file(
    'xl/styles.xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<fonts count="2">' +
      '<font><sz val="11"/><name val="Calibri"/></font>' +
      '<font><b/><sz val="11"/><name val="Calibri"/></font>' +
      '</fonts>' +
      '<fills count="3">' +
      '<fill><patternFill patternType="none"/></fill>' +
      '<fill><patternFill patternType="gray125"/></fill>' +
      '<fill><patternFill patternType="solid"><fgColor rgb="FFE8EDF5"/><bgColor indexed="64"/></patternFill></fill>' +
      '</fills>' +
      '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      '<cellXfs count="2">' +
      '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
      '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>' +
      '</cellXfs>' +
      '</styleSheet>'
  );

  safeSheets.forEach((sh, i) => {
    zip.file(`xl/worksheets/sheet${i + 1}.xml`, buildWorksheetXml(sh.rows, sh.widths));
  });

  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export function buildClassPostExcelSheets(payload) {
  const gradebook = Array.isArray(payload?.gradebook) ? payload.gradebook : [];
  const history = Array.isArray(payload?.attempt_history) ? payload.attempt_history : [];
  const analysis = Array.isArray(payload?.question_analysis) ? payload.question_analysis : [];

  const sheet1Rows = [
    [
      'STT',
      'Học sinh',
      'Trạng thái',
      'Số lượt làm',
      'Điểm gần nhất',
      'Điểm cao nhất',
      'Thời gian gần nhất (giây)',
      'Nộp lúc',
      'Rời màn hình (lớn nhất)',
      'Trả lời nhanh (lớn nhất)',
    ],
    ...gradebook.map((st, idx) => [
      idx + 1,
      st.name || 'Học sinh',
      STATUS_VI[st.status] || st.status || '',
      Number(st.attempts_count || 0),
      st.latest_score !== null && st.latest_score !== undefined ? Number(st.latest_score) : '',
      st.best_score !== null && st.best_score !== undefined ? Number(st.best_score) : '',
      st.latest_duration_sec !== null && st.latest_duration_sec !== undefined ? Number(st.latest_duration_sec) : '',
      formatViDateTime(st.latest_submitted_at),
      Number(st.max_tab_switch_count || 0),
      Number(st.max_fast_answer_count || 0),
    ]),
  ];

  const sheet2Rows = [
    [
      'Học sinh',
      'Lần làm',
      'Điểm',
      'Số câu đúng',
      'Tổng số câu',
      'Thời gian (giây)',
      'Thời điểm nộp',
      'Lượt rời màn hình',
      'Câu trả lời nhanh',
    ],
    ...history.map((a) => [
      a.student_name || 'Học sinh',
      Number(a.attempt_no || 1),
      a.score !== null && a.score !== undefined ? Number(a.score) : '',
      Number(a.correct_count || 0),
      Number(a.question_count || 0),
      a.duration_sec !== null && a.duration_sec !== undefined ? Number(a.duration_sec) : '',
      formatViDateTime(a.submitted_at),
      Number(a.tab_switch_count || 0),
      Number(a.fast_answer_count || 0),
    ]),
  ];

  const sheet3Rows = [
    [
      'Câu số',
      'Dạng câu',
      'Nội dung câu hỏi',
      'Lượt trả lời',
      'Tỉ lệ đúng (%)',
      'Tỉ lệ sai (%)',
      'Phương án nhiễu chọn nhiều nhất',
      'Lượt chọn nhiễu',
    ],
    ...analysis.map((q) => [
      Number(q.position || 0),
      QTYPE_VI[q.qtype] || q.qtype || '',
      q.preview || '',
      Number(q.answers_count || 0),
      Number(q.correct_rate || 0),
      Number(q.wrong_rate || 0),
      formatDistractorCell(q.top_distractor),
      Number(q.top_distractor?.picked_count || 0),
    ]),
  ];

  return [
    { name: 'Bang diem', rows: sheet1Rows, widths: [6, 26, 13, 12, 14, 14, 22, 20, 20, 20] },
    { name: 'Lich su lam bai', rows: sheet2Rows, widths: [26, 10, 10, 12, 12, 16, 20, 18, 18] },
    { name: 'Phan tich cau hoi', rows: sheet3Rows, widths: [9, 16, 48, 13, 14, 14, 38, 14] },
  ];
}

/**
 * Tải dữ liệu từ RPC export_class_post_excel_data (kiểm tra quyền RLS server-side) và tải xuống file .xlsx.
 * @param {object} sb
 * @param {string} postId
 * @param {string} [fallbackTitle]
 */
export async function exportClassPostToExcel(sb, postId, fallbackTitle = '') {
  const { data, error } = await sb.rpc('export_class_post_excel_data', { p_post: postId });
  if (error) throw error;

  const sheets = buildClassPostExcelSheets(data);
  const bytes = await buildWorkbookXlsxBytes(sheets);
  const blob = new Blob([bytes], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });

  const postTitle = data?.post?.title || fallbackTitle || 'bai_giao';
  const className = data?.post?.class_name || '';
  const dateTag = new Date().toISOString().slice(0, 10);
  const fileName = `${sanitizeFileSlug([className, postTitle].filter(Boolean).join('_'))}_${dateTag}.xlsx`;

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  return fileName;
}
