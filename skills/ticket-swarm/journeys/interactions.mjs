import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const WEBUI = path.join(import.meta.dirname, '..', 'webui');
const V2 = path.join(WEBUI, 'v2');

export const LIMITS = [
  'Only what the demo scenes show can be seen: a control, a key or an endpoint that no scene brings up is "not reached", not proven dead.',
  'Effects are observed, not proven: what changed between a hand of the story and the next one (requests, the hash, the dialogs and menus, the DOM). A refresh pushed by the server in that time counts too.',
  'A press only shows a click: the story then moves the demo repo to the next scene. A press counts as a use, with no effect of its own.',
  'Two controls are the same when their element, nearest named container and identifying attribute (id, data-act, href, role or label) match, with numbers taken out.',
  'Several ways count going somewhere, writing and opening a dialog or panel; closing and reading are left out, since Esc, Cancel and a refresh are meant to share them.',
  'Code is counted by function in Chrome: a function that ran once counts as run, whichever of its branches ran.',
];

function token(text) {
  if (/^\d+$/u.test(text)) {
    return ':n';
  }
  if (/^[\w-]+\.[a-z\d]{1,5}$/u.test(text)) {
    return text.replaceAll(/\d+(?=.*\.)/gu, '#');
  }
  if (/\d/u.test(text)) {
    return ':id';
  }
  return text.length > 24 ? ':s' : text;
}

