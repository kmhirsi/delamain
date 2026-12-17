import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { lineIndex } from './files.mjs';

const MARK =
  /(^|\/)(logo|logomark|logotype|brand|mark|icon|favicon|app[-_]?icon|apple-touch-icon|android-chrome-\d+x\d+)([-_.@][\w.@-]*)?\.(svg|png|webp|ico)$/iu;
const MARK_MAX = { svg: 64 * 1024, png: 96 * 1024, webp: 96 * 1024, ico: 32 * 1024 };
const MIME = { svg: 'image/svg+xml', png: 'image/png', webp: 'image/webp', ico: 'image/x-icon' };
const PLACES = [/^(public|static|assets?|res|resources|images?|img|media)\//iu, /^src\//u, /^[^/]+$/u];

function markRank(file) {
  const ext = path.extname(file).slice(1).toLowerCase();
  const base = path.basename(file).toLowerCase();
  const place = PLACES.findIndex((re) => re.test(file));
  return (
    (ext === 'svg' ? 0 : ext === 'png' || ext === 'webp' ? 10 : 20) +
    (/^(logo|logomark|brand|mark)/u.test(base) ? 0 : /^(app[-_]?icon|icon)/u.test(base) ? 3 : 6) +
    (place === -1 ? 9 : place * 2) +
    file.split('/').length
  );
}

function dataUri(root, file) {
  const ext = path.extname(file).slice(1).toLowerCase();
  const full = path.join(root, file);
  try {
    if (statSync(full).size > MARK_MAX[ext]) {
      return null;
    }
    return `data:${MIME[ext]};base64,${readFileSync(full).toString('base64')}`;
  } catch {
    return null;
  }
}

function nameOf(root, all, read) {
  const json = (file) => {
    try {
      return JSON.parse(read(file) ?? 'null');
    } catch {
      return null;
    }
  };
  const pkg = all.includes('package.json') ? json('package.json') : null;
  const manifest = all.find((f) => /(^|\/)(manifest\.webmanifest|site\.webmanifest|manifest\.json)$/u.test(f));
  const app = manifest ? json(manifest) : null;
  const html = all.find((f) => /^(public\/|src\/)?index\.html$/u.test(f));
  const title = html ? /<title>([^<]{1,80})<\/title>/iu.exec(read(html) ?? '')?.[1]?.trim() : null;
  const toml = all.find((f) => /^(pyproject|Cargo)\.toml$/u.test(f));
  const tomlName = toml ? /^name\s*=\s*"([^"]+)"/mu.exec(read(toml) ?? '')?.[1] : null;
  const readme = all.find((f) => /^readme\.md$/iu.test(f));
  const prose = readme ? (read(readme) ?? '').replaceAll(/^(```|~~~)[\s\S]*?^\1/gmu, '') : '';
  const heading =
    /^#\s+(.{1,80})$/mu
      .exec(prose)?.[1]
      ?.replaceAll(/[*_`]|<[^>]+>/gu, '')
      .trim() || null;
  const candidates = [
    ['app manifest', app?.name ?? app?.short_name],
    ['page title', title],
    ['package.json', pkg?.displayName ?? pkg?.productName],
    ['README heading', heading],
    ['package.json', pkg?.name],
    [toml, tomlName],
    ['folder name', path.basename(root)],
  ].find(([, v]) => typeof v === 'string' && v.trim() !== '');
  const [source, name] = candidates;
  return { name: name.trim(), source, themeColour: app?.theme_color ?? null };
}

