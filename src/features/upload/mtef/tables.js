// src/features/upload/mtef/tables.js — Bảng ánh xạ ký tự, font, toán tử và dấu trang trí MTEF sang LaTeX.

// Bảng ký tự Unicode / MTCode -> LaTeX chuẩn hóa
export const MTCODE_TO_LATEX = {
  0x0025: '\\%',
  0x0026: '\\&',
  0x005c: '\\setminus ',
  0x007b: '\\{',
  0x007d: '\\}',
  0x00a0: ' ',
  0x00ac: '\\neg ',
  0x00b0: '^{\\circ}',
  0x00b1: '\\pm ',
  0x00b7: '\\cdot ',
  0x00d7: '\\times ',
  0x00f7: '\\div ',
  0x0391: 'A',
  0x0392: 'B',
  0x0393: '\\Gamma ',
  0x0394: '\\Delta ',
  0x0395: 'E',
  0x0396: 'Z',
  0x0397: 'H',
  0x0398: '\\Theta ',
  0x0399: 'I',
  0x039a: 'K',
  0x039b: '\\Lambda ',
  0x039c: 'M',
  0x039d: 'N',
  0x039e: '\\Xi ',
  0x039f: 'O',
  0x03a0: '\\Pi ',
  0x03a1: 'P',
  0x03a3: '\\Sigma ',
  0x03a4: 'T',
  0x03a5: '\\Upsilon ',
  0x03a6: '\\Phi ',
  0x03a7: 'X',
  0x03a8: '\\Psi ',
  0x03a9: '\\Omega ',
  0x03b1: '\\alpha ',
  0x03b2: '\\beta ',
  0x03b3: '\\gamma ',
  0x03b4: '\\delta ',
  0x03b5: '\\varepsilon ',
  0x03b6: '\\zeta ',
  0x03b7: '\\eta ',
  0x03b8: '\\theta ',
  0x03b9: '\\iota ',
  0x03ba: '\\kappa ',
  0x03bb: '\\lambda ',
  0x03bc: '\\mu ',
  0x03bd: '\\nu ',
  0x03be: '\\xi ',
  0x03bf: 'o',
  0x03c0: '\\pi ',
  0x03c1: '\\rho ',
  0x03c2: '\\varsigma ',
  0x03c3: '\\sigma ',
  0x03c4: '\\tau ',
  0x03c5: '\\upsilon ',
  0x03c6: '\\varphi ',
  0x03c7: '\\chi ',
  0x03c8: '\\psi ',
  0x03c9: '\\omega ',
  0x03d1: '\\vartheta ',
  0x03d5: '\\phi ',
  0x03d6: '\\varpi ',
  0x2002: '\\;',
  0x2003: '\\quad ',
  0x2004: '\\;',
  0x2005: '\\:',
  0x2006: '\\,',
  0x2009: '\\,',
  0x200a: '\\,',
  0x2013: '-',
  0x2014: '-',
  0x2022: '\\bullet ',
  0x2026: '\\ldots ',
  0x2032: "'",
  0x2033: "''",
  0x2034: "'''",
  0x2102: '\\mathbb{C}',
  0x210d: '\\mathbb{H}',
  0x2111: '\\Im ',
  0x2115: '\\mathbb{N}',
  0x2118: '\\wp ',
  0x2119: '\\mathbb{P}',
  0x211a: '\\mathbb{Q}',
  0x211c: '\\Re ',
  0x211d: '\\mathbb{R}',
  0x2124: '\\mathbb{Z}',
  0x2135: '\\aleph ',
  0x2190: '\\leftarrow ',
  0x2191: '\\uparrow ',
  0x2192: '\\to ',
  0x2193: '\\downarrow ',
  0x2194: '\\leftrightarrow ',
  0x2195: '\\updownarrow ',
  0x21a6: '\\mapsto ',
  0x21d0: '\\Leftarrow ',
  0x21d1: '\\Uparrow ',
  0x21d2: '\\Rightarrow ',
  0x21d3: '\\Downarrow ',
  0x21d4: '\\Leftrightarrow ',
  0x2200: '\\forall ',
  0x2202: '\\partial ',
  0x2203: '\\exists ',
  0x2204: '\\nexists ',
  0x2205: '\\emptyset ',
  0x2207: '\\nabla ',
  0x2208: '\\in ',
  0x2209: '\\notin ',
  0x220b: '\\ni ',
  0x220f: '\\prod ',
  0x2210: '\\coprod ',
  0x2211: '\\sum ',
  0x2212: '-',
  0x2213: '\\mp ',
  0x2215: '/',
  0x2216: '\\setminus ',
  0x2217: '*',
  0x2218: '\\circ ',
  0x2219: '\\cdot ',
  0x221a: '\\sqrt',
  0x221d: '\\propto ',
  0x221e: '\\infty ',
  0x2220: '\\angle ',
  0x2223: '\\mid ',
  0x2225: '\\parallel ',
  0x2227: '\\wedge ',
  0x2228: '\\vee ',
  0x2229: '\\cap ',
  0x222a: '\\cup ',
  0x222b: '\\int ',
  0x222c: '\\iint ',
  0x222d: '\\iiint ',
  0x222e: '\\oint ',
  0x2234: '\\therefore ',
  0x2235: '\\because ',
  0x223c: '\\sim ',
  0x2243: '\\simeq ',
  0x2245: '\\cong ',
  0x2248: '\\approx ',
  0x2260: '\\ne ',
  0x2261: '\\equiv ',
  0x2264: '\\le ',
  0x2265: '\\ge ',
  0x226a: '\\ll ',
  0x226b: '\\gg ',
  0x2282: '\\subset ',
  0x2283: '\\supset ',
  0x2284: '\\not\\subset ',
  0x2286: '\\subseteq ',
  0x2287: '\\supseteq ',
  0x2295: '\\oplus ',
  0x2297: '\\otimes ',
  0x22a5: '\\perp ',
  0x22c5: '\\cdot ',
  0x22ef: '\\cdots ',
  0x22ee: '\\vdots ',
  0x22f1: '\\ddots ',
  0x2308: '\\lceil ',
  0x2309: '\\rceil ',
  0x230a: '\\lfloor ',
  0x230b: '\\rfloor ',
  0x2329: '\\langle ',
  0x232a: '\\rangle ',
  0x25b3: '\\triangle ',
  0x27e8: '\\langle ',
  0x27e9: '\\rangle ',
  // MathType Private Use Area (MTCode E000..F8FF) thường gặp
  0xe90b: '\\mathbb{R}',
  0xe90c: '\\mathbb{Z}',
  0xe90d: '\\mathbb{N}',
  0xe90e: '\\mathbb{Q}',
  0xe90f: '\\mathbb{C}',
  0xeb00: ' ',
  0xeb01: '\\,',
  0xeb02: '\\:',
  0xeb04: '\\;',
  0xeb05: '\\quad ',
  0xeb08: '\\!',
  0xec00: '(',
  0xec01: ')',
  0xec02: '[',
  0xec03: ']',
  0xec04: '\\{',
  0xec05: '\\}',
  0xec06: '|',
  0xec07: '|',
  0xec08: '|',
  0xec09: '\\|',
  0xec0a: '\\|',
  0xec0b: '\\langle ',
  0xec0c: '\\rangle ',
  0xee00: '\\triangle ',
  0xef00: ' ',
  0xef01: '\\,',
  0xef02: '\\:',
  0xef03: '\\;',
  0xef04: '\\quad ',
  0xef05: '\\qquad ',
  0xf020: ' ',
  0xf02b: '+',
  0xf02d: '-',
  0xf03d: '=',
  0xf0a3: '\\le ',
  0xf0a5: '\\infty ',
  0xf0ab: '\\leftrightarrow ',
  0xf0ac: '\\leftarrow ',
  0xf0ae: '\\to ',
  0xf0b0: '^{\\circ}',
  0xf0b1: '\\pm ',
  0xf0b3: '\\ge ',
  0xf0b4: '\\times ',
  0xf0b8: '\\div ',
  0xf0b9: '\\ne ',
  0xf0ba: '\\equiv ',
  0xf0bb: '\\approx ',
  0xf0bc: '\\ldots ',
  0xf0c6: '\\emptyset ',
  0xf0c7: '\\cap ',
  0xf0c8: '\\cup ',
  0xf0c9: '\\supset ',
  0xf0ca: '\\supseteq ',
  0xf0cb: '\\not\\subset ',
  0xf0cc: '\\subset ',
  0xf0cd: '\\subseteq ',
  0xf0ce: '\\in ',
  0xf0cf: '\\notin ',
  0xf0d0: '\\angle ',
  0xf0d1: '\\nabla ',
  0xf0d5: '\\prod ',
  0xf0d6: '\\sqrt',
  0xf0d7: '\\cdot ',
  0xf0d8: '\\neg ',
  0xf0d9: '\\wedge ',
  0xf0da: '\\vee ',
  0xf0db: '\\Leftrightarrow ',
  0xf0dc: '\\Leftarrow ',
  0xf0de: '\\Rightarrow ',
  0xf0e5: '\\sum ',
  0xf0f2: '\\int ',
};

