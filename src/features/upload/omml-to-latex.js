// src/features/upload/omml-to-latex.js — Chuyển đổi công thức Office Math (OMML: <m:oMath>, <m:oMathPara>) sang chuỗi LaTeX sạch (chạy được cả trình duyệt lẫn Node xmldom).
import {
  getLocalName,
  getElementChildren,
  firstChildByLocal,
  directChildrenByLocal,
  getAttr,
} from './shared/xml-dom.js';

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
    if (getLocalName(ch) === 't') raw += ch.textContent || '';
  }
  if (!raw) return '';
  const trimmed = raw.trim();
  const rPr = firstChildByLocal(node, 'rPr');
  const nor = rPr ? firstChildByLocal(rPr, 'nor') : null;
  if (nor && /[a-zA-ZÀ-ỹ\s]{2,}/.test(trimmed) && !KNOWN_FUNCS.has(trimmed)) {
    return `\\text{${raw.replace(/[{}]/g, '')}}`;
  }
  return mapMathChars(raw);
}

function convertFractionNode(node) {
  const fPr = firstChildByLocal(node, 'fPr');
  const typeEl = fPr ? firstChildByLocal(fPr, 'type') : null;
  const fType = typeEl ? (getAttr(typeEl, 'val') ?? '') : 'bar';
  const num = convertChildren(firstChildByLocal(node, 'num')).trim();
  const den = convertChildren(firstChildByLocal(node, 'den')).trim();
  if (fType === 'noBar') return `\\binom{${num}}{${den}}`;
  if (fType === 'lin' || fType === 'skw') return `{${num}}/{${den}}`;
  return `\\frac{${num}}{${den}}`;
}

function convertRadicalNode(node) {
  const deg = convertChildren(firstChildByLocal(node, 'deg')).trim();
  const base = convertChildren(firstChildByLocal(node, 'e')).trim();
  return deg ? `\\sqrt[${deg}]{${base}}` : `\\sqrt{${base}}`;
}

function convertNaryNode(node) {
  const pr = firstChildByLocal(node, 'naryPr');
  const chrEl = pr ? firstChildByLocal(pr, 'chr') : null;
  const chr = chrEl ? (getAttr(chrEl, 'val') ?? '') : '∫';
  const op = NARY_MAP[chr] || mapMathChars(chr).trim() || '\\int';
  const sub = convertChildren(firstChildByLocal(node, 'sub')).trim();
  const sup = convertChildren(firstChildByLocal(node, 'sup')).trim();
  const body = convertChildren(firstChildByLocal(node, 'e')).trim();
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
  const pr = firstChildByLocal(node, 'dPr');
  const begEl = pr ? firstChildByLocal(pr, 'begChr') : null;
  const endEl = pr ? firstChildByLocal(pr, 'endChr') : null;
  const sepEl = pr ? firstChildByLocal(pr, 'sepChr') : null;
  const beg = begEl ? (getAttr(begEl, 'val') ?? '') : '(';
  const end = endEl ? (getAttr(endEl, 'val') ?? '') : ')';
  const sep = sepEl ? (getAttr(sepEl, 'val') ?? '') : ',';
  const items = directChildrenByLocal(node, 'e').map((e) => convertChildren(e).trim());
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
  const rows = directChildrenByLocal(node, 'mr').map((mr) =>
    directChildrenByLocal(mr, 'e')
      .map((cell) => convertChildren(cell).trim())
      .join(' & ')
  );
  return `\\begin{matrix}${rows.join(' \\\\ ')}\\end{matrix}`;
}

function convertEqArrNode(node) {
  const rows = directChildrenByLocal(node, 'e')
    .map((e) => convertChildren(e).trim())
    .filter(Boolean);
  if (rows.length <= 1) return rows[0] || '';
  return `\\begin{aligned}${rows.join(' \\\\ ')}\\end{aligned}`;
}

function convertFuncNode(node) {
  const fName = convertChildren(firstChildByLocal(node, 'fName')).trim();
  const arg = convertChildren(firstChildByLocal(node, 'e')).trim();
  const cleanName = fName.replace(/\\text\{([^}]*)\}/g, '$1').trim();
  const fnTok = KNOWN_FUNCS.has(cleanName) ? `\\${cleanName}` : fName;
  return `${fnTok} ${arg}`.trim();
}

function convertAccentNode(node) {
  const pr = firstChildByLocal(node, 'accPr');
  const chrEl = pr ? firstChildByLocal(pr, 'chr') : null;
  const chr = chrEl ? (getAttr(chrEl, 'val') ?? '') : '\u0302';
  const cmd = ACCENT_MAP[chr] || '\\hat';
  const base = convertChildren(firstChildByLocal(node, 'e')).trim();
  return `${cmd}{${base}}`;
}

function convertBarNode(node) {
  const pr = firstChildByLocal(node, 'barPr');
  const posEl = pr ? firstChildByLocal(pr, 'pos') : null;
  const pos = posEl ? (getAttr(posEl, 'val') ?? '') : 'top';
  const base = convertChildren(firstChildByLocal(node, 'e')).trim();
  return pos === 'bot' ? `\\underline{${base}}` : `\\overline{${base}}`;
}

function convertGroupChrNode(node) {
  const pr = firstChildByLocal(node, 'groupChrPr');
  const posEl = pr ? firstChildByLocal(pr, 'pos') : null;
  const pos = posEl ? (getAttr(posEl, 'val') ?? '') : 'bot';
  const base = convertChildren(firstChildByLocal(node, 'e')).trim();
  return pos === 'top' ? `\\overbrace{${base}}` : `\\underbrace{${base}}`;
}

function convertNode(node) {
  if (!node) return '';
  const tag = getLocalName(node);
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
      const e = convertChildren(firstChildByLocal(node, 'e')).trim();
      const sup = convertChildren(firstChildByLocal(node, 'sup')).trim();
      return `${formatScriptBase(e)}^{${sup}}`;
    }
    case 'sSub': {
      const e = convertChildren(firstChildByLocal(node, 'e')).trim();
      const sub = convertChildren(firstChildByLocal(node, 'sub')).trim();
      return `${formatScriptBase(e)}_{${sub}}`;
    }
    case 'sSubSup': {
      const e = convertChildren(firstChildByLocal(node, 'e')).trim();
      const sub = convertChildren(firstChildByLocal(node, 'sub')).trim();
      const sup = convertChildren(firstChildByLocal(node, 'sup')).trim();
      return `${formatScriptBase(e)}_{${sub}}^{${sup}}`;
    }
    case 'sPre': {
      const e = convertChildren(firstChildByLocal(node, 'e')).trim();
      const sub = convertChildren(firstChildByLocal(node, 'sub')).trim();
      const sup = convertChildren(firstChildByLocal(node, 'sup')).trim();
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
      const base = convertChildren(firstChildByLocal(node, 'e')).trim();
      const lim = convertChildren(firstChildByLocal(node, 'lim')).trim();
      const cleanBase = base.replace(/\\text\{([^}]*)\}/g, '$1').trim();
      const fn = KNOWN_FUNCS.has(cleanBase) ? `\\${cleanBase}` : base;
      return `${fn}_{${lim}}`;
    }
    case 'limUpp': {
      const base = convertChildren(firstChildByLocal(node, 'e')).trim();
      const lim = convertChildren(firstChildByLocal(node, 'lim')).trim();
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
