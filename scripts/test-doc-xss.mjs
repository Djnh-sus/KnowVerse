// scripts/test-doc-xss.mjs — Bài kiểm thử tự động bộ làm sạch & render an toàn src/features/editor/doc.js (file 02 mục 4).
import assert from 'node:assert/strict';
import katex from 'katex';
import { sanitizeDoc, sanitizeLatex, renderDoc } from '../src/features/editor/doc.js';

// Mock DOM tối giản (không cho phép gán innerHTML cho container bài viết)
class MockNode {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.className = '';
    this.id = '';
    this.alt = '';
    this.loading = '';
    this.src = '';
    this.attributes = new Map();
    this.children = [];
    this._text = '';
    this.classList = {
      set: new Set(),
      add: (...cls) => cls.forEach((c) => this.classList.set.add(c)),
    };
  }
  get textContent() {
    if (this.tagName === '#TEXT') return this._text;
    return this.children.map((c) => c.textContent).join('');
  }
  set textContent(v) {
    this.children = [createTextNode(String(v))];
  }
  set innerHTML(_v) {
    throw new Error('FORBIDDEN: innerHTML assignment detected during renderDoc!');
  }
  setAttribute(k, v) {
    this.attributes.set(k, String(v));
  }
  getAttribute(k) {
    return this.attributes.get(k) ?? null;
  }
  appendChild(child) {
    this.children.push(child);
    return child;
  }
  replaceChildren(...nodes) {
    this.children = [...nodes];
  }
}

function createTextNode(str) {
  const n = new MockNode('#text');
  n._text = String(str);
  return n;
}

const mockDocument = {
  createElement: (tag) => new MockNode(tag),
  createTextNode,
};

function findTags(root, tagUpper) {
  const found = [];
  function walk(n) {
    if (!n) return;
    if (n.tagName === tagUpper) found.push(n);
    for (const c of n.children || []) walk(c);
  }
  walk(root);
  return found;
}

// 1. Chuỗi <img src=x onerror=alert(1)> trong text -> chỉ là TextNode thuần, không tạo thẻ IMG
{
  const doc = {
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text: '<img src=x onerror=alert(1)>' }] }],
  };
  const box = new MockNode('div');
  renderDoc(doc, box, { docInstance: mockDocument });
  assert.equal(findTags(box, 'IMG').length, 0, 'Payload HTML trong text không được sinh thẻ IMG');
  assert.equal(box.textContent, '<img src=x onerror=alert(1)>');
}

// 2. javascript:alert(1) làm href -> mark link bị loại hoàn toàn
{
  const doc = {
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [
          {
            type: 'text',
            text: 'Bấm vào đây',
            marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }],
          },
          {
            type: 'text',
            text: 'Link hợp lệ',
            marks: [{ type: 'link', attrs: { href: 'https://example.com/bai-hoc' } }],
          },
        ],
      },
    ],
  };
  const box = new MockNode('div');
  renderDoc(doc, box, { docInstance: mockDocument });
  const links = findTags(box, 'A');
  assert.equal(links.length, 1, 'Link javascript: phải bị bỏ, chỉ giữ link https:');
  assert.equal(links[0].getAttribute('href'), 'https://example.com/bai-hoc');
  assert.equal(links[0].getAttribute('rel'), 'noopener noreferrer');
  assert.equal(links[0].getAttribute('target'), '_blank');
}

// 3. Node lạ { type: 'script' } -> bị loại sạch
{
  const doc = {
    type: 'doc',
    content: [
      { type: 'script', content: [{ type: 'text', text: 'alert(1)' }] },
      { type: 'iframe', attrs: { src: 'https://evil.test' } },
      { type: 'paragraph', content: [{ type: 'text', text: 'An toàn' }] },
    ],
  };
  const clean = sanitizeDoc(doc);
  assert.equal(clean.content.length, 1);
  assert.equal(clean.content[0].type, 'paragraph');
  const box = new MockNode('div');
  renderDoc(doc, box, { docInstance: mockDocument });
  assert.equal(findTags(box, 'SCRIPT').length, 0);
  assert.equal(findTags(box, 'IFRAME').length, 0);
  assert.equal(box.textContent, 'An toàn');
}

// 4. LaTeX chứa \href{javascript:alert(1)}{x} -> sanitizeLatex + KaTeX trust:false chặn hoàn toàn
{
  const safeLatex = sanitizeLatex('\\href{javascript:alert(1)}{x} + E = mc^2');
  const html = katex.renderToString(safeLatex, {
    throwOnError: false,
    trust: false,
  });
  assert.equal(html.includes('javascript:'), false, 'Không còn chuỗi javascript: trong đầu ra KaTeX');
  assert.equal(html.includes('<a '), false, 'KaTeX trust:false không được sinh thẻ <a>');
}

// 5. Độ sâu lồng 1000 -> tự cắt ở MAX_DEPTH (12), không tràn stack
{
  let deep = { type: 'paragraph', content: [{ type: 'text', text: 'Đáy sâu' }] };
  for (let i = 0; i < 1000; i += 1) {
    deep = { type: 'blockquote', content: [deep] };
  }
  const clean = sanitizeDoc({ type: 'doc', content: [deep] });
  let depth = 0;
  let cur = clean;
  while (cur && Array.isArray(cur.content) && cur.content[0]) {
    depth += 1;
    cur = cur.content[0];
  }
  assert.ok(depth <= 12, `Độ sâu sau sanitize phải <= 12, thực tế: ${depth}`);
}

// 6. Ảnh có src ngoài hoặc path leo thư mục -> bị loại sạch; chỉ giữ path bucket hợp lệ
{
  const doc = {
    type: 'doc',
    content: [
      { type: 'image', attrs: { src: 'https://evil.test/x.png' } },
      { type: 'image', attrs: { path: '../secret/x.png' } },
      { type: 'image', attrs: { path: 'javascript:alert(1)' } },
      { type: 'image', attrs: { path: '11111111-2222-3333-4444-555555555555/hinh-1.webp', src: 'https://evil.test/override.png', alt: 'Hình 1' } },
    ],
  };
  const clean = sanitizeDoc(doc);
  assert.equal(clean.content.length, 1, 'Chỉ 1 node ảnh có path hợp lệ được giữ lại');
  assert.equal(clean.content[0].attrs.src, undefined, 'Thuộc tính src ngoài phải bị xóa');
  assert.equal(clean.content[0].attrs.path, '11111111-2222-3333-4444-555555555555/hinh-1.webp');
}

process.stdout.write('PASS: Tất cả 6 bài kiểm tra XSS & giới hạn của doc.js đều an toàn tuyệt đối.\n');