// Ánh xạ font Symbol (8-bit, dùng cho MTEF v3 hoặc khi thiếu MTCode)
export const SYMBOL_8BIT_MAP = {
  0x22: '\\forall ',
  0x24: '\\exists ',
  0x27: '\\ni ',
  0x2a: '*',
  0x2d: '-',
  0x40: '\\cong ',
  0x41: 'A', 0x42: 'B', 0x43: 'X', 0x44: '\\Delta ', 0x45: 'E', 0x46: '\\Phi ',
  0x47: '\\Gamma ', 0x48: 'H', 0x49: 'I', 0x4a: '\\vartheta ', 0x4b: 'K', 0x4c: '\\Lambda ',
  0x4d: 'M', 0x4e: 'N', 0x4f: 'O', 0x50: '\\Pi ', 0x51: '\\Theta ', 0x52: 'P',
  0x53: '\\Sigma ', 0x54: 'T', 0x55: '\\Upsilon ', 0x56: '\\varsigma ', 0x57: '\\Omega ',
  0x58: '\\Xi ', 0x59: '\\Psi ', 0x5a: 'Z',
  0x5c: '\\therefore ',
  0x5e: '\\perp ',
  0x61: '\\alpha ', 0x62: '\\beta ', 0x63: '\\chi ', 0x64: '\\delta ', 0x65: '\\varepsilon ',
  0x66: '\\varphi ', 0x67: '\\gamma ', 0x68: '\\eta ', 0x69: '\\iota ', 0x6a: '\\phi ',
  0x6b: '\\kappa ', 0x6c: '\\lambda ', 0x6d: '\\mu ', 0x6e: '\\nu ', 0x6f: 'o',
  0x70: '\\pi ', 0x71: '\\theta ', 0x72: '\\rho ', 0x73: '\\sigma ', 0x74: '\\tau ',
  0x75: '\\upsilon ', 0x76: '\\varpi ', 0x77: '\\omega ', 0x78: '\\xi ', 0x79: '\\psi ', 0x7a: '\\zeta ',
  0x7e: '\\sim ',
  0xa2: "'",
  0xa3: '\\le ',
  0xa4: '/',
  0xa5: '\\infty ',
  0xab: '\\leftrightarrow ',
  0xac: '\\leftarrow ',
  0xad: '\\uparrow ',
  0xae: '\\to ',
  0xaf: '\\downarrow ',
  0xb0: '^{\\circ}',
  0xb1: '\\pm ',
  0xb2: "''",
  0xb3: '\\ge ',
  0xb4: '\\times ',
  0xb5: '\\propto ',
  0xb6: '\\partial ',
  0xb7: '\\bullet ',
  0xb8: '\\div ',
  0xb9: '\\ne ',
  0xba: '\\equiv ',
  0xbb: '\\approx ',
  0xbc: '\\ldots ',
  0xc0: '\\aleph ',
  0xc1: '\\Im ',
  0xc2: '\\Re ',
  0xc3: '\\wp ',
  0xc4: '\\otimes ',
  0xc5: '\\oplus ',
  0xc6: '\\emptyset ',
  0xc7: '\\cap ',
  0xc8: '\\cup ',
  0xc9: '\\supset ',
  0xca: '\\supseteq ',
  0xcb: '\\not\\subset ',
  0xcc: '\\subset ',
  0xcd: '\\subseteq ',
  0xce: '\\in ',
  0xcf: '\\notin ',
  0xd0: '\\angle ',
  0xd1: '\\nabla ',
  0xd5: '\\prod ',
  0xd6: '\\sqrt',
  0xd7: '\\cdot ',
  0xd8: '\\neg ',
  0xd9: '\\wedge ',
  0xda: '\\vee ',
  0xdb: '\\Leftrightarrow ',
  0xdc: '\\Leftarrow ',
  0xdd: '\\Uparrow ',
  0xde: '\\Rightarrow ',
  0xdf: '\\Downarrow ',
  0xe1: '\\langle ',
  0xe5: '\\sum ',
  0xf1: '\\rangle ',
  0xf2: '\\int ',
};

