// src/features/upload/omml-to-latex.js — Chuyển đổi công thức Office Math (OMML: <m:oMath>, <m:oMathPara>) sang chuỗi LaTeX sạch (chạy được cả trình duyệt lẫn Node xmldom).

const UNICODE_MATH_MAP = {
  '×': '\\times ',
  '÷': '\\div ',
  '±': '\\pm ',
  '∓': '\\mp ',
  '≤': '\\le ',
  '≥': '\\ge ',
  '≠': '\\ne ',
  '≈': '\\approx ',
  '≡': '\\equiv ',
  '∞': '\\infty ',
  '°': '^{\\circ}',
  '·': '\\cdot ',
  '∙': '\\cdot ',
  '⋅': '\\cdot ',
  '−': '-',
  '–': '-',
  '—': '-',
  '→': '\\to ',
  '←': '\\leftarrow ',
  '↔': '\\leftrightarrow ',
  '⇒': '\\Rightarrow ',
  '⇔': '\\Leftrightarrow ',
  '∈': '\\in ',
  '∉': '\\notin ',
  '⊂': '\\subset ',
  '⊆': '\\subseteq ',
  '∪': '\\cup ',
  '∩': '\\cap ',
  '∅': '\\emptyset ',
  '∀': '\\forall ',
  '∃': '\\exists ',
  '∑': '\\sum ',
  '∏': '\\prod ',
  '∫': '\\int ',
  '∬': '\\iint ',
  '∭': '\\iiint ',
  '∮': '\\oint ',
  '√': '\\sqrt',
  '∂': '\\partial ',
  '∇': '\\nabla ',
  '⊥': '\\perp ',
  '∥': '\\parallel ',
  '∠': '\\angle ',
  '△': '\\triangle ',
  'π': '\\pi ',
  'α': '\\alpha ',
  'β': '\\beta ',
  'γ': '\\gamma ',
  'δ': '\\delta ',
  'Δ': '\\Delta ',
  'ε': '\\varepsilon ',
  'ζ': '\\zeta ',
  'η': '\\eta ',
  'θ': '\\theta ',
  'λ': '\\lambda ',
  'μ': '\\mu ',
  'ν': '\\nu ',
  'ξ': '\\xi ',
  'ρ': '\\rho ',
  'σ': '\\sigma ',
  'Σ': '\\Sigma ',
  'τ': '\\tau ',
  'φ': '\\varphi ',
  'Φ': '\\Phi ',
  'χ': '\\chi ',
  'ψ': '\\psi ',
  'ω': '\\omega ',
  'Ω': '\\Omega ',
};

const KNOWN_FUNCS = new Set([
  'sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'arcsin', 'arccos', 'arctan',
  'sinh', 'cosh', 'tanh', 'log', 'ln', 'lg', 'lim', 'max', 'min', 'sup', 'inf', 'det', 'gcd', 'exp',
]);

const NARY_MAP = {
  '∫': '\\int',
  '∬': '\\iint',
  '∭': '\\iiint',
  '∮': '\\oint',
  '∑': '\\sum',
  '∏': '\\prod',
  '⋃': '\\bigcup',
  '⋂': '\\bigcap',
  '⋁': '\\bigvee',
  '⋀': '\\bigwedge',
};

const ACCENT_MAP = {
  '\u0302': '\\hat',
  '^': '\\hat',
  '\u0303': '\\tilde',
  '~': '\\tilde',
  '\u0304': '\\bar',
  '\u00AF': '\\bar',
  '\u20D7': '\\vec',
  '\u2192': '\\vec',
  '\u0307': '\\dot',
  '\u0308': '\\ddot',
  '\u0301': '\\acute',
  '\u0300': '\\grave',
  '\u0306': '\\breve',
};

const DELIM_LEFT = { '(': '\\left(', '[': '\\left[', '{': '\\left\\{', '|': '\\left|', '‖': '\\left\\|', '⟨': '\\left\\langle ', '⌊': '\\left\\lfloor ', '⌈': '\\left\\lceil ', '': '\\left.' };
const DELIM_RIGHT = { ')': '\\right)', ']': '\\right]', '}': '\\right\\}', '|': '\\right|', '‖': '\\right\\|', '⟩': '\\right\\rangle ', '⌋': '\\right\\rfloor ', '⌉': '\\right\\rceil ', '': '\\right.' };

