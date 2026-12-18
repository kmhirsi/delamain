import path from 'node:path';
import { pathToFileURL } from 'node:url';

const DELAMAIN = path.resolve(import.meta.dirname, '..', '..', '..');
const load = (rel) => import(pathToFileURL(path.join(DELAMAIN, rel)).href);

const MARKUP = new Set([
  'html',
  'css',
  'scss',
  'sass',
  'less',
  'json',
  'yaml',
  'toml',
  'xml',
  'markdown',
  'sql',
  'graphql',
  'protocol buffers',
]);
const SHARE = 0.05;

const rowOf = (passport, id) => passport.targets.find((row) => row.id === id)?.values ?? [];
const valuesOf = (passport, id) => rowOf(passport, id).map((one) => one.value);
const sourcesOf = (passport, ids) => [...new Set(ids.flatMap((id) => rowOf(passport, id).map((one) => one.source)))];

export async function passportScript(root) {
  const { passportOf } = await load('skills/ticket-swarm/webui/home/webui-passport.mjs');
  const passport = await passportOf(root);
  const ships = valuesOf(passport, 'ships').map((value) => (value.startsWith('Command ') ? 'Command' : value));
  return {
    kind: passport.kind,
    devices: valuesOf(passport, 'devices'),
    os: valuesOf(passport, 'os'),
    cpu: valuesOf(passport, 'cpu'),
    ships: [...new Set(ships)],
    languages: passport.madeOf.languages
      .filter((one) => one.share >= SHARE && !MARKUP.has(one.name.toLowerCase()))
      .map((one) => one.name),
    about: passport.about ?? '',
    evidence: {
      kind: sourcesOf(passport, ['devices', 'ships']),
      devices: sourcesOf(passport, ['devices']),
      os: sourcesOf(passport, ['os']),
      cpu: sourcesOf(passport, ['cpu']),
      ships: sourcesOf(passport, ['ships']),
      languages: [],
      about: passport.aboutSource ? [passport.aboutSource] : [],
    },
  };
}

const ELECTRON = /electron/iu;

export async function uxScript(root, { walk }) {
  const done = await walk(root);
  if (done.ok) {
    return { class: done.loginWall ? 'web-needs-login' : 'web', evidence: { class: [] }, seen: done };
  }
  const text = `${done.reason ?? ''} ${done.next ?? ''}`;
  if (done.app) {
    const blocker = /database/iu.test(text)
      ? 'web-needs-database'
      : /setting|\.env/iu.test(text)
        ? 'web-needs-env'
        : 'web-needs-other';
    return { class: blocker, evidence: { class: [] }, seen: done };
  }
  const byKind = {
    'Command-line tool': 'terminal',
    'Mobile app': 'emulator',
    'Desktop app': ELECTRON.test(text) ? 'electron' : 'screen-capture',
    Library: 'none',
    Service: 'none',
    'Operating system kernel': 'none',
  };
  return { class: byKind[done.kind] ?? '', evidence: { class: [] }, seen: done };
}

const FRAMEWORK = {
  'Next.js': 'Next.js',
  Nuxt: 'Nuxt',
  Astro: 'Astro',
  SvelteKit: 'SvelteKit',
  Angular: 'Angular',
  'Create React App': 'React',
  Django: 'Django templates',
  Flask: 'Jinja templates',
};
const SURFACE = {
  flutter: 'Flutter',
  compose: 'Jetpack Compose',
  android: 'Android Views',
  swiftui: 'SwiftUI',
  uikit: 'UIKit',
  xaml: 'WinUI or WPF',
  qt: 'Qt',
  gtk: 'GTK',
  tui: 'Terminal',
  cli: 'Terminal',
  winforms: 'WinUI or WPF',
  tk: 'Other',
  wx: 'Other',
  kivy: 'Other',
  imgui: 'Other',
  pygame: 'Other',
  godot: 'Other',
  unity: 'Other',
  web: 'HTML',
};
const NATIVE = new Set([
  'flutter',
  'compose',
  'android',
  'swiftui',
  'uikit',
  'xaml',
  'qt',
  'gtk',
  'winforms',
  'tk',
  'wx',
  'kivy',
  'imgui',
  'godot',
  'unity',
  'pygame',
]);

const TERMINAL = new Set(['cli', 'tui']);
const onScreen = (surfaces) => surfaces.filter((one) => !TERMINAL.has(one));
const shownSurfaces = (surfaces) => (onScreen(surfaces).length > 0 ? onScreen(surfaces) : surfaces);

function stackOf({ framework, surfaces: all, electron }) {
  const surfaces = shownSurfaces(all);
  if (electron) {
    return 'Electron';
  }
  if (framework && Object.hasOwn(FRAMEWORK, framework)) {
    return FRAMEWORK[framework];
  }
  const known = surfaces.find((one) => Object.hasOwn(SURFACE, one) && one !== 'web' && one !== 'tailwind');
  if (known) {
    return SURFACE[known];
  }
  return ['web', 'tailwind', 'canvas'].some((one) => surfaces.includes(one)) ? 'HTML' : '';
}

function stylingOf(all) {
  const surfaces = shownSurfaces(all);
  if (surfaces.includes('tailwind')) {
    return 'Tailwind';
  }
  if (surfaces.some((one) => NATIVE.has(one))) {
    return 'platform widgets';
  }
  if (surfaces.some((one) => one === 'tui' || one === 'cli')) {
    return 'terminal colours';
  }
  return surfaces.includes('web') ? 'plain CSS' : 'none';
}

function themesOf(spec) {
  const modes = spec.themes?.modes ?? [];
  if (modes.length > 2) {
    return 'more than two';
  }
  if (modes.includes('light') && modes.includes('dark')) {
    return 'light and dark';
  }
  return modes.length > 0 ? 'light only' : 'none';
}

const UI = { visual: 'screen', mixed: 'screen', unread: 'screen', cli: 'terminal', none: 'none' };

export async function uiScript(root) {
  const { designSpec } = await load('skills/design-spec/spec.mjs');
  const { appsOf } = await load('skills/ticket-swarm/journeys/explore/detect.mjs');
  const { passportOf } = await load('skills/ticket-swarm/webui/home/webui-passport.mjs');
  const spec = designSpec(root);
  const [app] = appsOf(root);
  const passport = await passportOf(root);
  const electron = valuesOf(passport, 'runtime').some((value) => ELECTRON.test(value));
  const surfaces = spec.stacks.map((one) => one.surface);
  const tokens = [...new Set((spec.tokens ?? []).map((one) => one.file).filter(Boolean))];
  return {
    ui: surfaces.length > 0 && onScreen(surfaces).length === 0 ? 'terminal' : (UI[spec.kind] ?? 'none'),
    stack: stackOf({ framework: app?.framework ?? null, surfaces, electron }),
    styling: stylingOf(surfaces),
    themes: themesOf(spec),
    tokens,
    evidence: { ui: [], stack: app ? [app.dir] : [], styling: [], themes: [], tokens },
  };
}