// Ánh xạ font MT Extra (8-bit)
export const MTEXTRA_8BIT_MAP = {
  0x23: '\\triangle ',
  0x26: '\\prime ',
  0x28: '\\frown ',
  0x29: '\\smile ',
  0x31: '\\cdots ',
  0x32: '\\vdots ',
  0x33: '\\ddots ',
  0x36: '\\ell ',
  0x43: '\\mathbb{C}',
  0x4e: '\\mathbb{N}',
  0x51: '\\mathbb{Q}',
  0x52: '\\mathbb{R}',
  0x5a: '\\mathbb{Z}',
  0x68: '\\hbar ',
  0x6c: '\\ell ',
  0x70: '\\perp ',
  0x72: '\\parallel ',
};

export const KNOWN_MATH_FUNCS = new Set([
  'sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'arcsin', 'arccos', 'arctan',
  'sinh', 'cosh', 'tanh', 'log', 'ln', 'lg', 'lim', 'max', 'min', 'sup', 'inf', 'det', 'gcd', 'exp', 'arg', 'deg',
]);

// Toán tử lớn theo selector MTEF (tmSUM..tmINTER)
export const LARGE_OP_MAP = {
  16: '\\sum',
  17: '\\prod',
  18: '\\coprod',
  19: '\\bigcup',
  20: '\\bigcap',
};