function localName(node) {
  if (!node) return '';
  if (node.localName) return String(node.localName);
  const raw = String(node.nodeName || '');
  const idx = raw.indexOf(':');
  return idx >= 0 ? raw.slice(idx + 1) : raw;
}

function getElementChildren(node) {
  const out = [];
  if (!node?.childNodes) return out;
  for (let i = 0; i < node.childNodes.length; i += 1) {
    const ch = node.childNodes[i];
    if (ch && ch.nodeType === 1) out.push(ch);
  }
  return out;
}

function findChild(node, name) {
  for (const ch of getElementChildren(node)) {
    if (localName(ch) === name) return ch;
  }
  return null;
}

function findChildren(node, name) {
  return getElementChildren(node).filter((ch) => localName(ch) === name);
}

function getAttrVal(node, attrLocal = 'val') {
  if (!node?.attributes) return '';
  for (let i = 0; i < node.attributes.length; i += 1) {
    const a = node.attributes[i];
    const name = a.localName || String(a.name || '').replace(/^[^:]+:/, '');
    if (name === attrLocal) return String(a.value || '');
  }
  return '';
}

function mapMathChars(raw) {
  let out = '';
  for (const ch of String(raw || '')) {
    if (Object.prototype.hasOwnProperty.call(UNICODE_MATH_MAP, ch)) {
      out += UNICODE_MATH_MAP[ch];
    } else if (ch === '{' || ch === '}') {
      out += `\\${ch}`;
    } else if (ch === '%') {
      out += '\\%';
    } else {
      out += ch;
    }
  }
  return out;
}

function convertRunNode(node) {
  let raw = '';
  for (const ch of getElementChildren(node)) {
    if (localName(ch) === 't') raw += ch.textContent || '';
  }
  if (!raw) return '';
  const trimmed = raw.trim();
  const rPr = findChild(node, 'rPr');
  const nor = rPr ? findChild(rPr, 'nor') : null;
  if (nor && /[a-zA-ZÀ-ỹ\s]{2,}/.test(trimmed) && !KNOWN_FUNCS.has(trimmed)) {
    return `\\text{${raw.replace(/[{}]/g, '')}}`;
  }
  return mapMathChars(raw);
}

function convertFractionNode(node) {
  const fPr = findChild(node, 'fPr');
  const typeEl = fPr ? findChild(fPr, 'type') : null;
  const fType = typeEl ? getAttrVal(typeEl) : 'bar';
  const num = convertChildren(findChild(node, 'num')).trim();
  const den = convertChildren(findChild(node, 'den')).trim();
  if (fType === 'noBar') return `\\binom{${num}}{${den}}`;
  if (fType === 'lin' || fType === 'skw') return `{${num}}/{${den}}`;
  return `\\frac{${num}}{${den}}`;
}

function convertRadicalNode(node) {
  const deg = convertChildren(findChild(node, 'deg')).trim();
  const base = convertChildren(findChild(node, 'e')).trim();
  return deg ? `\\sqrt[${deg}]{${base}}` : `\\sqrt{${base}}`;
}

function convertNaryNode(node) {
  const pr = findChild(node, 'naryPr');
  const chrEl = pr ? findChild(pr, 'chr') : null;
  const chr = chrEl ? getAttrVal(chrEl) : '∫';
  const op = NARY_MAP[chr] || mapMathChars(chr).trim() || '\\int';
  const sub = convertChildren(findChild(node, 'sub')).trim();
  const sup = convertChildren(findChild(node, 'sup')).trim();
  const body = convertChildren(findChild(node, 'e')).trim();
  let out = op;
  if (sub) out += `_{${sub}}`;
  if (sup) out += `^{${sup}}`;
  return body ? `${out} ${body}` : out;
}

function formatScriptBase(base) {
  const clean = String(base || '').trim();
  if (/^[a-zA-Z0-9]$/.test(clean)) return clean;
  return `{${clean}}`;
}

