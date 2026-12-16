// src/features/classroom/class-bulk-import-modal.js — Hộp thoại nhập danh sách học sinh hàng loạt (dán văn bản, CSV/TXT, Excel .xlsx).
import JSZip from 'jszip';
import { isMissingSchemaError } from '../../app/capabilities.js';
import { translateError } from '../../app/errors.js';
import { runConcurrencyPool } from '../shared/invite-and-requests-cards.js';
import { searchUsersByQuery } from '../../ui/user-picker.js';
import { h, clearEl, renderStateBox } from '../../ui/dom.js';
import { openOverlay } from '../../ui/modal.js';
import { showToast } from '../../ui/toast.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const EMAIL_HEADER_RE = /^(e-?mail|thư điện tử|mail|địa chỉ email|email học sinh)$/i;
const NAME_HEADER_RE = /^(họ và tên|họ tên|họ & tên|tên|tên học sinh|học sinh|tên hiển thị|tài khoản|tên đăng nhập|username|display[_\s-]?name|full[_\s-]?name|name|student)$/i;
const IGNORED_HEADER_RE = /^(stt|tt|#|no\.?|số thứ tự|lớp|class|khối|grade|ghi chú|note|nhóm|mã hs|id)$/i;

function normalizeSpaces(val) {
  return String(val || '')
    .replace(/\uFEFF/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeLookupKey(val) {
  return normalizeSpaces(val).toLowerCase();
}

function isEmailValue(val) {
  return EMAIL_RE.test(normalizeSpaces(val));
}

function isPureSequenceNumber(val) {
  return /^\d{1,5}$/.test(normalizeSpaces(val));
}

/**
 * Tách 1 chuỗi CSV/TSV chuẩn RFC 4180 (hỗ trợ ngoặc kép thoát `""`, BOM UTF-8, tự nhận dấu phân cách `,`, `;`, `\t`).
 * @param {string} rawText
 * @returns {string[][]}
 */
export function parseDelimitedTable(rawText) {
  const clean = String(rawText || '').replace(/^\uFEFF/, '');
  if (!clean.trim()) return [];

  const firstNonEmptyLine = clean.split(/\r?\n/).find((l) => l.trim().length > 0) || '';
  const counts = {
    '\t': (firstNonEmptyLine.match(/\t/g) || []).length,
    ';': (firstNonEmptyLine.match(/;/g) || []).length,
    ',': (firstNonEmptyLine.match(/,/g) || []).length,
  };
  let delimiter = ',';
  if (counts['\t'] > counts[delimiter]) delimiter = '\t';
  if (counts[';'] > counts[delimiter]) delimiter = ';';

  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(normalizeSpaces(field));
      field = '';
    } else if (ch === '\r') {
      if (clean[i + 1] === '\n') i += 1;
      row.push(normalizeSpaces(field));
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(normalizeSpaces(field));
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  row.push(normalizeSpaces(field));
  if (row.some((c) => c.length > 0)) rows.push(row);
  return rows;
}

function excelColLettersToIndex(letters) {
  let idx = 0;
  const upper = String(letters || '').toUpperCase();
  for (let i = 0; i < upper.length; i += 1) {
    const code = upper.charCodeAt(i);
    if (code >= 65 && code <= 90) {
      idx = idx * 26 + (code - 64);
    }
  }
  return Math.max(0, idx - 1);
}

function readXmlTextNodes(parentEl) {
  if (!parentEl) return '';
  const tNodes = parentEl.getElementsByTagName('t');
  if (!tNodes.length) return normalizeSpaces(parentEl.textContent || '');
  let out = '';
  for (let i = 0; i < tNodes.length; i += 1) {
    out += tNodes[i].textContent || '';
  }
  return normalizeSpaces(out);
}

/**
 * Đọc sheet đầu tiên của tệp Excel `.xlsx` thuần bằng JSZip + DOMParser.
 * @param {ArrayBuffer} arrayBuffer
 * @returns {Promise<string[][]>}
 */
export async function parseXlsxFileBuffer(arrayBuffer) {
  const zip = await JSZip.loadAsync(arrayBuffer);
  const parser = new DOMParser();

  // 1. Đọc bảng chuỗi dùng chung xl/sharedStrings.xml (nếu có)
  const sharedStrings = [];
  const ssFile = zip.file('xl/sharedStrings.xml');
  if (ssFile) {
    const ssXml = await ssFile.async('string');
    const ssDoc = parser.parseFromString(ssXml, 'application/xml');
    const siNodes = ssDoc.getElementsByTagName('si');
    for (let i = 0; i < siNodes.length; i += 1) {
      sharedStrings.push(readXmlTextNodes(siNodes[i]));
    }
  }

  // 2. Tìm worksheet đầu tiên (ưu tiên xl/worksheets/sheet1.xml)
  let sheetFile = zip.file('xl/worksheets/sheet1.xml');
  if (!sheetFile) {
    const candidates = Object.keys(zip.files)
      .filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(name))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    if (candidates.length) sheetFile = zip.file(candidates[0]);
  }
  if (!sheetFile) {
    throw new Error('Không tìm thấy trang tính hợp lệ trong tệp Excel.');
  }

  const sheetXml = await sheetFile.async('string');
  const sheetDoc = parser.parseFromString(sheetXml, 'application/xml');
  if (sheetDoc.getElementsByTagName('parsererror').length > 0) {
    throw new Error('Tệp Excel bị lỗi cấu trúc XML.');
  }

  const rowNodes = sheetDoc.getElementsByTagName('row');
  const grid = [];

  for (let r = 0; r < rowNodes.length; r += 1) {
    const rowEl = rowNodes[r];
    const cellNodes = rowEl.getElementsByTagName('c');
    const rowArr = [];
    let fallbackCol = 0;

    for (let c = 0; c < cellNodes.length; c += 1) {
      const cellEl = cellNodes[c];
      const refAttr = cellEl.getAttribute('r') || '';
      const colMatch = refAttr.match(/^([A-Za-z]+)/);
      const colIdx = colMatch ? excelColLettersToIndex(colMatch[1]) : fallbackCol;
      fallbackCol = colIdx + 1;

      const cellType = cellEl.getAttribute('t') || '';
      let val = '';

      if (cellType === 's') {
        const vEl = cellEl.getElementsByTagName('v')[0];
        const ssIdx = Number(vEl?.textContent);
        val = Number.isInteger(ssIdx) && ssIdx >= 0 && ssIdx < sharedStrings.length ? sharedStrings[ssIdx] : '';
      } else if (cellType === 'inlineStr') {
        const isEl = cellEl.getElementsByTagName('is')[0];
        val = readXmlTextNodes(isEl);
      } else if (cellType === 'b') {
        const vEl = cellEl.getElementsByTagName('v')[0];
        val = vEl?.textContent === '1' ? 'TRUE' : 'FALSE';
      } else {
        const vEl = cellEl.getElementsByTagName('v')[0];
        val = normalizeSpaces(vEl?.textContent || '');
      }

      while (rowArr.length < colIdx) rowArr.push('');
      rowArr[colIdx] = val;
    }

    if (rowArr.some((cell) => cell.length > 0)) {
      grid.push(rowArr);
    }
  }

  return grid;
}

function detectHeaderColumns(firstRow) {
  let emailCol = -1;
  let nameCol = -1;
  let matchedHeaders = 0;

  firstRow.forEach((cell, idx) => {
    const norm = normalizeSpaces(cell);
    if (!norm) return;
    if (emailCol < 0 && EMAIL_HEADER_RE.test(norm)) {
      emailCol = idx;
      matchedHeaders += 1;
    } else if (nameCol < 0 && NAME_HEADER_RE.test(norm)) {
      nameCol = idx;
      matchedHeaders += 1;
    } else if (IGNORED_HEADER_RE.test(norm)) {
      matchedHeaders += 1;
    }
  });

  const isHeader = emailCol >= 0 || nameCol >= 0 || (matchedHeaders >= 2 && !firstRow.some(isEmailValue));
  return { isHeader, emailCol, nameCol };
}

/**
 * Rút trích danh sách giá trị học sinh (email hoặc tên) từ bảng 2 chiều (CSV/Excel).
 * @param {string[][]} grid
 * @returns {Array<{ value: string, hintName: string }>}
 */
function extractFromGrid(grid) {
  if (!Array.isArray(grid) || !grid.length) return [];

  const maxCols = grid.reduce((m, r) => Math.max(m, r.length), 0);
  const { isHeader, emailCol, nameCol } = detectHeaderColumns(grid[0]);
  const dataRows = isHeader ? grid.slice(1) : grid;

  // Trường hợp chỉ có 1 cột
  if (maxCols <= 1) {
    return dataRows
      .map((r) => normalizeSpaces(r[0] || ''))
      .filter((v) => v && !isPureSequenceNumber(v))
      .map((value) => ({ value, hintName: '' }));
  }

  // Trường hợp có dòng tiêu đề xác định rõ cột email / tên
  if (isHeader && (emailCol >= 0 || nameCol >= 0)) {
    const out = [];
    for (const r of dataRows) {
      const em = emailCol >= 0 ? normalizeSpaces(r[emailCol] || '') : '';
      const nm = nameCol >= 0 ? normalizeSpaces(r[nameCol] || '') : '';
      if (em) {
        out.push({ value: em, hintName: nm && nm !== em ? nm : '' });
      } else if (nm && !isPureSequenceNumber(nm)) {
        out.push({ value: nm, hintName: '' });
      }
    }
    return out;
  }

  // Không có tiêu đề rõ: kiểm tra xem đây là danh sách dàn ngang (nhiều email/tên trên cùng dòng) hay bảng cột
  const emailCountByCol = new Array(maxCols).fill(0);
  const nonSeqCountByCol = new Array(maxCols).fill(0);
  let totalEmails = 0;
  let rowsWithMultiEmails = 0;

  for (const r of dataRows) {
    let rowEmails = 0;
    r.forEach((cell, idx) => {
      const v = normalizeSpaces(cell);
      if (!v) return;
      if (isEmailValue(v)) {
        emailCountByCol[idx] += 1;
        totalEmails += 1;
        rowEmails += 1;
      }
      if (!isPureSequenceNumber(v)) {
        nonSeqCountByCol[idx] += 1;
      }
    });
    if (rowEmails >= 2) rowsWithMultiEmails += 1;
  }

  // Nếu có dòng chứa nhiều email hoặc chỉ có 1 dòng nhiều ô (dán dạng "a@x.com, b@x.com; c@x.com") -> lấy mọi ô
  if (rowsWithMultiEmails > 0 || (dataRows.length === 1 && !isHeader)) {
    const out = [];
    for (const r of dataRows) {
      for (const cell of r) {
        const v = normalizeSpaces(cell);
        if (v && !isPureSequenceNumber(v)) out.push({ value: v, hintName: '' });
      }
    }
    return out;
  }

  // Nếu có cột email nổi trội (dạng bảng: STT | Họ tên | Email)
  if (totalEmails > 0) {
    let bestEmailCol = 0;
    for (let c = 1; c < maxCols; c += 1) {
      if (emailCountByCol[c] > emailCountByCol[bestEmailCol]) bestEmailCol = c;
    }
    let fallbackNameCol = -1;
    for (let c = 0; c < maxCols; c += 1) {
      if (c === bestEmailCol) continue;
      if (nonSeqCountByCol[c] > 0 && (fallbackNameCol < 0 || nonSeqCountByCol[c] > nonSeqCountByCol[fallbackNameCol])) {
        fallbackNameCol = c;
      }
    }
    const out = [];
    for (const r of dataRows) {
      const em = normalizeSpaces(r[bestEmailCol] || '');
      const nm = fallbackNameCol >= 0 ? normalizeSpaces(r[fallbackNameCol] || '') : '';
      if (em) out.push({ value: em, hintName: nm && nm !== em ? nm : '' });
      else if (nm && !isPureSequenceNumber(nm)) out.push({ value: nm, hintName: '' });
    }
    return out;
  }

  // Không có email: chọn cột chữ chính (bỏ qua cột STT)
  let bestNameCol = -1;
  for (let c = 0; c < maxCols; c += 1) {
    if (nonSeqCountByCol[c] > 0 && (bestNameCol < 0 || nonSeqCountByCol[c] > nonSeqCountByCol[bestNameCol])) {
      bestNameCol = c;
    }
  }
  if (bestNameCol < 0) return [];
  return dataRows
    .map((r) => normalizeSpaces(r[bestNameCol] || ''))
    .filter((v) => v && !isPureSequenceNumber(v))
    .map((value) => ({ value, hintName: '' }));
}

function parseRawPasteText(rawText) {
  const clean = String(rawText || '').replace(/^\uFEFF/, '').trim();
  if (!clean) return [];

  const lines = clean
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  // Kiểm tra nhanh nếu người dùng dán danh sách lẫn nhiều dấu tách (`,` và `;` trên cùng dòng)
  const hasMixedDelimiters = lines.some((l) => l.includes(',') && l.includes(';') && !l.includes('"'));
  if (hasMixedDelimiters) {
    const out = [];
    for (const line of lines) {
      for (const token of line.split(/[,;\t]+/)) {
        const v = normalizeSpaces(token);
        if (v && !isPureSequenceNumber(v)) out.push({ value: v, hintName: '' });
      }
    }
    return out;
  }

  const grid = parseDelimitedTable(clean);
  return extractFromGrid(grid);
}

function buildExistingLookup(existingStudents) {
  const ids = new Set();
  const names = new Set();
  const emails = new Set();

  for (const st of existingStudents || []) {
    const sid = st?.student_id || st?.user_id || st?.id;
    if (sid) ids.add(String(sid));
    if (st?.display_name) names.add(normalizeLookupKey(st.display_name));
    if (st?.email) emails.add(normalizeLookupKey(st.email));
  }
  return { ids, names, emails };
}

function deduplicateAndClassify(rawItems, existingLookup) {
  const seen = new Set();
  const entries = [];
  let duplicateCount = 0;

  for (const raw of rawItems || []) {
    const value = normalizeSpaces(raw?.value || '');
    if (!value) continue;
    const key = normalizeLookupKey(value);
    if (seen.has(key)) {
      duplicateCount += 1;
      continue;
    }
    seen.add(key);

    const isEmail = isEmailValue(value);
    const alreadyExists = isEmail
      ? existingLookup.emails.has(key) || (raw.hintName ? existingLookup.names.has(normalizeLookupKey(raw.hintName)) : false)
      : existingLookup.names.has(key);

    entries.push({
      id: `${entries.length + 1}`,
      value,
      hintName: normalizeSpaces(raw?.hintName || ''),
      isEmail,
      status: alreadyExists ? 'exists' : 'pending',
      detail: alreadyExists ? 'Trùng sĩ số hiện tại' : '',
    });
  }

  return { entries, duplicateCount };
}

function classifyRpcError(err) {
  const rawMsg = String(err?.message || err?.code || '').toLowerCase();
  if (
    rawMsg.includes('already') ||
    rawMsg.includes('duplicate') ||
    rawMsg.includes('23505') ||
    rawMsg.includes('exists') ||
    rawMsg.includes('đã có trong lớp')
  ) {
    return { status: 'exists', detail: 'Đã có trong lớp' };
  }
  if (
    rawMsg.includes('not_found') ||
    rawMsg.includes('user_not_found') ||
    rawMsg.includes('no user') ||
    rawMsg.includes('không tìm thấy')
  ) {
    return { status: 'not_found', detail: 'Chưa có tài khoản khớp email' };
  }
  return { status: 'error', detail: translateError(err) };
}

function renderStatusCell(td, entry) {
  clearEl(td);
  let pillCls = 'kv-chip';
  let label = 'Chờ thêm';

  if (entry.status === 'running') {
    pillCls = 'kv-chip';
    label = 'Đang thêm...';
  } else if (entry.status === 'added') {
    pillCls = 'kv-review-pill is-ok';
    label = 'Đã thêm';
  } else if (entry.status === 'exists') {
    pillCls = 'kv-chip';
    label = 'Đã có trong lớp';
  } else if (entry.status === 'not_found') {
    pillCls = 'kv-review-pill is-warn';
    label = 'Chưa tìm thấy';
  } else if (entry.status === 'ambiguous') {
    pillCls = 'kv-review-pill is-warn';
    label = 'Trùng nhiều tài khoản';
  } else if (entry.status === 'error') {
    pillCls = 'kv-review-pill is-bad';
    label = 'Lỗi';
  }

  td.appendChild(h('span', { className: pillCls }, label));
  if (entry.detail) {
    td.appendChild(
      h('div', { className: 'kv-app-meta', style: { margin: '4px 0 0', fontSize: '11.5px' } }, entry.detail)
    );
  }
}

/**
 * Mở hộp thoại nhập danh sách học sinh hàng loạt cho lớp học.
 * @param {{ sb: any, activeClass: any, existingStudents?: any[], onImported?: () => void }} opts
 */
export function openClassBulkImportModal({ sb, activeClass, existingStudents = [], onImported } = {}) {
  if (!sb || !activeClass) return;

  const existingLookup = buildExistingLookup(existingStudents);

  openOverlay({
    title: 'Nhập danh sách học sinh',
    subtitle: `Lớp ${activeClass.name} · Dán danh sách hoặc tải tệp .csv, .txt, .xlsx`,
    size: 'detail',
    renderBody(body, modal) {
      let entries = [];
      let duplicateCount = 0;
      let running = false;
      const statusCellById = new Map();

      const textarea = h('textarea', {
        className: 'kv-app-textarea kv-bulk-import-textarea',
        rows: 5,
        placeholder:
          'Dán mỗi dòng 1 email hoặc tên tài khoản (có thể cách nhau bởi dấu phẩy, chấm phẩy hoặc tab).\nVí dụ:\nnguyen.an@truong.edu.vn\ntran.binh@truong.edu.vn\nLê Hoàng C',
      });

      const fileInput = h('input', {
        type: 'file',
        accept: '.csv,.txt,.xlsx,text/csv,text/plain,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        hidden: true,
      });

      const fileBtn = h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-ghost is-sm',
          onClick: () => fileInput.click(),
        },
        'Tải tệp .csv / .txt / .xlsx'
      );

      const clearBtn = h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-ghost is-sm',
          onClick: () => {
            if (running) return;
            textarea.value = '';
            fileInput.value = '';
            fileInfoEl.textContent = '';
            entries = [];
            duplicateCount = 0;
            renderPreview();
          },
        },
        'Xóa trắng'
      );

      const fileInfoEl = h('span', { className: 'kv-app-meta', style: { margin: 0 } }, '');
      const summaryHost = h('div', { className: 'kv-pill-row kv-bulk-import-summary' });
      const previewHost = h('div', {
        className: 'kv-table-wrap kv-bulk-import-preview',
        style: { maxHeight: '320px', overflowY: 'auto' },
      });

      const runBtn = h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-primary',
          disabled: true,
          onClick: () => executeImport(),
        },
        'Thực hiện thêm (0)'
      );

      const closeBtn = h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-ghost',
          onClick: () => modal.close(),
        },
        'Đóng'
      );

      function syncSummaryAndButtons() {
        clearEl(summaryHost);
        const counts = {
          pending: 0,
          added: 0,
          exists: 0,
          not_found: 0,
          ambiguous: 0,
          error: 0,
        };
        for (const e of entries) {
          if (counts[e.status] !== undefined) counts[e.status] += 1;
        }

        if (entries.length > 0) {
          summaryHost.appendChild(h('span', { className: 'kv-chip' }, `Tổng: ${entries.length} mục`));
        }
        if (duplicateCount > 0) {
          summaryHost.appendChild(h('span', { className: 'kv-chip' }, `Đã loại ${duplicateCount} trùng lặp`));
        }
        if (counts.added > 0) {
          summaryHost.appendChild(h('span', { className: 'kv-review-pill is-ok' }, `Đã thêm: ${counts.added}`));
        }
        if (counts.exists > 0) {
          summaryHost.appendChild(h('span', { className: 'kv-chip' }, `Đã có trong lớp: ${counts.exists}`));
        }
        if (counts.not_found > 0) {
          summaryHost.appendChild(
            h('span', { className: 'kv-review-pill is-warn' }, `Chưa tìm thấy: ${counts.not_found}`)
          );
        }
        if (counts.ambiguous > 0) {
          summaryHost.appendChild(
            h('span', { className: 'kv-review-pill is-warn' }, `Trùng nhiều tài khoản: ${counts.ambiguous}`)
          );
        }
        if (counts.error > 0) {
          summaryHost.appendChild(h('span', { className: 'kv-review-pill is-bad' }, `Lỗi: ${counts.error}`));
        }

        runBtn.disabled = running || counts.pending === 0;
        runBtn.textContent = running
          ? 'Đang thêm học sinh...'
          : `Thực hiện thêm (${counts.pending})`;
        fileBtn.disabled = running;
        clearBtn.disabled = running;
        textarea.disabled = running;
        closeBtn.disabled = running;
      }

      function renderPreview() {
        clearEl(previewHost);
        statusCellById.clear();

        if (!entries.length) {
          previewHost.appendChild(
            renderStateBox(
              'empty',
              'Dán danh sách email / tên tài khoản hoặc chọn tệp .csv, .txt, .xlsx để xem trước trước khi thêm.',
              { inline: true }
            )
          );
          syncSummaryAndButtons();
          return;
        }

        const tbody = h('tbody');
        entries.forEach((entry, idx) => {
          const statusTd = h('td');
          renderStatusCell(statusTd, entry);
          statusCellById.set(entry.id, statusTd);

          const valueCell = h(
            'td',
            null,
            h('div', { style: { fontWeight: '600', wordBreak: 'break-word' } }, entry.value),
            entry.hintName
              ? h('div', { className: 'kv-app-meta', style: { margin: '2px 0 0', fontSize: '11.5px' } }, entry.hintName)
              : null
          );

          tbody.appendChild(
            h(
              'tr',
              null,
              h('td', { style: { width: '44px', color: 'var(--muted)' } }, String(idx + 1)),
              valueCell,
              h('td', { style: { width: '112px' } }, h('span', { className: 'kv-chip' }, entry.isEmail ? 'Email' : 'Tài khoản')),
              statusTd
            )
          );
        });

        const table = h(
          'table',
          { className: 'kv-table' },
          h(
            'thead',
            null,
            h(
              'tr',
              null,
              h('th', { style: { width: '44px' } }, '#'),
              h('th', null, 'Email / Tên tài khoản'),
              h('th', { style: { width: '112px' } }, 'Loại'),
              h('th', { style: { width: '190px' } }, 'Trạng thái')
            )
          ),
          tbody
        );

        previewHost.appendChild(table);
        syncSummaryAndButtons();
      }

      function applyRawItems(rawItems, sourceLabel = '') {
        const parsed = deduplicateAndClassify(rawItems, existingLookup);
        entries = parsed.entries;
        duplicateCount = parsed.duplicateCount;
        if (sourceLabel) fileInfoEl.textContent = sourceLabel;
        renderPreview();
      }

      let parseTimer = 0;
      textarea.addEventListener('input', () => {
        if (running) return;
        clearTimeout(parseTimer);
        parseTimer = setTimeout(() => {
          fileInfoEl.textContent = '';
          applyRawItems(parseRawPasteText(textarea.value));
        }, 160);
      });
      modal.onCleanup(() => clearTimeout(parseTimer));

      fileInput.addEventListener('change', async () => {
        const file = fileInput.files?.[0];
        if (!file || running) return;
        const nameLower = String(file.name || '').toLowerCase();
        fileBtn.disabled = true;
        fileInfoEl.textContent = `Đang đọc tệp ${file.name}...`;
        try {
          let rawItems = [];
          if (nameLower.endsWith('.xlsx')) {
            const buf = await file.arrayBuffer();
            const grid = await parseXlsxFileBuffer(buf);
            rawItems = extractFromGrid(grid);
          } else {
            const text = await file.text();
            const grid = parseDelimitedTable(text);
            rawItems = extractFromGrid(grid);
            if (!rawItems.length && text.trim()) {
              rawItems = parseRawPasteText(text);
            }
          }
          textarea.value = rawItems.map((it) => it.value).join('\n');
          applyRawItems(rawItems, `Đã đọc tệp: ${file.name} (${rawItems.length} dòng)`);
          if (!rawItems.length) {
            showToast('Không đọc được dòng dữ liệu hợp lệ nào từ tệp đã chọn.');
          }
        } catch (err) {
          fileInfoEl.textContent = '';
          showToast(translateError(err, 'Không đọc được tệp đã chọn.'));
        } finally {
          fileBtn.disabled = false;
          fileInput.value = '';
        }
      });

      async function addSingleEntry(entry) {
        entry.status = 'running';
        entry.detail = '';
        const td = statusCellById.get(entry.id);
        if (td) renderStatusCell(td, entry);

        if (entry.isEmail) {
          const { error } = await sb.rpc('teacher_add_member', {
            p_class: activeClass.class_id,
            p_email: entry.value,
          });
          if (error) {
            const mapped = classifyRpcError(error);
            entry.status = mapped.status;
            entry.detail = mapped.detail;
          } else {
            entry.status = 'added';
            entry.detail = '';
            existingLookup.emails.add(normalizeLookupKey(entry.value));
            if (entry.hintName) existingLookup.names.add(normalizeLookupKey(entry.hintName));
          }
          if (td) renderStatusCell(td, entry);
          return;
        }

        // Tìm theo tên tài khoản / hiển thị
        let users = [];
        try {
          users = await searchUsersByQuery(entry.value, { preferSchoolId: activeClass.school_id });
        } catch (err) {
          entry.status = 'error';
          entry.detail = translateError(err);
          if (td) renderStatusCell(td, entry);
          return;
        }

        if (!users.length) {
          entry.status = 'not_found';
          entry.detail = 'Không có tài khoản khớp tên này';
          if (td) renderStatusCell(td, entry);
          return;
        }

        const targetNorm = normalizeLookupKey(entry.value);
        const exactMatches = users.filter((u) => normalizeLookupKey(u.display_name) === targetNorm);
        const matched = exactMatches.length === 1 ? exactMatches[0] : users.length === 1 ? users[0] : null;

        if (!matched) {
          entry.status = 'ambiguous';
          entry.detail = `Có ${exactMatches.length > 1 ? exactMatches.length : users.length} tài khoản khớp, cần nhập email cụ thể`;
          if (td) renderStatusCell(td, entry);
          return;
        }

        if (existingLookup.ids.has(String(matched.id))) {
          entry.status = 'exists';
          entry.detail = matched.display_name || '';
          if (td) renderStatusCell(td, entry);
          return;
        }

        let res = await sb.rpc('teacher_add_member', {
          p_class: activeClass.class_id,
          p_user: matched.id,
        });
        if (res.error && isMissingSchemaError(res.error) && matched.email && !matched.email.includes('***')) {
          res = await sb.rpc('teacher_add_member', {
            p_class: activeClass.class_id,
            p_email: matched.email,
          });
        }

        if (res.error) {
          const mapped = classifyRpcError(res.error);
          entry.status = mapped.status;
          entry.detail = mapped.detail;
        } else {
          entry.status = 'added';
          entry.detail = matched.display_name && normalizeLookupKey(matched.display_name) !== targetNorm ? matched.display_name : '';
          existingLookup.ids.add(String(matched.id));
          if (matched.display_name) existingLookup.names.add(normalizeLookupKey(matched.display_name));
        }
        if (td) renderStatusCell(td, entry);
      }

      async function executeImport() {
        const targets = entries.filter((e) => e.status === 'pending');
        if (running || !targets.length) return;

        running = true;
        modal.locked = true;
        syncSummaryAndButtons();

        let batchAdded = 0;
        let batchExists = 0;
        let batchNotFound = 0;
        let batchAmbiguous = 0;
        let batchError = 0;

        try {
          await runConcurrencyPool(
            targets,
            async (entry) => {
              await addSingleEntry(entry);
              if (entry.status === 'added') batchAdded += 1;
              else if (entry.status === 'exists') batchExists += 1;
              else if (entry.status === 'not_found') batchNotFound += 1;
              else if (entry.status === 'ambiguous') batchAmbiguous += 1;
              else if (entry.status === 'error') batchError += 1;
              syncSummaryAndButtons();
            },
            { concurrency: 4 }
          );

          const parts = [];
          if (batchAdded > 0) parts.push(`Đã thêm ${batchAdded}`);
          if (batchExists > 0) parts.push(`${batchExists} đã có trong lớp`);
          if (batchNotFound > 0) parts.push(`${batchNotFound} chưa tìm thấy`);
          if (batchAmbiguous > 0) parts.push(`${batchAmbiguous} trùng nhiều tài khoản`);
          if (batchError > 0) parts.push(`${batchError} lỗi`);

          showToast(parts.length ? `Kết quả nhập: ${parts.join(' · ')}.` : 'Hoàn tất xử lý danh sách.', 4500);
          if (batchAdded > 0) {
            onImported?.();
          }
        } finally {
          running = false;
          modal.locked = false;
          syncSummaryAndButtons();
        }
      }

      const wrap = h(
        'div',
        { className: 'kv-app-stack kv-bulk-import' },
        h(
          'div',
          { className: 'kv-app-field' },
          h(
            'div',
            { className: 'kv-inline-form', style: { justifyContent: 'space-between' } },
            h('span', { className: 'kv-app-label', style: { margin: 0 } }, 'Danh sách email hoặc tên tài khoản học sinh'),
            h('div', { className: 'kv-pill-row' }, fileInput, fileBtn, clearBtn)
          ),
          textarea,
          fileInfoEl
        ),
        summaryHost,
        previewHost,
        h('div', { className: 'kv-app-actions-end kv-bulk-import-actions' }, closeBtn, runBtn)
      );

      body.appendChild(wrap);
      renderPreview();
      requestAnimationFrame(() => textarea.focus());
    },
  });
}