export function pathPattern(url) {
  const pathname = url.split(/[?#]/u, 1)[0];
  return pathname
    .split('/')
    .map((segment) => (segment === '' ? '' : token(decodeURIComponent(segment))))
    .join('/');
}

export function hashPattern(hash) {
  const [route, search = ''] = (hash ?? '').replace(/^#\/?/u, '').split('?', 2);
  const [view, ...rest] = route.split('/');
  const parts = [view, ...rest.filter(Boolean).map(token)].join('/');
  const query = [...new URLSearchParams(search)]
    .map(([name, value]) => `${name}=${/^\d+$/u.test(value) || value.length > 24 ? token(value) : value}`)
    .toSorted()
    .join('&');
  return `#${parts}${query ? `?${query}` : ''}`;
}

export const viewOf = (hash) => /^#\/?([a-z]+)/u.exec(hash ?? '')?.[1] ?? 'map';

export function normLabel(text) {
  const label = String(text ?? '')
    .replaceAll(/\s+/gu, ' ')
    .trim()
    .replaceAll(/\d+/gu, '#');
  return label.length > 48 ? `${label.slice(0, 47)}…` : label;
}

const IDENTITY = [
  'act',
  'id',
  'filter',
  'tab',
  'answer',
  'lens',
  'field',
  'provider',
  'backup',
  'check',
  'doc',
  'stage',
  'agent',
  'unit',
  'tool',
  'tile',
  'to',
  'kind',
  'section',
  'side',
  'target',
  'accept',
  'optimizer',
  'orch',
  'node',
  'n',
  'item',
  'ticket',
  'parent',
  'question',
  'scenario',
  'key',
  'step',
  'round',
  'rung',
  'line',
];
const INSTANCE = new Set([
  'n',
  'item',
  'ticket',
  'parent',
  'question',
  'scenario',
  'key',
  'node',
  'step',
  'round',
  'rung',
  'line',
]);
const LOOK =
  /^(?:is-|has-)|^(?:active|on|off|open|closed|selected|current|focus|hover|busy|done|live|ghost|primary|secondary|tool|small|big|mono|wide|phone|desk|icon|quiet|danger|warn|ok|dialog)$/u;

const classOf = (classes = []) => classes.find((c) => !LOOK.test(c) && !/\d/u.test(c)) ?? null;

function identityAttr(data = {}) {
  const name = IDENTITY.find((key) => Object.hasOwn(data, key));
  if (!name) {
    return '';
  }
  const attr = `data-${name.replaceAll(/[A-Z]/gu, (c) => `-${c.toLowerCase()}`)}`;
  const value = String(data[name]);
  if (INSTANCE.has(name) || value.length > 40) {
    return `[${attr}]`;
  }
  return `[${attr}=${value.replaceAll(/\d+/gu, '#')}]`;
}

function hrefPattern(href) {
  if (href.startsWith('#')) {
    return hashPattern(href);
  }
  try {
    const url = new URL(href, 'http://page.local');
    return url.host === 'page.local' ? pathPattern(url.pathname) : `${url.host}${pathPattern(url.pathname)}`;
  } catch {
    return ':s';
  }
}

function tagOf({ tag, cls }) {
  const c = classOf(cls);
  if (!c) {
    return tag;
  }
  return ['div', 'span', 'li'].includes(tag) ? `.${c}` : `${tag}.${c}`;
}

const ownId = (id) => (id && !/\d/u.test(id) ? id : null);

const NAMED =
  /^(?:button|a|input|select|textarea|summary|link|tab|menuitem|option|switch|checkbox|radio|combobox|slider)$/u;

export const isInstance = (key) => /\[data-[\w-]+\]/u.test(key);

export const selfOf = (key) => key.split(' › ').at(-1);

function scopeOf(scope) {
  if (!scope) {
    return '';
  }
  const id = ownId(scope.id);
  return id ? `${scope.tag}#${id}` : `${tagOf(scope)}${identityAttr(scope.data)}`;
}

export function controlKey(raw) {
  const id = ownId(raw.id);
  if (id) {
    return `${raw.tag}#${id}`;
  }
  let self = tagOf(raw);
  const attr = identityAttr(raw.data);
  if (attr) {
    self += attr;
  } else if (raw.href) {
    self += `[href=${hrefPattern(raw.href)}]`;
  } else {
    if (raw.role) {
      self += `[role=${raw.role}]`;
    }
    if (raw.tag === 'input' && raw.type) {
      self += `[type=${raw.type}]`;
    }
    const label = NAMED.test(raw.tag) || NAMED.test(raw.role ?? '') ? normLabel(raw.name) : '';
    if (label) {
      self += ` "${label}"`;
    }
  }
  const scope = scopeOf(raw.scope);
  return scope ? `${scope} › ${self}` : self;
}

export function areaOf(raw, hash) {
  if (raw.area === 'view') {
    return viewOf(hash);
  }
  if (raw.area && typeof raw.area === 'object') {
    return surfaceKey(raw.area);
  }
  return raw.area ?? 'shell';
}

function titleOf(heading) {
  const words = String(heading ?? '')
    .split(/[#\d]/u)[0]
    .trim()
    .slice(0, 32);
  return words || null;
}

export function surfaceKey({ tag, id, cls, summary, shows, title: heading }) {
  const own = ownId(id);
  const classes = (cls ?? []).filter((c) => !LOOK.test(c) && !/\d/u.test(c));
  let base = own ? `${tag}#${own}` : [tag, ...classes].join('.');
  if (shows) {
    base += ` › ${tagOf(shows)}`;
  }
  const title = summary ?? titleOf(heading);
  return title ? `${base} "${normLabel(title)}"` : base;
}

export const commandKind = (id) => (id.startsWith('view:') ? id : id.split(':')[0]);

const COMMAND_BOX = 'dialog.command-box';

export function wayOf(act) {
  const { control } = act;
  if (act.kind === 'key') {
    const where = act.field ? ` in ${act.field}` : act.on ? ` on ${act.on}` : '';
    return { kind: 'key', id: `key ${act.keys}${where}`, label: act.label, area: act.area ?? 'shell' };
  }
  if (act.kind === 'command') {
    return { kind: 'command', id: `command ${act.command}`, label: act.label, area: COMMAND_BOX };
  }
  if (!control) {
    return null;
  }
  return { kind: act.kind, id: control.key, label: control.label, area: control.area };
}

const ASSET = /^\/(?:$|v2(?:\/|$)|orbs\.js$|runner\/|favicon)/u;

export function apiRequest({ method, url }) {
  const { pathname } = new URL(url);
  return ASSET.test(pathname) ? null : { method, path: pathPattern(pathname) };
}

export function effectOf(before, after, requests) {
  const from = hashPattern(before.hash);
  const to = hashPattern(after.hash);
  const own = requests.filter((r) => !(r.method === 'GET' && r.path === '/events'));
  return {
    route: before.hash === after.hash ? null : { from, to },
    requests: [...new Set(own.map((r) => `${r.method} ${r.path}`))],
    opened: after.surfaces.filter((s) => !before.surfaces.includes(s)),
    closed: before.surfaces.filter((s) => !after.surfaces.includes(s)),
    focus: before.focus !== after.focus,
    dom: after.mutations > before.mutations,
  };
}

export function atomsOf(effect) {
  if (!effect) {
    return [];
  }
  const atoms = [];
  if (effect.route) {
    const { from, to } = effect.route;
    atoms.push(
      viewOf(from) === viewOf(to) && from.split('?')[0] === to.split('?')[0] ? `${from} → ${to}` : `go to ${to}`,
    );
  }
  const writes = effect.requests.filter((r) => !r.startsWith('GET '));
  atoms.push(...writes, ...effect.opened.map((s) => `open ${s}`));
  if (atoms.length > 0) {
    return atoms;
  }
  const closes = effect.closed.map((s) => `close ${s}`);
  return closes.length > 0 ? closes : effect.requests;
}

export function effectText(effect, act = {}) {
  if (act.simulated) {
    return 'shown only (the story moves to a scene)';
  }
  const atoms = atomsOf(effect);
  if (atoms.length > 0) {
    return atoms.join(' + ');
  }
  if (effect?.focus && act.kind === 'key') {
    return 'the focus moves';
  }
  return effect?.dom ? 'the page changes in place' : 'nothing seen';
}

export function noVisibleEffect(act) {
  const { effect } = act;
  if (!effect || act.simulated || act.kind === 'type') {
    return false;
  }
  const field = /^(?:input|textarea|select)\b/u.test(selfOf(act.control?.key ?? ''));
  const focus = (act.kind === 'key' || field) && effect.focus;
  return !(
    effect.route ||
    effect.requests.length ||
    effect.opened.length ||
    effect.closed.length ||
    effect.dom ||
    focus
  );
}

const atOf = (act) => `${act.journey}/${act.step}`;

function addWay(ways, act) {
  const way = wayOf(act);
  if (!way) {
    return;
  }
  const known = ways.get(way.id) ?? Object.assign(way, { view: act.view, at: [] });
  if (!known.at.includes(atOf(act))) {
    known.at.push(atOf(act));
  }
  ways.set(way.id, known);
}

export function severalWays(acts) {
  const byAtom = new Map();
  for (const act of acts) {
    if (act.simulated) {
      continue;
    }
    for (const atom of atomsOf(act.effect).filter((a) => !/^(?:close |GET )/u.test(a))) {
      const ways = byAtom.get(atom) ?? new Map();
      addWay(ways, act);
      byAtom.set(atom, ways);
    }
  }
  const groups = new Map();
  for (const [atom, ways] of byAtom) {
    if (ways.size < 2) {
      continue;
    }
    const id = [...ways.keys()].toSorted().join('\n');
    const group = groups.get(id) ?? { effects: [], ways: [...ways.values()] };
    group.effects.push(atom);
    groups.set(id, group);
  }
  return [...groups.values()]
    .map((group) => {
      const named = group.ways.filter((w) => w.kind !== 'key' && !isInstance(w.id) && !/#\d/u.test(w.label ?? ''));
      const words = new Set(named.map((w) => normLabel(w.label).toLowerCase()));
      return Object.assign(group, { words: words.size > 1 });
    })
    .toSorted((a, b) => b.ways.length - a.ways.length || a.effects[0].localeCompare(b.effects[0]));
}

export function sameWords(acts, controls) {
  const used = new Map();
  for (const act of acts) {
    if (act.simulated || !['pointer', 'command'].includes(act.kind)) {
      continue;
    }
    const way = wayOf(act);
    const label = normLabel(way?.label).toLowerCase();
    if (!label || isInstance(way.id)) {
      continue;
    }
    const group = used.get(label) ?? new Map();
    const effect = effectText(act.effect, act);
    const id = `${way.id}\n${effect}`;
    if (!group.has(id)) {
      group.set(id, { key: way.id, label: way.label, area: way.area, view: act.view, effect, at: atOf(act) });
    }
    used.set(label, group);
  }
  const clashes = [];
  for (const [label, group] of used) {
    const items = [...group.values()];
    const keys = new Set(items.map((i) => i.key));
    const effects = new Set(items.map((i) => i.effect));
    if (keys.size > 1 && effects.size > 1) {
      clashes.push({ label, used: true, items });
    }
  }
  const links = new Map();
  for (const c of controls) {
    const label = String(c.label ?? '')
      .replaceAll(/\s+/gu, ' ')
      .trim()
      .toLowerCase();
    const href = /\[href=([^\]]+)\]$/u.exec(c.key)?.[1];
    if (!label || !href || !/\p{L}/u.test(label)) {
      continue;
    }
    const group = links.get(label) ?? new Map();
    if (!group.has(href)) {
      group.set(href, { key: c.key, label: c.label, area: c.area, effect: `go to ${href}`, at: c.at });
    }
    links.set(label, group);
  }
  for (const [label, group] of links) {
    const items = [...group.values()];
    const places = new Set(items.map((i) => i.key.replace(/\[href=[^\]]+\]$/u, '')));
    if (places.size > 1 && !clashes.some((c) => c.label === label)) {
      clashes.push({ label, used: false, items });
    }
  }
  return clashes.toSorted((a, b) => Number(b.used) - Number(a.used) || b.items.length - a.items.length);
}

export function unusedControls(controls, acts) {
  const used = new Set(acts.map((a) => a.control?.key).filter(Boolean));
  const byKey = new Map();
  for (const c of controls) {
    if (used.has(c.key)) {
      continue;
    }
    const known = byKey.get(`${c.area}\n${c.key}`) ?? { key: c.key, label: c.label, area: c.area, at: c.at, seen: 0 };
    known.seen += c.seen ?? 1;
    byKey.set(`${c.area}\n${c.key}`, known);
  }
  const areas = new Map();
  for (const c of byKey.values()) {
    areas.set(c.area, [...(areas.get(c.area) ?? []), c]);
  }
  return [...areas]
    .map(([area, list]) => ({ area, controls: list.toSorted((a, b) => a.key.localeCompare(b.key)) }))
    .toSorted((a, b) => b.controls.length - a.controls.length);
}

export function mergeCoverage(list, files = []) {
  const merged = new Map();
  for (const code of list) {
    for (const [file, fns] of Object.entries(code ?? {})) {
      const known = merged.get(file) ?? new Map();
      for (const [offset, name, line, ran] of fns) {
        const fn = known.get(offset) ?? { name, line, ran: false };
        fn.ran ||= Boolean(ran);
        known.set(offset, fn);
      }
      merged.set(file, known);
    }
  }
  const rows = [...merged]
    .map(([file, fns]) => {
      const never = [...fns.values()].filter((fn) => !fn.ran).toSorted((a, b) => a.line - b.line);
      return {
        file,
        total: fns.size,
        never: never.length,
        names: [...new Set(never.filter((fn) => fn.name).map((fn) => fn.name))],
        anonymous: never.filter((fn) => !fn.name).length,
      };
    })
    .toSorted((a, b) => b.never - a.never || a.file.localeCompare(b.file));
  const loaded = new Set(merged.keys());
  return {
    functions: rows.reduce((n, r) => n + r.total, 0),
    never: rows.reduce((n, r) => n + r.never, 0),
    files: rows.filter((r) => r.never > 0),
    unloaded: files.filter((file) => !loaded.has(file)),
  };
}

function pathKeys(text, name) {
  const body = new RegExp(String.raw`const ${name} = \{([\s\S]*?)\n\s*\};`, 'u').exec(text)?.[1] ?? '';
  return [...body.matchAll(/^\s*'(\/[^']*)':/gmu)].map((m) => m[1]);
}

function docPath(text) {
  const cut = text.search(/<|\.\.\./u);
  if (cut === -1) {
    return text.replace(/\/$/u, '') || '/';
  }
  return `${text.slice(0, text.lastIndexOf('/', cut) + 1)}*`;
}

export function endpointsOf(files) {
  const found = new Map();
  const add = (method, route, file) => {
    const known = found.get(route) ?? { path: route, methods: new Set(), files: new Set() };
    known.methods.add(method);
    known.files.add(file);
    found.set(route, known);
  };
  for (const { name, text } of files) {
    const prefixes = Object.fromEntries(
      [...text.matchAll(/const (\w+) = '(\/[^']*)';/gu)].map((m) => [m[1], `${m[2].replace(/\/$/u, '')}/*`]),
    );
    for (const line of text.split('\n')) {
      if (!line.includes('url.pathname')) {
        continue;
      }
      const methods = [...line.matchAll(/req\.method [!=]== '([A-Z]+)'/gu)].map((m) => m[1]);
      const routes = [
        ...[...line.matchAll(/url\.pathname [!=]== '(\/[^']*)'/gu)].map((m) => m[1]),
        ...[...line.matchAll(/Object\.hasOwn\((\w+), url\.pathname\)/gu)].flatMap((m) => pathKeys(text, m[1])),
        ...[...line.matchAll(/url\.pathname\.startsWith\((\w+)\)/gu)].map((m) => prefixes[m[1]]).filter(Boolean),
      ];
      for (const route of routes) {
        for (const method of methods.length > 0 ? methods : ['?']) {
          add(method, route, name);
        }
      }
    }
    for (const m of text.matchAll(/`(GET|POST|PUT|PATCH|DELETE) (\/[^`\s?[]*)/gu)) {
      add(m[1], docPath(m[2]), name);
    }
  }
  return [...found.values()]
    .flatMap(({ path: route, methods, files: from }) => {
      const known = [...methods].filter((m) => m !== '?');
      return (known.length > 0 ? known : ['GET']).map((method) => ({ method, path: route, files: [...from] }));
    })
    .toSorted((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method));
}

export function serves(endpoint, request) {
  if (endpoint.method !== request.method) {
    return false;
  }
  if (endpoint.path.endsWith('/*')) {
    return request.path.startsWith(endpoint.path.slice(0, -1));
  }
  return endpoint.path === request.path;
}

export function appKey(name) {
  if (name === 'Space' || name === ' ') {
    return ' ';
  }
  return name.replace(/^Control\+/u, 'ctrl+').toLowerCase();
}

export function keyLabel(keys) {
  if (keys === ' ') {
    return 'Space';
  }
  return keys
    .split(' ')
    .map((k) => ({ 'ctrl+k': 'Ctrl K', 'ctrl+j': 'Ctrl J', escape: 'Esc' })[k] ?? k)
    .join(' ')
    .replaceAll(/^ctrl\+/gu, 'Ctrl ')
    .replace(/^arrow/u, '')
    .replace(/^\w/u, (c) => c.toUpperCase());
}

const LETTERS = [...'abcdefghijklmnopqrstuvwxyz'];
const CANDIDATES = [
  ...LETTERS,
  ...'0123456789',
  ' ',
  'arrowleft',
  'arrowright',
  'arrowup',
  'arrowdown',
  'enter',
  'escape',
  'tab',
  'backspace',
  'delete',
  '/',
  '?',
  ...LETTERS.map((c) => `ctrl+${c}`),
];

export function declaredKeys(keyAction, views, keysSource = '') {
  const found = new Map();
  const add = (keys, action, view) => {
    const id = `${keys}\n${action}`;
    const known = found.get(id) ?? { keys, action, views: [] };
    known.views.push(view);
    found.set(id, known);
  };
  for (const view of views) {
    for (const key of CANDIDATES) {
      const action = keyAction([key], view);
      if (action) {
        add(key, action, view);
      }
    }
    for (const key of LETTERS) {
      const action = keyAction(['g', key], view);
      if (action) {
        add(`g ${key}`, action, view);
      }
    }
  }
  for (const m of keysSource.matchAll(/view\(\) === '(\w+)'[^\n]*`answer:/gu)) {
    add('a letter', 'answer', m[1]);
  }
  return [...found.values()];
}

export function declaredCommands(matchCommands, source) {
  const plain = matchCommands('', {}).map((c) => ({ id: commandKind(c.id), label: c.label }));
  const made = [...source.matchAll(/`(\w+):\$\{/gu)].map((m) => m[1]).filter((id) => id !== 'view');
  if (/\$\{due\}:/u.test(source)) {
    made.push(...[...source.matchAll(/due !== '(\w+)'/gu)].map((m) => m[1]));
  }
  const ids = new Set(plain.map((c) => c.id));
  return [...plain, ...[...new Set(made)].filter((id) => !ids.has(id)).map((id) => ({ id, label: null }))];
}

const sourceFiles = (dir) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith('.mjs') && !e.name.includes('.test.'))
    .map((e) => path.join(e.parentPath, e.name));

const read = (file) => readFileSync(file, 'utf8');

export async function declared() {
  const load = (file) => import(pathToFileURL(path.join(V2, file)).href);
  const [{ VIEWS }, { keyAction, matchCommands }] = await Promise.all([
    load('shell/router.mjs'),
    load('shell/commands.mjs'),
  ]);
  const server = readdirSync(WEBUI, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith('.mjs') && !e.name.includes('.test.'))
    .map((e) => path.join(e.parentPath, e.name))
    .filter((file) => !path.relative(WEBUI, file).startsWith(`v2${path.sep}`))
    .map((file) => ({ name: path.basename(file), text: read(file) }));
  return {
    routes: VIEWS,
    commands: declaredCommands(matchCommands, read(path.join(V2, 'shell/commands.mjs'))),
    keys: declaredKeys(keyAction, VIEWS, read(path.join(V2, 'shell/keys.mjs'))),
    endpoints: endpointsOf(server),
    files: sourceFiles(V2).map((file) => `v2/${path.relative(V2, file).replaceAll('\\', '/')}`),
  };
}

const firstAt = (list, max = 4) => [...new Set(list)].slice(0, max);

function entryPoints(raws, decl) {
  const hashes = raws.flatMap((r) => r.hashes.map((h) => ({ ...h, journey: r.id })));
  const acts = raws.flatMap((r) => r.acts);
  const requests = raws.flatMap((r) => r.requests.map((q) => ({ ...q, journey: r.id })));
  const routes = decl.routes.map((name) => {
    const hits = hashes.filter((h) => viewOf(hashPattern(h.hash)) === name);
    const patterns = [...new Set(hits.map((h) => hashPattern(h.hash)))];
    return { name, reached: hits.length > 0, at: firstAt(hits.map((h) => `${h.journey}/${h.step}`)), patterns };
  });
  const commands = decl.commands.map((c) => {
    const hits = acts.filter((a) => a.kind === 'command' && a.command === c.id);
    return { ...c, reached: hits.length > 0, at: firstAt(hits.map(atOf)) };
  });
  const keys = decl.keys.map((k) => {
    const hits = acts.filter(
      (a) =>
        a.kind === 'key' &&
        (a.action === k.action || (k.action === 'answer' && a.action?.startsWith('answer:'))) &&
        (k.keys === 'a letter' || a.keys === k.keys),
    );
    return { ...k, label: keyLabel(k.keys), reached: hits.length > 0, at: firstAt(hits.map(atOf)) };
  });
  const endpoints = decl.endpoints.map((e) => {
    const hits = requests.filter((q) => serves(e, q));
    return {
      method: e.method,
      path: e.path,
      reached: hits.length > 0,
      at: firstAt(hits.map((q) => `${q.journey}/${q.step}`)),
    };
  });
  const unknown = new Map();
  for (const q of requests) {
    if (!decl.endpoints.some((e) => serves(e, q))) {
      unknown.set(`${q.method} ${q.path}`, { method: q.method, path: q.path, at: `${q.journey}/${q.step}` });
    }
  }
  return { routes, commands, keys, endpoints, unknown: [...unknown.values()] };
}

function allControls(raws) {
  const byKey = new Map();
  for (const raw of raws) {
    for (const c of raw.controls) {
      const id = `${c.area}\n${c.key}`;
      const known = byKey.get(id) ?? { ...c, at: `${raw.id}/${c.at}`, seen: 0 };
      known.seen += c.seen ?? 1;
      byKey.set(id, known);
    }
  }
  return [...byKey.values()];
}

const count = (list) => ({ all: list.length, reached: list.filter((e) => e.reached).length });

export function buildReport(raws, decl) {
  const acts = raws.flatMap((r) => r.acts.map((a) => ({ ...a, journey: r.id })));
  const controls = allControls(raws);
  const entries = entryPoints(raws, decl);
  const unused = unusedControls(controls, acts);
  const ways = severalWays(acts);
  const words = sameWords(acts, controls);
  const silent = acts.filter(noVisibleEffect).flatMap((a) => {
    const way = wayOf(a);
    return way?.id ? [Object.assign(way, { view: a.view, at: atOf(a) })] : [];
  });
  const code = mergeCoverage(
    raws.map((r) => r.code),
    decl.files,
  );
  const usedKeys = new Set(acts.map((a) => a.control?.key).filter(Boolean));
  return {
    journeys: raws.map((r) => r.id),
    limits: LIMITS,
    summary: {
      routes: count(entries.routes),
      commands: count(entries.commands),
      keys: count(entries.keys),
      endpoints: count(entries.endpoints),
      controls: { all: new Set(controls.map((c) => c.key)).size, used: usedKeys.size },
      unused: unused.reduce((n, a) => n + a.controls.length, 0),
      ways: ways.length,
      words: words.length,
      silent: silent.length,
      functions: code.functions,
      never: code.never,
      unloaded: code.unloaded.length,
    },
    entries,
    unused,
    ways,
    sameWords: words,
    silent,
    code,
  };
}

export async function reportOf(dir, ids) {
  const raws = ids.flatMap((id) => {
    try {
      return [{ id, ...JSON.parse(readFileSync(path.join(dir, id, 'interactions.json'), 'utf8')) }];
    } catch {
      return [];
    }
  });
  return buildReport(raws, await declared());
}