function convertDelimiterNode(node) {
  const pr = findChild(node, 'dPr');
  const begEl = pr ? findChild(pr, 'begChr') : null;
  const endEl = pr ? findChild(pr, 'endChr') : null;
  const sepEl = pr ? findChild(pr, 'sepChr') : null;
  const beg = begEl ? getAttrVal(begEl) : '(';
  const end = endEl ? getAttrVal(endEl) : ')';
  const sep = sepEl ? getAttrVal(sepEl) : ',';
  const items = findChildren(node, 'e').map((e) => convertChildren(e).trim());
  const inner = items.join(`${sep} `);
  const isSimpleParens =
    beg === '(' &&
    end === ')' &&
    !/\\(?:frac|int|iint|iiint|oint|sum|prod|begin|sqrt|binom|overset|underset|left|right)/.test(inner);
  if (isSimpleParens) return `(${inner})`;
  const l = Object.prototype.hasOwnProperty.call(DELIM_LEFT, beg) ? DELIM_LEFT[beg] : beg;
  const r = Object.prototype.hasOwnProperty.call(DELIM_RIGHT, end) ? DELIM_RIGHT[end] : end;
  return `${l}${inner}${r}`;
}

function convertMatrixNode(node) {
  const rows = findChildren(node, 'mr').map((mr) =>
    findChildren(mr, 'e')
      .map((cell) => convertChildren(cell).trim())
      .join(' & ')
  );
  return `\\begin{matrix}${rows.join(' \\\\ ')}\\end{matrix}`;
}

function convertEqArrNode(node) {
  const rows = findChildren(node, 'e')
    .map((e) => convertChildren(e).trim())
    .filter(Boolean);
  if (rows.length <= 1) return rows[0] || '';
  return `\\begin{aligned}${rows.join(' \\\\ ')}\\end{aligned}`;
}

function convertFuncNode(node) {
  const fName = convertChildren(findChild(node, 'fName')).trim();
  const arg = convertChildren(findChild(node, 'e')).trim();
  const cleanName = fName.replace(/\\text\{([^}]*)\}/g, '$1').trim();
  const fnTok = KNOWN_FUNCS.has(cleanName) ? `\\${cleanName}` : fName;
  return `${fnTok} ${arg}`.trim();
}

function convertAccentNode(node) {
  const pr = findChild(node, 'accPr');
  const chrEl = pr ? findChild(pr, 'chr') : null;
  const chr = chrEl ? getAttrVal(chrEl) : '\u0302';
  const cmd = ACCENT_MAP[chr] || '\\hat';
  const base = convertChildren(findChild(node, 'e')).trim();
  return `${cmd}{${base}}`;
}

function convertBarNode(node) {
  const pr = findChild(node, 'barPr');
  const posEl = pr ? findChild(pr, 'pos') : null;
  const pos = posEl ? getAttrVal(posEl) : 'top';
  const base = convertChildren(findChild(node, 'e')).trim();
  return pos === 'bot' ? `\\underline{${base}}` : `\\overline{${base}}`;
}

function convertGroupChrNode(node) {
  const pr = findChild(node, 'groupChrPr');
  const posEl = pr ? findChild(pr, 'pos') : null;
  const pos = posEl ? getAttrVal(posEl) : 'bot';
  const base = convertChildren(findChild(node, 'e')).trim();
  return pos === 'top' ? `\\overbrace{${base}}` : `\\underbrace{${base}}`;
}