// Cặp ngoặc chuẩn theo selector MTEF (tmANGLE..tmCEILING)
export const FENCE_PAIR_BY_SELECTOR = {
  0: ['\\langle ', '\\rangle '], // tmANGLE
  1: ['(', ')'], // tmPAREN
  2: ['\\{', '\\}'], // tmBRACE
  3: ['[', ']'], // tmBRACK
  4: ['|', '|'], // tmBAR
  5: ['\\|', '\\|'], // tmDBAR
  6: ['\\lfloor ', '\\rfloor '], // tmFLOOR
  7: ['\\lceil ', '\\rceil '], // tmCEILING
};

function escapeAsciiLatexChar(code) {
  const ch = String.fromCharCode(code);
  if (ch === '{' || ch === '}') return `\\${ch}`;
  if (ch === '%') return '\\%';
  return ch;
}

export function mapMtCodeToLatex(mtcode, fontPos8, fontNameHint = '', typeface = 0) {
  if (mtcode && Object.prototype.hasOwnProperty.call(MTCODE_TO_LATEX, mtcode)) {
    return MTCODE_TO_LATEX[mtcode];
  }

  const lowerFont = String(fontNameHint || '').toLowerCase();
  const isSymbolFont = lowerFont.includes('symbol') || typeface === 4 || typeface === 5 || typeface === 6;
  const isMtExtra = lowerFont.includes('mt extra') || typeface === 11;

  if (!mtcode || (mtcode >= 0xe000 && mtcode <= 0xf8ff)) {
    const code8 = fontPos8 != null ? fontPos8 : mtcode & 0xff;
    if (isMtExtra && Object.prototype.hasOwnProperty.call(MTEXTRA_8BIT_MAP, code8)) {
      return MTEXTRA_8BIT_MAP[code8];
    }
    if (isSymbolFont && Object.prototype.hasOwnProperty.call(SYMBOL_8BIT_MAP, code8)) {
      return SYMBOL_8BIT_MAP[code8];
    }
    if (code8 >= 0x20 && code8 <= 0x7e) {
      return escapeAsciiLatexChar(code8);
    }
  }

  if (mtcode >= 0x20 && mtcode <= 0x7e) {
    return escapeAsciiLatexChar(mtcode);
  }
  if ((mtcode >= 0x0080 && mtcode <= 0xd7ff) || (mtcode >= 0xf900 && mtcode <= 0xfffd)) {
    return String.fromCharCode(mtcode);
  }

  return '';
}

export function applyEmbellishments(base, embells) {
  let out = base;
  for (const e of embells) {
    switch (e) {
      case 2: out = `\\dot{${out}}`; break;
      case 3: out = `\\ddot{${out}}`; break;
      case 4: out = `\\dddot{${out}}`; break;
      case 5: out = `${out}'`; break;
      case 6: out = `${out}''`; break;
      case 7: out = `\\backprime ${out}`; break;
      case 8: out = `\\tilde{${out}}`; break;
      case 9: out = `\\hat{${out}}`; break;
      case 10: out = `\\not ${out}`; break;
      case 11:
      case 14: out = `\\vec{${out}}`; break;
      case 12:
      case 15: out = `\\overleftarrow{${out}}`; break;
      case 13: out = `\\overleftrightarrow{${out}}`; break;
      case 16:
      case 17: out = `\\bar{${out}}`; break;
      case 18: out = `${out}'''`; break;
      case 19: out = `\\overset{\\frown}{${out}}`; break;
      case 20: out = `\\breve{${out}}`; break;
      case 21:
      case 22:
      case 25: out = `\\underline{${out}}`; break;
      case 26: out = `\\underset{\\sim}{${out}}`; break;
      case 28: out = `\\underrightarrow{${out}}`; break;
      case 29: out = `\\underleftarrow{${out}}`; break;
      case 30: out = `\\underleftrightarrow{${out}}`; break;
      default: break;
    }
  }
  return out;
}