function linkedIcons(all, read, notProduct) {
  const linked = [];
  for (const html of all.filter((f) => /\.html?$/u.test(f) && !notProduct.test(f))) {
    for (const m of (read(html) ?? '').matchAll(
      /<link\b[^>]*\brel=["'](?:shortcut )?(?:icon|apple-touch-icon|mask-icon)["'][^>]*>/giu,
    )) {
      const href = /\bhref=["']([^"'?#]+)/iu.exec(m[0])?.[1];
      if (!href || href.startsWith('data:') || /^https?:/u.test(href)) {
        continue;
      }
      const local = path.posix.normalize(path.posix.join(path.posix.dirname(html), href));
      const tail = href.replace(/^\.?\//u, '');
      const file = all.includes(local) ? local : all.find((f) => f.endsWith(`/${tail}`) || f === tail);
      if (file) {
        linked.push(file);
      }
    }
  }
  return linked;
}

export function identityOf(root, all, read, { notProduct }) {
  const linked = linkedIcons(all, read, notProduct);
  const found = all
    .filter((f) => MARK.test(f) && !notProduct.test(f) && !/(^|\/)(node_modules|dist|build|out)\//u.test(f))
    .toSorted((a, b) => markRank(a) - markRank(b));
  const marks = [...new Set([...linked.filter((f) => /\.(svg|png|webp|ico)$/iu.test(f)), ...found])];
  const shown = [];
  for (const file of marks) {
    if (shown.length === 4) {
      break;
    }
    const uri = dataUri(root, file);
    if (uri) {
      shown.push({ file, uri });
    }
  }
  return { ...nameOf(root, all, read), marks: shown, markFiles: marks.length, linked: linked.length > 0 };
}

const DURATION = /(-?\d*\.?\d+)(ms|s)\b/gu;
const EASING = /\b(ease(?:-in-out|-in|-out)?|linear|step-(?:start|end)|cubic-bezier\([^)]*\)|steps\([^)]*\))/gu;
const TW_DURATION = /(?<![\w-])(?:[\w-]+:)*duration-(\d+|\[[\d.]+m?s\])(?![\w-])/gu;
const TW_EASE = /(?<![\w-])(?:[\w-]+:)*ease-(linear|in|out|in-out|\[[^\]]+\])(?![\w-])/gu;
const TW_ANIMATE = /(?<![\w-])(?:[\w-]+:)*animate-([a-z][\w-]*)(?![\w-])/gu;
const LIBRARIES = [
  ['framer-motion', 'Framer Motion'],
  ['motion', 'Motion'],
  ['gsap', 'GSAP'],
  ['animejs', 'anime.js'],
  ['lottie-web', 'Lottie'],
  ['@lottiefiles/', 'Lottie'],
  ['react-spring', 'react-spring'],
  ['@react-spring/', 'react-spring'],
  ['@vueuse/motion', 'VueUse Motion'],
  ['three', 'three.js'],
];
const SOUND = /\.(mp3|wav|ogg|m4a|aac|flac)$/iu;

const msOf = (n, unit) => Math.round(unit === 's' ? Number(n) * 1000 : Number(n));

function tally(map, key, site) {
  const entry = map.get(key) ?? { value: key, count: 0, sites: [] };
  entry.count += 1;
  if (entry.sites.length < 4) {
    entry.sites.push(site);
  }
  map.set(key, entry);
}

const top = (map, n) => [...map.values()].toSorted((a, b) => b.count - a.count).slice(0, n);

export function motionOf(files, read, all) {
  const durations = new Map();
  const easings = new Map();
  const keyframes = [];
  const reduced = [];
  const tokens = [];
  const named = new Map();
  let scripted = 0;
  for (const file of files) {
    const style = /\.(css|scss|sass|less|styl|pcss|vue|svelte|astro|html?)$/u.test(file);
    const script = /\.(m?[jt]s|cjs|[jt]sx|vue|svelte|astro)$/u.test(file);
    if (!style && !script) {
      continue;
    }
    const text = read(file);
    if (!text) {
      continue;
    }
    const lineOf = lineIndex(text);
    const site = (index) => `${file}:${lineOf(index)}`;
    if (style) {
      for (const m of text.matchAll(
        /(?:^|[;{\s])(transition|animation)(?:-duration|-timing-function)?\s*:\s*([^;{}]+)/gmu,
      )) {
        for (const d of m[2].matchAll(DURATION)) {
          tally(durations, msOf(d[1], d[2]), site(m.index));
        }
        for (const e of m[2].matchAll(EASING)) {
          tally(easings, e[1], site(m.index));
        }
      }
      for (const m of text.matchAll(/(--[\w-]+)\s*:\s*(\d*\.?\d+)(ms|s)\s*(?=[;}])/gu)) {
        tokens.push({ name: m[1], ms: msOf(m[2], m[3]), site: site(m.index) });
        tally(durations, msOf(m[2], m[3]), site(m.index));
      }
      for (const m of text.matchAll(
        /(--[\w-]+)\s*:\s*(cubic-bezier\([^)]*\)|ease(?:-in-out|-in|-out)?|linear)\s*(?=[;}])/gu,
      )) {
        tokens.push({ name: m[1], easing: m[2], site: site(m.index) });
      }
      for (const m of text.matchAll(/@(?:-webkit-)?keyframes\s+([\w-]+)/gu)) {
        keyframes.push({ name: m[1], site: site(m.index) });
      }
      for (const m of text.matchAll(/prefers-reduced-motion/gu)) {
        reduced.push(site(m.index));
      }
    }
    if (script) {
      for (const m of text.matchAll(TW_DURATION)) {
        const raw = m[1].startsWith('[') ? m[1].slice(1, -1) : `${m[1]}ms`;
        const d = /([\d.]+)(ms|s)/u.exec(raw);
        if (d) {
          tally(durations, msOf(d[1], d[2]), site(m.index));
        }
      }
      for (const m of text.matchAll(TW_EASE)) {
        tally(easings, `ease-${m[1]}`, site(m.index));
      }
      for (const m of text.matchAll(TW_ANIMATE)) {
        tally(named, m[1], site(m.index));
      }
      for (const m of text.matchAll(/\b(?:duration|delay)\s*:\s*(\d*\.?\d+)\b/gu)) {
        const n = Number(m[1]);
        tally(durations, n < 10 ? Math.round(n * 1000) : n, site(m.index));
      }
      scripted += [...text.matchAll(/\.animate\(|requestAnimationFrame\(|useSpring\(|gsap\.(?:to|from)\(/gu)].length;
      for (const m of text.matchAll(/matchMedia\(\s*['"`]\(prefers-reduced-motion/gu)) {
        reduced.push(site(m.index));
      }
    }
  }
  let libraries = [];
  if (all.includes('package.json')) {
    try {
      const pkg = JSON.parse(read('package.json') ?? '{}');
      const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
      libraries = [
        ...new Set(LIBRARIES.filter(([dep]) => deps.some((d) => d === dep || d.startsWith(dep))).map(([, n]) => n)),
      ];
    } catch {
      libraries = [];
    }
  }
  const sounds = all.filter((f) => SOUND.test(f));
  const seenFrames = new Set();
  return {
    tokens: tokens.slice(0, 24),
    durations: top(durations, 12),
    easings: top(easings, 8),
    keyframes: keyframes.filter((k) => !seenFrames.has(k.name) && seenFrames.add(k.name)).slice(0, 24),
    animations: top(named, 12),
    reduced: reduced.slice(0, 8),
    reducedCount: reduced.length,
    scripted,
    libraries,
    sounds: { count: sounds.length, sample: sounds.slice(0, 4) },
  };
}

const LABEL =
  /<(button|h[1-3]|label|th|summary|legend)\b[^>]*>\s*([A-Za-z][^<>{}]{1,60}?)\s*<\/\1>|\b(aria-label|placeholder|title)=["']([A-Za-z][^"'{}]{1,60})["']/gu;
const SKIP_WORD = /^(true|false|null|undefined|div|span|button|submit|text|on|off|[a-z]{1,2})$/iu;

export function casingOf(text) {
  const words = text.split(/\s+/u).filter((w) => /^[A-Za-z]/u.test(w));
  if (words.length === 0) {
    return 'other';
  }
  if (words.every((w) => w === w.toUpperCase()) && /[A-Z]{2}/u.test(text)) {
    return 'upper';
  }
  if (words.every((w) => w === w.toLowerCase())) {
    return 'lower';
  }
  if (words.length === 1) {
    return 'sentence';
  }
  const rest = words.slice(1).filter((w) => w.length > 3);
  if (rest.length > 0 && rest.every((w) => /^[A-Z]/u.test(w))) {
    return 'title';
  }
  return 'sentence';
}

export function wordsOf(files, read) {
  const labels = new Map();
  for (const file of files) {
    if (!/\.(html?|vue|svelte|astro|m?[jt]sx?|cjs)$/u.test(file)) {
      continue;
    }
    const text = read(file);
    if (!text) {
      continue;
    }
    const lineOf = lineIndex(text);
    for (const m of text.matchAll(LABEL)) {
      const words = (m[2] ?? m[4]).replaceAll(/\s+/gu, ' ').trim();
      if (SKIP_WORD.test(words) || /[=;()]/u.test(words)) {
        continue;
      }
      const where = m[1] ?? m[3];
      const entry = labels.get(words) ?? { text: words, where, count: 0, site: `${file}:${lineOf(m.index)}` };
      entry.count += 1;
      labels.set(words, entry);
    }
  }
  const list = [...labels.values()].toSorted((a, b) => b.count - a.count);
  const casing = { sentence: 0, title: 0, upper: 0, lower: 0, other: 0 };
  for (const label of list) {
    label.casing = casingOf(label.text);
    casing[label.casing] += 1;
  }
  return { total: list.length, casing, labels: list.slice(0, 40) };
}