function convertNode(node) {
  if (!node) return '';
  const tag = localName(node);
  switch (tag) {
    case 'oMathPara':
    case 'oMath':
    case 'e':
    case 'num':
    case 'den':
    case 'deg':
    case 'sub':
    case 'sup':
    case 'lim':
    case 'fName':
    case 'box':
    case 'borderBox':
    case 'phant':
      return convertChildren(node);
    case 'r':
      return convertRunNode(node);
    case 'f':
      return convertFractionNode(node);
    case 'rad':
      return convertRadicalNode(node);
    case 'sSup': {
      const e = convertChildren(findChild(node, 'e')).trim();
      const sup = convertChildren(findChild(node, 'sup')).trim();
      return `${formatScriptBase(e)}^{${sup}}`;
    }
    case 'sSub': {
      const e = convertChildren(findChild(node, 'e')).trim();
      const sub = convertChildren(findChild(node, 'sub')).trim();
      return `${formatScriptBase(e)}_{${sub}}`;
    }
    case 'sSubSup': {
      const e = convertChildren(findChild(node, 'e')).trim();
      const sub = convertChildren(findChild(node, 'sub')).trim();
      const sup = convertChildren(findChild(node, 'sup')).trim();
      return `${formatScriptBase(e)}_{${sub}}^{${sup}}`;
    }
    case 'sPre': {
      const e = convertChildren(findChild(node, 'e')).trim();
      const sub = convertChildren(findChild(node, 'sub')).trim();
      const sup = convertChildren(findChild(node, 'sup')).trim();
      return `{}_{${sub}}^{${sup}}{${e}}`;
    }
    case 'nary':
      return convertNaryNode(node);
    case 'd':
      return convertDelimiterNode(node);
    case 'm':
      return convertMatrixNode(node);
    case 'eqArr':
      return convertEqArrNode(node);
    case 'func':
      return convertFuncNode(node);
    case 'limLow': {
      const base = convertChildren(findChild(node, 'e')).trim();
      const lim = convertChildren(findChild(node, 'lim')).trim();
      const cleanBase = base.replace(/\\text\{([^}]*)\}/g, '$1').trim();
      const fn = KNOWN_FUNCS.has(cleanBase) ? `\\${cleanBase}` : base;
      return `${fn}_{${lim}}`;
    }
    case 'limUpp': {
      const base = convertChildren(findChild(node, 'e')).trim();
      const lim = convertChildren(findChild(node, 'lim')).trim();
      return `\\overset{${lim}}{${base}}`;
    }
    case 'acc':
      return convertAccentNode(node);
    case 'bar':
      return convertBarNode(node);
    case 'groupChr':
      return convertGroupChrNode(node);
    case 'oMathParaPr':
    case 'rPr':
    case 'fPr':
    case 'radPr':
    case 'naryPr':
    case 'dPr':
    case 'mPr':
    case 'accPr':
    case 'barPr':
    case 'ctrlPr':
    case 'sSupPr':
    case 'sSubPr':
    case 'sSubSupPr':
    case 'sPrePr':
    case 'funcPr':
    case 'eqArrPr':
    case 'limLowPr':
    case 'limUppPr':
    case 'groupChrPr':
      return '';
    default:
      return convertChildren(node);
  }
}

function convertChildren(node) {
  if (!node) return '';
  let out = '';
  for (const ch of getElementChildren(node)) {
    out += convertNode(ch);
  }
  return out;
}

/**
 * Chuyển 1 node XML `<m:oMath>` hoặc `<m:oMathPara>` thành chuỗi LaTeX sạch (chưa bọc `$`).
 * @param {Node} ommlNode
 * @returns {string}
 */
export function convertOmmlNodeToLatex(ommlNode) {
  if (!ommlNode) return '';
  return convertNode(ommlNode)
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\s+([,.;:)])/g, '$1')
    .replace(/(\()\s+/g, '$1')
    .trim();
}

/**
 * Chuẩn hóa cú pháp LaTeX dạng `\(...\)` và `\[...\]` sang `$...$` và `$$...$$`.
 * @param {string} text
 * @returns {string}
 */
export function normalizeMathDelimiters(text) {
  const s = String(text ?? '');
  if (!s || (!s.includes('\\(') && !s.includes('\\['))) return s;
  return s
    .replace(/\\\[((?:(?!\\\])[\s\S]){1,1500}?)\\\]/g, (_, inner) => {
      const clean = String(inner || '').trim();
      return clean ? `$$${clean}$$` : '';
    })
    .replace(/\\\(((?:(?!\\\))[^\n]){1,1500}?)\\\)/g, (_, inner) => {
      const clean = String(inner || '').trim();
      return clean ? `$${clean}$` : '';
    });
}
