import { hexFrom, namedColour } from './colour.mjs';
import { lineIndex } from './files.mjs';

const COLOUR_FN = String.raw`(?:rgba?|hsla?|oklch|oklab)\([^()]*\)`;
const COLOUR_IN_VALUE = new RegExp(String.raw`#[\da-fA-F]{3,8}\b|\b${COLOUR_FN}|\b[a-zA-Z]+\b`, 'gu');
const COLOUR_STRING = new RegExp(String.raw`(['"\x60])\s*(#[\da-fA-F]{3,8}|${COLOUR_FN})\s*\1`, 'gu');
const LENGTH = /(-?\d*\.?\d+)(px|rem|em|dp|sp|pt)?\b/gu;
const TOKENISH =
  /theme|token|colou?r|palette|brand|swatch|scheme|design|vars\b|variables|shade|tint|hues?\b|semantic|^c$|^tw$/iu;
export const TOKEN_PATH =
  /(^|\/)(tokens?|themes?|palette|colou?rs?|design[-_]?(tokens|system)?|variables|vars|_variables|foundations?|brand|styles\/(base|root|globals?))(\.|\/|-|_)|(^|\/)(tailwind\.config|theme\.config)\.|(^|\/)(colou?rs|themes?|tokens|dimens|styles|type|typography)\.(xml|kt|swift|dart|py|xaml|cs|json)$|(^|\/)(Colou?r|Theme|Type|Dimens?|Palette|Tokens?)\.(kt|swift|dart|cs)$|(^|\/)(App|Colou?rs|Theme|Styles|Generic)\.xaml$/iu;

const COLOUR_PROPS =
  /^(color|background(-color)?|background-image|border(-(top|right|bottom|left|block|inline)(-(start|end))?)?(-color)?|outline(-color)?|fill|stroke|box-shadow|text-shadow|caret-color|accent-color|column-rule(-color)?|text-decoration(-color)?|stop-color|flood-color|lighting-color|scrollbar-color|-webkit-text-fill-color|-webkit-tap-highlight-color|filter|mask)$/u;
const SPACE_PROPS =
  /^(margin|padding|gap|row-gap|column-gap|grid-gap|inset|scroll-padding|scroll-margin)(-(top|right|bottom|left|block|inline|x|y)(-(start|end))?)?$/u;
const RADIUS_PROPS = /^border(-(top|bottom)-(left|right))?-radius$|^border-(start|end)-(start|end)-radius$/u;
const SIZE_PROPS = /^font-size$/u;
const FONT_PROPS = /^font-family$/u;
const KEYWORDS = new Set(['transparent', 'currentcolor', 'inherit', 'initial', 'unset', 'none', 'auto', 'revert']);

const TW_FAMILIES =
  'slate|gray|grey|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|white|black|primary|secondary|accent|muted|background|foreground|destructive|card|popover|border|input|ring|success|warning|danger|error|info|brand|surface';
const TW_COLOUR = new RegExp(
  String.raw`(?<![\w-])(?:[\w-]+:)*(bg|text|border|ring|fill|stroke|from|to|via|divide|outline|decoration|accent|caret|placeholder|shadow|ring-offset)-(?:(\[[^\]\s]+\])|((?:${TW_FAMILIES})(?:-\d{2,3})?))(?:\/\d+)?(?![\w-])`,
  'gu',
);
const TW_SPACE =
  /(?<![\w-])(?:[\w-]+:)*-?(p|px|py|pt|pr|pb|pl|ps|pe|m|mx|my|mt|mr|mb|ml|ms|me|gap|gap-x|gap-y|space-x|space-y|inset|top|left|right|bottom)-(\d+(?:\.5)?|px|\[[^\]\s]+\])(?![\w-])/gu;
const TW_RADIUS =
  /(?<![\w-])(?:[\w-]+:)*rounded(?:-(?:t|r|b|l|tl|tr|bl|br|s|e|ss|se|es|ee))?(?:-(none|sm|md|lg|xl|2xl|3xl|full|\[[^\]\s]+\]))?(?![\w-])/gu;
const TW_SIZE = /(?<![\w-])(?:[\w-]+:)*text-(xs|sm|base|lg|xl|[2-9]xl|\[[\d.]+(?:px|rem|em)\])(?![\w-])/gu;

const THEME_MARKERS = [
  [/prefers-color-scheme\s*:\s*dark/u, 'media-dark'],
  [/prefers-color-scheme\s*:\s*light/u, 'media-light'],
  [/\[data-(theme|mode|color-scheme)[=~\]]/u, 'data-theme'],
  [/(^|[\s,{(])(html|:root|body)?\.(dark|theme-dark|dark-mode|dark-theme)\b/mu, 'class-dark'],
  [/(?<![\w-])dark:[\w-]/u, 'tailwind-dark'],
  [/matchMedia\(\s*['"]\(prefers-color-scheme/u, 'media-dark'],
  [/\bcolor-scheme\s*:\s*(light\s+dark|dark\s+light)/u, 'color-scheme'],
  [/\bisSystemInDarkTheme\(\)|\bdarkColorScheme\(/u, 'compose-dark'],
  [/colorScheme\s*==\s*\.dark|\.preferredColorScheme\(|@Environment\(\\\.colorScheme\)/u, 'swift-dark'],
  [/ThemeDictionaries|RequestedTheme(Variant)?\b|ThemeVariant\.Dark/u, 'xaml-themes'],
  [/\bdarkTheme\s*:|ThemeMode\.(dark|system)/u, 'flutter-dark'],
  [/set_appearance_mode\(|ttkbootstrap|\.theme_use\(/u, 'tk-themes'],
  [/"appearances"\s*:\s*\[\s*\{\s*"appearance"\s*:\s*"luminosity"/u, 'colorset-dark'],
];

export function themeMarks(file, text) {
  const marks = [];
  if (/(^|\/)res\/values-night[^/]*\//u.test(file)) {
    marks.push('android-night');
  }
  for (const [re, mark] of THEME_MARKERS) {
    if (re.test(text)) {
      marks.push(mark);
    }
  }
  return marks;
}

function recorder(file, text, out) {
  const lineOf = lineIndex(text);
  const tokenFile = TOKEN_PATH.test(file);
  return {
    tokenFile,
    lineOf,
    colour(raw, index, { role = 'literal', token = null, argb = false, prop = null } = {}) {
      const value = hexFrom(raw, { argb });
      if (!value) {
        return false;
      }
      out.push({
        kind: 'colour',
        value,
        raw: String(raw).trim().slice(0, 60),
        file,
        line: lineOf(index),
        role,
        token,
        prop,
      });
      return true;
    },
    name(token, index) {
      out.push({ kind: 'name', value: null, raw: token, file, line: lineOf(index), role: 'name', token, prop: null });
    },
    ref(kind, token, index, prop = null) {
      out.push({ kind, value: null, raw: token, file, line: lineOf(index), role: 'ref', token, prop });
    },
    length(kind, number, unit, index, { role = 'literal', token = null, raw = null, prop = null } = {}) {
      const value = toPx(Number(number), unit);
      if (!Number.isFinite(value) || (role === 'literal' && value === 0)) {
        return;
      }
      out.push({ kind, value, raw: raw ?? `${number}${unit ?? ''}`, file, line: lineOf(index), role, token, prop });
    },
    font(family, index, { role = 'literal', token = null } = {}) {
      const value = firstFamily(family);
      if (!value) {
        return;
      }
      out.push({
        kind: 'font',
        value,
        raw: family.trim().slice(0, 80),
        file,
        line: lineOf(index),
        role,
        token,
        prop: null,
      });
    },
  };
}

const toPx = (n, unit) => (unit === 'rem' || unit === 'em' ? n * 16 : n);

function firstFamily(family) {
  const first = String(family)
    .split(',')[0]
    .trim()
    .replaceAll(/^['"]|['"]$/gu, '')
    .trim();
  if (!first || /^(var|\$|@|inherit|initial|unset)/u.test(first) || first.length > 40) {
    return null;
  }
  return first;
}

export function kindOfName(name) {
  const n = name.toLowerCase();
  if (/line-?height|leading|tracking|letter-?spacing|weight/u.test(n)) {
    return null;
  }
  if (/radius|rounded|corner|round\b/u.test(n)) {
    return 'radius';
  }
  if (
    /font-?size|text-?size|fs-|type-?scale|^--text-(xs|sm|base|md|lg|xl|\d)|textsize|fontsize|size-(xs|sm|md|lg|xl)|heading|caption|body/u.test(
      n,
    )
  ) {
    return 'size';
  }
  if (/font|family|typeface/u.test(n)) {
    return 'font';
  }
  if (/space|spacing|gap|pad|margin|gutter|inset|^--s-?\d|^--sp-|stack|grid|unit/u.test(n)) {
    return 'space';
  }
  return null;
}

export function readCss(file, text, out, { inline = false, offset = 0, base = text } = {}) {
  const start = out.length;
  readCssValues(file, text, out, { inline, offset, base });
  if (inline) {
    for (const record of out.slice(start)) {
      record.inline = true;
    }
  }
}

function readCssValues(file, text, out, { inline, offset, base }) {
  const rec = recorder(file, base, out);
  const DECL = /(^|[;{\s])((?:--|\$|@)?[\w-]+)\s*:\s*([^;{}]+?)\s*(?=;|\}|$)/gmu;
  for (const match of text.matchAll(DECL)) {
    const [, , prop, rawValue] = match;
    const at = offset + match.index + match[1].length;
    const value = rawValue.replace(/!important$/u, '').trim();
    if (
      /^(@media|@supports|@include|@extend|@use|@import|@font-face|@keyframes|@layer|@apply|@container)$/u.test(prop)
    ) {
      continue;
    }
    if (
      /^[a-z-]+$/u.test(prop) &&
      /^(hover|focus|active|before|after|root|not|is|where|has|nth|first|last|visited|disabled|checked)/u.test(value)
    ) {
      continue;
    }
    const isToken = /^(--|\$|@)/u.test(prop);
    if (isToken) {
      rec.name(prop, at);
    }
    for (const ref of value.matchAll(/var\(\s*(--[\w-]+)/gu)) {
      rec.ref('token', ref[1], at, prop);
    }
    for (const ref of value.matchAll(/(?<![\w-])(\$[\w-]+|@[\w-]+)/gu)) {
      if (!/^@(media|supports|import|include)$/u.test(ref[1])) {
        rec.ref('token', ref[1], at, prop);
      }
    }
    const stripped = value.replaceAll(/var\([^()]*(\([^()]*\))?[^()]*\)/gu, ' ').replaceAll(/url\([^)]*\)/gu, ' ');
    if (isToken) {
      const kind = kindOfName(prop);
      let coloured = false;
      for (const c of stripped.matchAll(COLOUR_IN_VALUE)) {
        if (/^[a-z]+$/iu.test(c[0]) && !namedColour(c[0])) {
          continue;
        }
        if (/^[a-z]+$/iu.test(c[0]) && kind) {
          continue;
        }
        coloured = rec.colour(c[0], at, { role: 'declare', token: prop }) || coloured;
      }
      if (!coloured && kind === 'font') {
        rec.font(stripped, at, { role: 'declare', token: prop });
      } else if (!coloured && kind && /^\s*-?[\d.]+(px|rem|em)?\s*$/u.test(stripped)) {
        const [, n, unit] = /(-?[\d.]+)(px|rem|em)?/u.exec(stripped);
        rec.length(kind, n, unit, at, { role: 'declare', token: prop, raw: stripped.trim() });
      }
      continue;
    }
    const lower = prop.toLowerCase();
    if (COLOUR_PROPS.test(lower) || inline) {
      for (const c of stripped.matchAll(COLOUR_IN_VALUE)) {
        const word = c[0];
        if (
          /^[a-z]+$/iu.test(word) &&
          (!COLOUR_PROPS.test(lower) || KEYWORDS.has(word.toLowerCase()) || !namedColour(word))
        ) {
          continue;
        }
        rec.colour(word, at, { prop: lower });
      }
    }
    if (SPACE_PROPS.test(lower) || RADIUS_PROPS.test(lower) || SIZE_PROPS.test(lower)) {
      const kind = SPACE_PROPS.test(lower) ? 'space' : RADIUS_PROPS.test(lower) ? 'radius' : 'size';
      if (/calc|clamp|min\(|max\(/u.test(stripped)) {
        continue;
      }
      for (const m of stripped.matchAll(LENGTH)) {
        if (m[2] && m[2] !== 'dp' && m[2] !== 'sp') {
          rec.length(kind, m[1], m[2], at, { prop: lower });
        }
      }
    }
    if (FONT_PROPS.test(lower)) {
      rec.font(stripped, at);
    }
  }
}

export function readMarkup(file, text, out, js) {
  for (const block of text.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/giu)) {
    readCss(file, block[1], out, { offset: block.index + block[0].indexOf('>') + 1, base: text });
  }
  for (const attr of text.matchAll(/\sstyle\s*=\s*(["'])([^"']*)\1/gu)) {
    readCss(file, attr[2], out, { offset: attr.index, base: text, inline: true });
  }
  for (const block of text.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/giu)) {
    js(file, block[1], out, { offset: block.index, base: text });
  }
}

function blocksOf(text) {
  const blocks = [];
  const START =
    /^[ \t]*(?:export\s+)?(?:default\s+)?(?:const|let|var|val|static\s+(?:const|final|readonly)?|final|private\s+val|internal\s+val|public\s+static\s+(?:readonly\s+)?\w+)?\s*([A-Za-z_$][\w$]*)\s*(?::[^=\n]{0,60})?=\s*(?:Object\.freeze\(|createTheme\(|extendTheme\(|defineConfig\(|makeTheme\(|createTokens\(|dict\()?\s*([{[(])/gmu;
  for (const m of text.matchAll(START)) {
    if (/^[ \t]*[A-Za-z_$][\w$]*=[{[(]$/u.test(m[0])) {
      continue;
    }
    const open = m[2];
    const close = open === '{' ? '}' : open === '[' ? ']' : ')';
    let depth = 0;
    let end = text.length;
    for (let at = m.index + m[0].length - 1; at < text.length; at += 1) {
      const ch = text[at];
      if (ch === open) {
        depth += 1;
      } else if (ch === close) {
        depth -= 1;
        if (depth === 0) {
          end = at;
          break;
        }
      }
    }
    blocks.push({ name: m[1], start: m.index, end });
  }
  const top = /^[ \t]*(?:module\.exports\s*=|export\s+default)\s*\{/gmu;
  for (const m of text.matchAll(top)) {
    blocks.push({ name: 'exports', start: m.index, end: text.length });
  }
  return blocks;
}

const STYLE_PROP =
  /^(colou?r|fill|stroke|stop-?colou?r|flood-?colou?r|lighting-?colou?r|background(-?colou?r)?|border(-?\w+)?-?colou?r|outline-?colou?r|text-?colou?r|caret-?colou?r|accent-?colou?r|shadow-?colou?r|(fill|stroke)-?style|tint-?colou?r|colou?rs)$/iu;

function inCallArgs(text, index) {
  const lineStart = text.lastIndexOf('\n', index - 1) + 1;
  return /[\w$]\([^()]*,[^()]*$/u.test(text.slice(lineStart, index));
}

function keyBefore(text, index) {
  const lineStart = text.lastIndexOf('\n', index - 1) + 1;
  const head = text.slice(lineStart, index);
  const m = /([\w$-]+|'[^']+'|"[^"]+")\s*[:=]\s*(?:[\w.]+\()?\s*$/u.exec(head);
  return m ? m[1].replaceAll(/['"]/gu, '') : null;
}

function declaredAt(blocks, text, index, tokenFile, fallbackName) {
  const block = blocks.findLast((b) => b.start <= index && index <= b.end);
  const key = keyBefore(text, index);
  if (!key && inCallArgs(text, index)) {
    return { role: 'literal', token: null };
  }
  if (block && TOKENISH.test(block.name)) {
    return { role: 'declare', token: key ? `${block.name}.${key}` : block.name };
  }
  if (key && /^[A-Z][A-Z\d_]{2,}$/u.test(key)) {
    return { role: 'declare', token: key };
  }
  if (tokenFile && (block || key)) {
    return { role: 'declare', token: key ? (block ? `${block.name}.${key}` : key) : block.name };
  }
  if (fallbackName && key && TOKENISH.test(key) && !STYLE_PROP.test(key)) {
    return { role: 'declare', token: key };
  }
  return { role: 'literal', token: null };
}

export function readScript(file, text, out, { offset = 0, base = text, tailwind = false, canvas = false } = {}) {
  const rec = recorder(file, base, out);
  const blocks = blocksOf(text);
  const seen = new Set();
  for (const m of text.matchAll(COLOUR_STRING)) {
    const at = m.index + 1;
    seen.add(at);
    const where = declaredAt(blocks, text, m.index, rec.tokenFile, true);
    rec.colour(m[2], offset + at, { ...where, prop: keyBefore(text, m.index) });
  }
  const CSS_IN_STRING =
    /\b(color|background(?:-color)?|border(?:-[a-z]+)*-color|border|fill|stroke|outline|box-shadow|fillStyle|strokeStyle|shadowColor)\s*[:=]\s*([^;'"`\n{}]+)/gu;
  for (const m of text.matchAll(CSS_IN_STRING)) {
    for (const c of m[2].matchAll(new RegExp(String.raw`#[\da-fA-F]{3,8}\b|\b${COLOUR_FN}`, 'gu'))) {
      const at = m.index + m[0].indexOf(m[2]) + c.index;
      if ([...seen].some((s) => Math.abs(s - at) < 3)) {
        continue;
      }
      seen.add(at);
      rec.colour(c[0], offset + at, { prop: m[1] });
    }
  }
  if (canvas) {
    for (const m of text.matchAll(/(?<![\w.])0x([\da-fA-F]{6})\b/gu)) {
      const where = declaredAt(blocks, text, m.index, rec.tokenFile, true);
      rec.colour(`#${m[1]}`, offset + m.index, where);
    }
  }
  for (const m of text.matchAll(/var\(\s*(--[\w-]+)/gu)) {
    rec.ref('token', m[1], offset + m.index);
  }
  for (const m of text.matchAll(
    /(?<!["'`][\w.-]*)\b(?:theme|colou?rs?|palette|tokens?|COLOU?RS?|THEME|PALETTE|TOKENS?|C|T)\.(?:[\w$]+\.)*([\w$]+)\b(?!\s*[(=:])/gu,
  )) {
    rec.ref('token', m[1], offset + m.index);
  }
  const STYLE_LEN =
    /\b(padding|margin|gap|rowGap|columnGap|(?:padding|margin)(?:Top|Right|Bottom|Left|Horizontal|Vertical|Inline|Block|Start|End)|borderRadius|(?:border(?:Top|Bottom)(?:Left|Right)Radius)|fontSize)\s*:\s*(['"]?)(-?\d+(?:\.\d+)?)(px|rem|em)?\2(?=\s*[,}\n])/gu;
  for (const m of text.matchAll(STYLE_LEN)) {
    const kind = /Radius/u.test(m[1]) ? 'radius' : m[1] === 'fontSize' ? 'size' : 'space';
    const where = declaredAt(blocks, text, m.index, rec.tokenFile, false);
    rec.length(kind, m[3], m[4], offset + m.index, { ...where, prop: m[1] });
  }
  for (const m of text.matchAll(/\bfontFamily\s*:\s*(['"`])([^'"`]+)\1/gu)) {
    const where = declaredAt(blocks, text, m.index, rec.tokenFile, false);
    rec.font(m[2], offset + m.index, where);
  }
  if (/\bfont\s*=\s*['"`]/u.test(text)) {
    for (const m of text.matchAll(/\bfont\s*=\s*(['"`])(?:[\w\s]*?)(\d+(?:\.\d+)?)px\s+([^'"`]+)\1/gu)) {
      rec.length('size', m[2], 'px', offset + m.index, { prop: 'canvas-font' });
      rec.font(m[3], offset + m.index);
    }
  }
  if (tailwind) {
    readTailwind(rec, text, offset);
  }
}

function readTailwind(rec, text, offset) {
  const classy = /(?:className|class|clsx|cn|cva|tw|classList\.add)\s*[=(:]\s*|['"`]/u;
  if (!classy.test(text)) {
    return;
  }
  for (const m of text.matchAll(TW_COLOUR)) {
    if (m[2]) {
      const inner = m[2].slice(1, -1).replaceAll('_', ' ');
      if (inner.startsWith('var(') || inner.startsWith('--')) {
        rec.ref('token', inner.replace(/^var\(\s*|\s*\)$/gu, ''), offset + m.index, `tw-${m[1]}`);
      } else {
        rec.colour(inner, offset + m.index, { prop: `tw-${m[1]}` });
      }
    } else {
      rec.ref('token', `tw:${m[3]}`, offset + m.index, `tw-${m[1]}`);
    }
  }
  for (const m of text.matchAll(TW_SPACE)) {
    if (m[2].startsWith('[')) {
      const inner = /^\[(-?[\d.]+)(px|rem|em)\]$/u.exec(m[2]);
      if (inner) {
        rec.length('space', inner[1], inner[2], offset + m.index, { prop: `tw-${m[1]}`, raw: m[0] });
      }
    } else {
      rec.ref('space', `tw:space-${m[2]}`, offset + m.index, `tw-${m[1]}`);
    }
  }
  for (const m of text.matchAll(TW_RADIUS)) {
    const inner = m[1] && /^\[(-?[\d.]+)(px|rem|em)\]$/u.exec(m[1]);
    if (inner) {
      rec.length('radius', inner[1], inner[2], offset + m.index, { prop: 'tw-rounded', raw: m[0] });
    } else {
      rec.ref('radius', `tw:rounded-${m[1] ?? 'DEFAULT'}`, offset + m.index, 'tw-rounded');
    }
  }
  for (const m of text.matchAll(TW_SIZE)) {
    const inner = /^\[([\d.]+)(px|rem|em)\]$/u.exec(m[1]);
    if (inner) {
      rec.length('size', inner[1], inner[2], offset + m.index, { prop: 'tw-text', raw: m[0] });
    } else {
      rec.ref('size', `tw:text-${m[1]}`, offset + m.index, 'tw-text');
    }
  }
}

export function readAndroidXml(file, text, out) {
  const rec = recorder(file, text, out);
  for (const m of text.matchAll(/<color\s+name\s*=\s*"([\w.]+)"\s*>\s*([^<\s]+)\s*<\/color>/gu)) {
    if (m[2].startsWith('@')) {
      rec.ref('token', m[2].replace(/^@(android:)?color\//u, ''), m.index);
    } else {
      rec.colour(m[2], m.index, { role: 'declare', token: m[1], argb: true });
    }
  }
  for (const m of text.matchAll(/<dimen\s+name\s*=\s*"([\w.]+)"\s*>\s*(-?[\d.]+)(dp|sp|px|dip)\s*<\/dimen>/gu)) {
    const kind = m[3] === 'sp' ? 'size' : (kindOfName(m[1]) ?? 'space');
    rec.length(kind === 'font' ? 'size' : kind, m[2], m[3], m.index, { role: 'declare', token: m[1] });
  }
  for (const m of text.matchAll(/<item\s+name\s*=\s*"([\w:.]+)"\s*>\s*([^<\s]+)\s*<\/item>/gu)) {
    const value = m[2];
    if (value.startsWith('#')) {
      rec.colour(value, m.index, { role: 'declare', token: m[1], argb: true });
    } else if (/^@(android:)?color\//u.test(value)) {
      rec.ref('token', value.replace(/^@(android:)?color\//u, ''), m.index, m[1]);
    } else if (value.startsWith('@dimen/')) {
      rec.ref('space', value.slice(7), m.index, m[1]);
    } else if (/^-?[\d.]+(dp|sp)$/u.test(value)) {
      const [, n, unit] = /^(-?[\d.]+)(dp|sp)$/u.exec(value);
      rec.length(unit === 'sp' ? 'size' : (kindOfName(m[1]) ?? 'space'), n, unit, m.index, {
        role: 'declare',
        token: m[1],
      });
    }
  }
  for (const m of text.matchAll(/\b(?:android|app|tools):(\w+)\s*=\s*"([^"]+)"/gu)) {
    const [, attr, value] = m;
    if (
      /^(textColor\w*|background\w*|tint|backgroundTint|strokeColor|fillColor|color|cardBackgroundColor|startColor|endColor|centerColor|textColorHint|textColorLink|iconTint|rippleColor|indicatorColor|colorControl\w*|strokeColor)$/u.test(
        attr,
      )
    ) {
      if (value.startsWith('#')) {
        rec.colour(value, m.index, { argb: true, prop: attr });
      } else if (/^[@?](android:)?(color|attr)\//u.test(value) || /^\?(android:)?attr\//u.test(value)) {
        rec.ref('token', value.replace(/^[@?](android:)?(color|attr)\//u, ''), m.index, attr);
      }
    } else if (
      /^(padding|layout_margin|margin|paddingHorizontal|paddingVertical|layout_marginHorizontal|layout_marginVertical|(padding|layout_margin)(Top|Bottom|Left|Right|Start|End)|itemSpacing|dividerInsetStart|contentPadding\w*)$/u.test(
        attr,
      )
    ) {
      if (value.startsWith('@dimen/')) {
        rec.ref('space', value.slice(7), m.index, attr);
      } else {
        const len = /^(-?[\d.]+)(dp|dip|px)$/u.exec(value);
        if (len) {
          rec.length('space', len[1], len[2], m.index, { prop: attr });
        }
      }
    } else if (/^(textSize)$/u.test(attr)) {
      if (value.startsWith('@dimen/')) {
        rec.ref('size', value.slice(7), m.index, attr);
      } else {
        const len = /^([\d.]+)(sp|dp|px)$/u.exec(value);
        if (len) {
          rec.length('size', len[1], len[2], m.index, { prop: attr });
        }
      }
    } else if (
      /^(radius|cornerRadius|cardCornerRadius|topLeftRadius|topRightRadius|bottomLeftRadius|bottomRightRadius)$/u.test(
        attr,
      )
    ) {
      const len = /^([\d.]+)(dp|px)$/u.exec(value);
      if (len) {
        rec.length('radius', len[1], len[2], m.index, { prop: attr });
      } else if (value.startsWith('@dimen/')) {
        rec.ref('radius', value.slice(7), m.index, attr);
      }
    } else if (/^(fontFamily)$/u.test(attr) && !value.startsWith('@')) {
      rec.font(value, m.index);
    }
  }
}

export function readKotlinJava(file, text, out) {
  const rec = recorder(file, text, out);
  for (const m of text.matchAll(
    /^[ \t]*(?:(?:private|internal|public)\s+)?(?:const\s+)?val\s+(\w+)\s*(?::\s*Color\s*)?=\s*Color\(\s*(0x[\da-fA-F]{6,8})\s*\)/gmu,
  )) {
    rec.colour(m[2], m.index, { role: 'declare', token: m[1], argb: true });
  }
  const declared = new Set(out.filter((v) => v.file === file && v.role === 'declare').map((v) => v.line));
  for (const m of text.matchAll(/\bColor\(\s*(0x[\da-fA-F]{6,8})\s*\)/gu)) {
    if (!declared.has(rec.lineOf(m.index))) {
      const named = /(\w+)\s*=\s*Color\(\s*0x/u.exec(text.slice(m.index - 40, m.index + 12));
      const inScheme = /(?:light|dark)ColorScheme\(|ColorScheme\(/u.test(
        text.slice(Math.max(0, m.index - 2000), m.index),
      );
      if (inScheme && named) {
        rec.colour(m[1], m.index, { role: 'declare', token: named[1], argb: true });
      } else {
        rec.colour(m[1], m.index, { argb: true, prop: 'Color' });
      }
    }
  }
  for (const m of text.matchAll(/\bColor\.(?:parseColor|valueOf)\(\s*"(#[\da-fA-F]{6,8})"\s*\)/gu)) {
    rec.colour(m[1], m.index, { argb: true, prop: 'parseColor' });
  }
  for (const m of text.matchAll(/\bColor\.(?:rgb|argb)\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*(\d+)\s*)?\)/gu)) {
    const nums = m.slice(1).filter(Boolean).map(Number);
    const [r, g, b] = nums.length === 4 ? nums.slice(1) : nums;
    rec.colour(`rgb(${r},${g},${b})`, m.index, { prop: 'Color.rgb' });
  }
  for (const m of text.matchAll(
    /\bColor\.(Red|Blue|Green|Black|White|Gray|Grey|Yellow|Cyan|Magenta|DarkGray|LightGray|RED|BLUE|GREEN|BLACK|WHITE|GRAY|YELLOW|CYAN|MAGENTA|DKGRAY|LTGRAY)\b/gu,
  )) {
    const word = m[1].toLowerCase().replace('dk', 'dark').replace('lt', 'light');
    rec.colour(word, m.index, { prop: 'Color.named' });
  }
  for (const m of text.matchAll(
    /\bMaterialTheme\.colorScheme\.(\w+)|\bR\.color\.(\w+)|\bcolorResource\(\s*R\.color\.(\w+)/gu,
  )) {
    rec.ref('token', m[1] ?? m[2] ?? m[3], m.index);
  }
  for (const m of text.matchAll(
    /^[ \t]*(?:(?:private|internal|public)\s+)?val\s+(\w+)\s*(?::\s*Dp\s*)?=\s*([\d.]+)\.dp\b/gmu,
  )) {
    rec.length(kindOfName(m[1]) === 'radius' ? 'radius' : 'space', m[2], 'dp', m.index, {
      role: 'declare',
      token: m[1],
    });
  }
  for (const m of text.matchAll(
    /\b(padding|spacedBy|PaddingValues|Spacer\(Modifier\.(?:height|width)|contentPadding)\s*\(([^()]*)\)/gu,
  )) {
    for (const len of m[2].matchAll(/([\d.]+)\.dp\b/gu)) {
      rec.length('space', len[1], 'dp', m.index, { prop: m[1] });
    }
  }
  for (const m of text.matchAll(/\b(RoundedCornerShape|clip\(RoundedCornerShape)\(\s*([\d.]+)\.dp/gu)) {
    rec.length('radius', m[2], 'dp', m.index, { prop: 'RoundedCornerShape' });
  }
  for (const m of text.matchAll(/\bfontSize\s*=\s*([\d.]+)\.sp\b/gu)) {
    const where =
      /^\s*(?:val\s+\w+\s*=\s*)?TextStyle\(/mu.test(text.slice(Math.max(0, m.index - 300), m.index)) && rec.tokenFile
        ? { role: 'declare', token: 'TextStyle' }
        : {};
    rec.length('size', m[1], 'sp', m.index, { prop: 'fontSize', ...where });
  }
  for (const m of text.matchAll(/\bMaterialTheme\.typography\.(\w+)/gu)) {
    rec.ref('size', m[1], m.index);
  }
  for (const m of text.matchAll(/\bMaterialTheme\.shapes\.(\w+)/gu)) {
    rec.ref('radius', m[1], m.index);
  }
}

function channelOf(raw) {
  const t = raw.trim();
  const div = /^([\d.]+)\s*\/\s*([\d.]+)$/u.exec(t);
  if (div) {
    return (Number(div[1]) / Number(div[2])) * 255;
  }
  const n = Number(t);
  return n <= 1 ? n * 255 : n;
}

export function readSwift(file, text, out) {
  const rec = recorder(file, text, out);
  const declOf = (index) => {
    const head = text.slice(text.lastIndexOf('\n', index - 1) + 1, index);
    const m = /(?:static\s+)?(?:let|var)\s+(\w+)\s*(?::\s*\w+)?\s*=\s*$/u.exec(head);
    return m ? { role: 'declare', token: m[1] } : {};
  };
  for (const m of text.matchAll(
    /\b(?:UI|NS)?Colou?r\(\s*(?:red|displayP3Red)\s*:\s*([^,]+),\s*green\s*:\s*([^,]+),\s*blue\s*:\s*([^,)]+)/gu,
  )) {
    const [r, g, b] = [m[1], m[2], m[3]].map(channelOf);
    if ([r, g, b].every(Number.isFinite)) {
      rec.colour(`rgb(${r},${g},${b})`, m.index, { ...declOf(m.index), prop: 'Color(red:)' });
    }
  }
  for (const m of text.matchAll(
    /\b(?:UI|NS)?Colou?r\(\s*(?:hex|hexString|rgb)\s*:\s*"?(#?[\da-fA-F]{6,8}|0x[\da-fA-F]{6,8})"?/gu,
  )) {
    rec.colour(m[1].startsWith('#') || m[1].startsWith('0x') ? m[1] : `#${m[1]}`, m.index, {
      ...declOf(m.index),
      prop: 'Color(hex:)',
    });
  }
  for (const m of text.matchAll(/\bColou?r\(\s*"([\w.-]+)"\s*\)|\bUIColor\(\s*named\s*:\s*"([\w.-]+)"/gu)) {
    rec.ref('token', m[1] ?? m[2], m.index);
  }
  for (const m of text.matchAll(
    /(?:\bColor|\.foregroundColor\(|\.foregroundStyle\(|\.background\(|\.tint\(|\.fill\(|\.stroke\()\s*\.?\s*\.(red|blue|green|black|white|gray|yellow|orange|pink|purple|cyan|mint|teal|indigo|brown|primary|secondary|accentColor|label|secondaryLabel|systemBackground|secondarySystemBackground)\b/gu,
  )) {
    rec.ref('token', `sys:${m[1]}`, m.index);
  }
  for (const m of text.matchAll(/\.padding\(\s*(?:\.\w+\s*,\s*)?([\d.]+)\s*\)|\bspacing\s*:\s*([\d.]+)/gu)) {
    rec.length('space', m[1] ?? m[2], 'pt', m.index, { prop: 'padding' });
  }
  for (const m of text.matchAll(/cornerRadius\s*[:(]\s*([\d.]+)/gu)) {
    rec.length('radius', m[1], 'pt', m.index, { prop: 'cornerRadius' });
  }
  for (const m of text.matchAll(
    /\.system\(\s*size\s*:\s*([\d.]+)|\bUIFont\.systemFont\(\s*ofSize\s*:\s*([\d.]+)|\.custom\(\s*"([^"]+)"\s*,\s*size\s*:\s*([\d.]+)/gu,
  )) {
    rec.length('size', m[1] ?? m[2] ?? m[4], 'pt', m.index, { prop: 'font' });
    if (m[3]) {
      rec.font(m[3], m.index);
    }
  }
  for (const m of text.matchAll(
    /\.font\(\s*\.(largeTitle|title[23]?|headline|subheadline|body|callout|footnote|caption2?)\b/gu,
  )) {
    rec.ref('size', `sys:${m[1]}`, m.index);
  }
}

function componentOf(v) {
  const s = String(v);
  return s.startsWith('0x') ? Number.parseInt(s, 16) : Number(s) <= 1 ? Number(s) * 255 : Number(s);
}

export function readColorset(file, text, out) {
  const rec = recorder(file, text, out);
  const name = /([^/]+)\.colorset\/Contents\.json$/u.exec(file)?.[1] ?? 'colour';
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return;
  }
  for (const entry of data.colors ?? []) {
    const comp = entry.color?.components;
    if (!comp) {
      continue;
    }
    const dark = (entry.appearances ?? []).some((a) => a.value === 'dark');
    rec.colour(`rgb(${componentOf(comp.red)},${componentOf(comp.green)},${componentOf(comp.blue)})`, 0, {
      role: 'declare',
      token: dark ? `${name}/dark` : name,
    });
  }
}

const XAML_BRUSH =
  /\b(Foreground|Background|Fill|Stroke|BorderBrush|Color|SelectionBrush|CaretBrush|TextColor|BackgroundColor|BorderColor|PlaceholderColor|ThumbColor|OnColor|BarBackgroundColor|BarTextColor|TintColor|StrokeColor|Tint)\s*=\s*"([^"]+)"/gu;

export function readXaml(file, text, out) {
  const rec = recorder(file, text, out);
  for (const m of text.matchAll(
    /<(?:\w+:)?(Color|SolidColorBrush)\b([^>]*?)x:Key\s*=\s*"([^"]+)"([^>]*?)(?:\/>|>([^<]*)<)/gu,
  )) {
    const attrs = `${m[2]} ${m[4]}`;
    const raw = /\bColor\s*=\s*"([^"]+)"/u.exec(attrs)?.[1] ?? m[5]?.trim();
    if (raw && raw.startsWith('{')) {
      const ref = /\{(?:Static|Dynamic|Theme)Resource\s+([\w.]+)\}/u.exec(raw);
      if (ref) {
        rec.ref('token', ref[1], m.index);
      }
    } else if (raw) {
      rec.colour(raw, m.index, { role: 'declare', token: m[3], argb: true });
    }
  }
  for (const m of text.matchAll(
    /<(?:\w+:)?(Double|Thickness|CornerRadius|x:Double|GridLength)\b[^>]*x:Key\s*=\s*"([^"]+)"[^>]*>\s*([\d.,\s]+)\s*</gu,
  )) {
    const kind = m[1].includes('Corner') ? 'radius' : (kindOfName(m[2]) ?? (m[1] === 'Thickness' ? 'space' : null));
    if (kind) {
      rec.length(kind === 'font' ? 'size' : kind, m[3].split(',')[0], null, m.index, { role: 'declare', token: m[2] });
    }
  }
  for (const m of text.matchAll(XAML_BRUSH)) {
    const value = m[2].trim();
    const element = text.slice(text.lastIndexOf('<', m.index), m.index);
    if (/x:Key=/u.test(element) || /^<(?:\w+:)?(Color|SolidColorBrush)\b/u.test(element)) {
      continue;
    }
    const ref = /\{(?:Static|Dynamic|Theme)Resource\s+([\w.]+)\}|\{x:Static\s+[\w:]*\.?([\w]+)\}|\{Binding\b/u.exec(
      value,
    );
    if (ref) {
      if (ref[1] ?? ref[2]) {
        rec.ref('token', ref[1] ?? ref[2], m.index, m[1]);
      }
    } else if (/^#|^\w+$/u.test(value) && !/^(Transparent|Null|\{x:Null\})$/iu.test(value)) {
      rec.colour(value, m.index, { argb: true, prop: m[1] });
    }
  }
  for (const m of text.matchAll(/\b(Margin|Padding|Spacing|RowSpacing|ColumnSpacing)\s*=\s*"([^"{]+)"/gu)) {
    for (const n of m[2].split(/[\s,]+/u).filter(Boolean)) {
      rec.length('space', n, null, m.index, { prop: m[1] });
    }
  }
  for (const m of text.matchAll(/\b(Margin|Padding)\s*=\s*"\{(?:Static|Dynamic|Theme)Resource\s+([\w.]+)\}"/gu)) {
    rec.ref('space', m[2], m.index, m[1]);
  }
  for (const m of text.matchAll(/\bFontSize\s*=\s*"([\d.]+)"/gu)) {
    rec.length('size', m[1], null, m.index, { prop: 'FontSize' });
  }
  for (const m of text.matchAll(/\bFontSize\s*=\s*"\{(?:Static|Dynamic|Theme)Resource\s+([\w.]+)\}"/gu)) {
    rec.ref('size', m[1], m.index, 'FontSize');
  }
  for (const m of text.matchAll(/\bCornerRadius\s*=\s*"([\d.]+)(?:,[\d.,]+)?"/gu)) {
    rec.length('radius', m[1], null, m.index, { prop: 'CornerRadius' });
  }
  for (const m of text.matchAll(/\bFontFamily\s*=\s*"([^"{]+)"/gu)) {
    rec.font(m[1], m.index);
  }
  for (const m of text.matchAll(/<Setter\s+Property\s*=\s*"(\w+)"\s+Value\s*=\s*"([^"]+)"/gu)) {
    if (/Brush|Color|Foreground|Background|Fill|Stroke/u.test(m[1]) && !m[2].startsWith('{')) {
      rec.colour(m[2], m.index, { role: 'declare', token: `Style.${m[1]}`, argb: true });
    }
  }
}

export function readCsharp(file, text, out) {
  const rec = recorder(file, text, out);
  const declOf = (index) => {
    const head = text.slice(text.lastIndexOf('\n', index - 1) + 1, index);
    const m =
      /\b(?:static\s+)?(?:readonly\s+)?(?:Color|Brush|SolidColorBrush|IBrush|Color32)\s+(\w+)\s*=\s*(?:new\s+\w+\()?\s*$/u.exec(
        head,
      ) ?? /\b(\w+)\s*=\s*(?:new\s+\w+\()?\s*$/u.exec(head);
    return m && /^[A-Z]/u.test(m[1]) && /static|readonly|const/u.test(head) ? { role: 'declare', token: m[1] } : {};
  };
  for (const m of text.matchAll(/\bColor\.FromArgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*(\d+)\s*)?\)/gu)) {
    const nums = m.slice(1).filter(Boolean).map(Number);
    const [r, g, b] = nums.length === 4 ? nums.slice(1) : nums;
    rec.colour(`rgb(${r},${g},${b})`, m.index, { ...declOf(m.index), prop: 'FromArgb' });
  }
  for (const m of text.matchAll(/\bColor\.FromRgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)/gu)) {
    rec.colour(`rgb(${m[1]},${m[2]},${m[3]})`, m.index, { ...declOf(m.index), prop: 'FromRgb' });
  }
  for (const m of text.matchAll(/\bnew\s+Color(?:32)?\(\s*([\d.]+)f?\s*,\s*([\d.]+)f?\s*,\s*([\d.]+)f?/gu)) {
    const nums = [m[1], m[2], m[3]].map(Number);
    const scale = nums.every((n) => n <= 1) ? 255 : 1;
    rec.colour(`rgb(${nums.map((n) => n * scale).join(',')})`, m.index, { ...declOf(m.index), prop: 'new Color' });
  }
  for (const m of text.matchAll(
    /\b(?:ColorTranslator\.FromHtml|Color\.Parse|ColorConverter\.ConvertFromString|Color\.FromHex|Color\.FromArgb)\(\s*"(#[\da-fA-F]{3,8})"\s*\)/gu,
  )) {
    rec.colour(m[1], m.index, { ...declOf(m.index), argb: true, prop: 'parse' });
  }
  for (const m of text.matchAll(
    /\b(?:Color|Colors|Brushes)\.(Red|Blue|Green|Black|White|Gray|Yellow|Orange|Purple|Cyan|Magenta|DarkGray|LightGray|Silver|Navy|Maroon|Teal|Olive|DarkBlue|DarkGreen|DarkRed|LightBlue|LightGreen|WhiteSmoke|Gainsboro|Crimson|Tomato|Coral|Gold|SteelBlue|RoyalBlue|DodgerBlue|SkyBlue|SlateGray|Firebrick|Orchid)\b/gu,
  )) {
    rec.colour(m[1], m.index, { prop: 'named' });
  }
  for (const m of text.matchAll(/\bnew\s+(?:Padding|Thickness)\(\s*([\d.]+)/gu)) {
    rec.length('space', m[1], null, m.index, { prop: 'Padding' });
  }
  for (const m of text.matchAll(/\bnew\s+Font\(\s*"([^"]+)"\s*,\s*([\d.]+)F?/gu)) {
    rec.font(m[1], m.index);
    rec.length('size', m[2], null, m.index, { prop: 'Font' });
  }
}

const TK_COLOUR_ARGS =
  /\b(bg|fg|background|foreground|fill|outline|activebackground|activeforeground|highlightbackground|highlightcolor|insertbackground|selectbackground|selectforeground|troughcolor|disabledforeground|fg_color|bg_color|text_color|hover_color|border_color|button_color|button_hover_color|progress_color|color)\s*=\s*(['"])([^'"]+)\2/gu;

export function readPython(file, text, out, { cliOnly = false } = {}) {
  const rec = recorder(file, text, out);
  const blocks = blocksOf(text);
  for (const m of text.matchAll(/(['"])(#[\da-fA-F]{3}|#[\da-fA-F]{6}|#[\da-fA-F]{8})\1/gu)) {
    const where = declaredAt(blocks, text, m.index, rec.tokenFile, true);
    rec.colour(m[2], m.index + 1, { ...where, prop: keyBefore(text, m.index) });
  }
  if (cliOnly) {
    return;
  }
  for (const m of text.matchAll(TK_COLOUR_ARGS)) {
    if (!m[3].startsWith('#') && namedColour(m[3])) {
      rec.colour(m[3], m.index, { prop: m[1] });
    }
  }
  for (const m of text.matchAll(/\bQColor\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/gu)) {
    rec.colour(`rgb(${m[1]},${m[2]},${m[3]})`, m.index, { prop: 'QColor' });
  }
  for (const m of text.matchAll(
    /^[ \t]*([A-Z][A-Z\d_]+)\s*=\s*\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)/gmu,
  )) {
    rec.colour(`rgb(${m[2]},${m[3]},${m[4]})`, m.index, { role: 'declare', token: m[1] });
  }
  for (const m of text.matchAll(/\bfont\s*=\s*\(\s*(['"])([^'"]+)\1\s*,\s*(-?\d+)/gu)) {
    rec.font(m[2], m.index);
    rec.length('size', Math.abs(Number(m[3])), 'pt', m.index, { prop: 'font' });
  }
  for (const m of text.matchAll(
    /\b(?:CTkFont|tkfont\.Font|font\.Font|Font)\(\s*(?:family\s*=\s*(['"])([^'"]+)\1\s*,\s*)?size\s*=\s*(\d+)/gu,
  )) {
    if (m[2]) {
      rec.font(m[2], m.index);
    }
    rec.length('size', m[3], 'pt', m.index, { prop: 'font' });
  }
  for (const m of text.matchAll(/\b(padx|pady|ipadx|ipady|padding|corner_radius|spacing)\s*=\s*\(?\s*(\d+)/gu)) {
    const where = declaredAt(blocks, text, m.index, rec.tokenFile, false);
    rec.length(m[1] === 'corner_radius' ? 'radius' : 'space', m[2], null, m.index, { ...where, prop: m[1] });
  }
  for (const m of text.matchAll(/\bsetStyleSheet\(\s*(?:f?(['"]{3}|['"]))([\s\S]*?)\1/gu)) {
    readCss(file, m[2], out, { offset: m.index, base: text, inline: true });
  }
}

export function readDart(file, text, out) {
  const rec = recorder(file, text, out);
  for (const m of text.matchAll(
    /\bColor\(\s*(0x[\da-fA-F]{8})\s*\)|\bColor\.fromARGB\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)|\bColor\.fromRGBO\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/gu,
  )) {
    const head = text.slice(text.lastIndexOf('\n', m.index - 1) + 1, m.index);
    const decl = /(?:static\s+)?(?:const|final)\s+(?:Color\s+)?(\w+)\s*=\s*(?:const\s+)?$/u.exec(head);
    const raw = m[1] ?? (m[2] ? `rgb(${m[3]},${m[4]},${m[5]})` : `rgb(${m[6]},${m[7]},${m[8]})`);
    rec.colour(raw, m.index, { argb: true, ...(decl ? { role: 'declare', token: decl[1] } : {}), prop: 'Color' });
  }
  for (const m of text.matchAll(/\bColors\.(\w+?)(?:\[(\d+)\]|Accent|\.shade(\d+))?\b/gu)) {
    rec.ref('token', `material:${m[1]}`, m.index);
  }
  for (const m of text.matchAll(/\bTheme\.of\(\s*context\s*\)\.(?:colorScheme|textTheme)\.(\w+)/gu)) {
    rec.ref('token', m[1], m.index);
  }
  for (const m of text.matchAll(
    /\bEdgeInsets\.(?:all|symmetric|only|fromLTRB)\(([^()]*)\)|\bSizedBox\(\s*(?:height|width)\s*:\s*([\d.]+)|\bspacing\s*:\s*([\d.]+)/gu,
  )) {
    const nums = m[1] ? [...m[1].matchAll(/([\d.]+)/gu)].map((x) => x[1]) : [m[2] ?? m[3]];
    for (const n of nums) {
      rec.length('space', n, null, m.index, { prop: 'EdgeInsets' });
    }
  }
  for (const m of text.matchAll(/\bBorderRadius\.circular\(\s*([\d.]+)|Radius\.circular\(\s*([\d.]+)/gu)) {
    rec.length('radius', m[1] ?? m[2], null, m.index, { prop: 'BorderRadius' });
  }
  for (const m of text.matchAll(/\bfontSize\s*:\s*([\d.]+)/gu)) {
    rec.length('size', m[1], null, m.index, { prop: 'fontSize' });
  }
  for (const m of text.matchAll(/\bfontFamily\s*:\s*'([^']+)'/gu)) {
    rec.font(m[1], m.index);
  }
}

export function readGoRust(file, text, out) {
  const rec = recorder(file, text, out);
  for (const m of text.matchAll(/\blipgloss\.(?:Color|AdaptiveColor\{[^}]*?Light)\s*[:(]\s*"(#[\da-fA-F]{3,6})"/gu)) {
    const head = text.slice(text.lastIndexOf('\n', m.index - 1) + 1, m.index);
    const decl = /(\w+)\s*(?:=|:=)\s*$/u.exec(head);
    rec.colour(
      m[1],
      m.index,
      decl && /^\s*(var|const)?\s*\w+\s*=\s*$/u.test(head) ? { role: 'declare', token: decl[1] } : { prop: 'lipgloss' },
    );
  }
  for (const m of text.matchAll(
    /\bColor::Rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)|\.truecolor\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)/gu,
  )) {
    const [r, g, b] = m[1] ? [m[1], m[2], m[3]] : [m[4], m[5], m[6]];
    const head = text.slice(text.lastIndexOf('\n', m.index - 1) + 1, m.index);
    const decl = /(?:const|static)\s+([A-Z][A-Z\d_]+)\s*:\s*\w+\s*=\s*$/u.exec(head);
    rec.colour(`rgb(${r},${g},${b})`, m.index, decl ? { role: 'declare', token: decl[1] } : { prop: 'rgb' });
  }
}

const CLI_STYLE = [
  [
    /\b(?:chalk|kleur|pc|picocolors|colors|c|clc|ansis|kolorist)\.(?:\w+\.)*(red|green|yellow|blue|magenta|cyan|white|gray|grey|black|dim|bold|italic|underline|inverse|bgRed|bgGreen|bgYellow|bgBlue|bgMagenta|bgCyan|redBright|greenBright|yellowBright|blueBright|cyanBright|magentaBright|hex|rgb)\b/gu,
    1,
  ],
  [/\bstyleText\(\s*\[?\s*['"](\w+)['"]/gu, 1],
  [/\bstyleText\(\s*\[\s*((?:['"]\w+['"]\s*,?\s*)+)\]/gu, 1],
  [/\bclick\.(?:style|secho)\([^)]*?\bfg\s*=\s*['"](\w+)['"]/gu, 1],
  [/\b(?:Fore|Back|Style)\.(RED|GREEN|YELLOW|BLUE|MAGENTA|CYAN|WHITE|BLACK|RESET_ALL|BRIGHT|DIM|LIGHT\w+)\b/gu, 1],
  [/\bcolored\([^,)]+,\s*['"](\w+)['"]/gu, 1],
  [/\[(bold|dim|italic|underline|red|green|yellow|blue|magenta|cyan|white)(?:\s+\w+)*\][^[\n]*\[\/(?:\w+)?\]/gu, 1],
  [/\bstyle\s*=\s*['"](?:bold\s+)?(red|green|yellow|blue|magenta|cyan|white|dim|bold)\b/gu, 1],
  [/\bcolor\.(?:New|Set)\(\s*color\.(Fg\w+|Bg\w+|Bold)/gu, 1],
  [/\bcolor\.(Red|Green|Yellow|Blue|Magenta|Cyan|White|HiRed|HiGreen|HiYellow|HiBlue)(?:String)?\(/gu, 1],
  [/\blipgloss\.NewStyle\(\)/gu, 1],
  [/\.(red|green|yellow|blue|magenta|cyan|white|dimmed|bold|italic|bright_\w+)\(\)/gu, 1],
  [/\bConsole\.ForegroundColor\s*=\s*ConsoleColor\.(\w+)/gu, 1],
  [/\bAnsiConsole\.Markup(?:Line)?\(\s*\$?"\[(\w+)/gu, 1],
  [/\bWrite-Host\b[^\n]*-ForegroundColor\s+(\w+)/gu, 1],
  [/\btput\s+setaf\s+(\d)/gu, 1],
];
const ANSI_NAMES = { 0: 'black', 1: 'red', 2: 'green', 3: 'yellow', 4: 'blue', 5: 'magenta', 6: 'cyan', 7: 'white' };
const RICH_THEME = /\bTheme\(\s*\{([^}]*)\}/gu;
const HUE_WORD = /["'](?:bold\s+|dim\s+|italic\s+)*(red|green|yellow|blue|magenta|cyan|white|black|gr[ae]y)\b/gu;
const RAW_ANSI = /\\(?:x1b|u001b|u001B|033|e|u\{1b\})\[([\d;]*)m/gu;
const GLYPHS = /[✓✔✗✘✖×⚠❌✅❗❓•·→⇒▶►▸➜❯›…ℹ⓵●○◉◯■□▪▫★☆♦◆◇⬤]/gu;
const ENV_AWARE =
  /\bNO_COLOR\b|\bFORCE_COLOR\b|\bisTTY\b|\bisatty\(|\bsupportsColor\b|\bsupports-color\b|--no-colou?r|\bCLICOLOR\b|\bcolorama\.(init|just_fix_windows_console)\b|\bhasColors\(|\bstdout\.isTerminal|\bIsTerminal\(|\bterm\.IsTerminal|\bstd::io::IsTerminal|\bis_terminal\(|\bConsole\.IsOutputRedirected/u;

const COMMENT = /^[ \t]*(?:\/\/.*$|\/\*[\s\S]*?\*\/)/gmu;

export function readCli(file, source) {
  const text = source.replace(COMMENT, '');
  const words = new Map();
  let calls = 0;
  for (const [re] of CLI_STYLE) {
    for (const m of text.matchAll(re)) {
      calls += 1;
      for (const word of (m[1] ?? 'style').split(/[\s,'"]+/u).filter(Boolean)) {
        const key = ANSI_NAMES[word] ?? word.toLowerCase().replace(/^fg|^hi/u, '');
        words.set(key, (words.get(key) ?? 0) + 1);
      }
    }
  }
  for (const m of text.matchAll(RICH_THEME)) {
    for (const word of m[1].matchAll(HUE_WORD)) {
      calls += 1;
      words.set(word[1], (words.get(word[1]) ?? 0) + 1);
    }
  }
  let raw = 0;
  const codes = new Map();
  for (const m of text.matchAll(RAW_ANSI)) {
    raw += 1;
    codes.set(m[1] || '0', (codes.get(m[1] || '0') ?? 0) + 1);
  }
  const glyphs = new Map();
  for (const m of text.matchAll(GLYPHS)) {
    glyphs.set(m[0], (glyphs.get(m[0]) ?? 0) + 1);
  }
  return { file, calls, raw, words, codes, glyphs, envAware: ENV_AWARE.test(text) };
}

const TOKEN_JSON = /(^|\/)([\w.-]*tokens?|themes?|palette|colou?rs)\.json$/iu;

export const isTokenJson = (file) =>
  TOKEN_JSON.test(file) && !/(^|\/)(package|tsconfig|composer|manifest)\.json$/u.test(file);

export function readTokenJson(file, text, out) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return;
  }
  const rec = recorder(file, text, out);
  const walk = (node, trail, depth) => {
    if (depth > 8 || node === null) {
      return;
    }
    if (typeof node === 'object' && !Array.isArray(node)) {
      const value = node.$value ?? node.value;
      if (value !== undefined && typeof value !== 'object') {
        leaf(trail, String(value), node.$type ?? node.type);
        return;
      }
      for (const [key, child] of Object.entries(node)) {
        if (!key.startsWith('$')) {
          walk(child, [...trail, key], depth + 1);
        }
      }
      return;
    }
    if (typeof node === 'string' || typeof node === 'number') {
      leaf(trail, String(node), null);
    }
  };
  const leaf = (trail, value, type) => {
    const name = trail.join('.');
    const at = Math.max(0, text.indexOf(`"${trail.at(-1)}"`));
    if (/^\{[\w.-]+\}$/u.test(value)) {
      rec.ref('token', value.slice(1, -1), at, name);
      return;
    }
    if (type === 'color' || /^(#[\da-f]{3,8}|rgba?\(|hsla?\(|oklch\()/iu.test(value)) {
      rec.colour(value, at, { role: 'declare', token: name });
      return;
    }
    const kind =
      type === 'dimension' ? (kindOfName(name) ?? 'space') : type === 'fontFamily' ? 'font' : kindOfName(name);
    const length = /^(-?[\d.]+)(px|rem|em|dp|sp|pt)?$/u.exec(value);
    if (kind === 'font') {
      rec.font(value, at, { role: 'declare', token: name });
    } else if (kind && length) {
      rec.length(kind, length[1], length[2], at, { role: 'declare', token: name });
    }
  };
  walk(data, [], 0);
}
