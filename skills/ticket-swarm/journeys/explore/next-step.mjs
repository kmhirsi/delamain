import { existsSync } from 'node:fs';
import path from 'node:path';
import { passportOf } from '../../webui/home/webui-passport.mjs';

const NO_SCREENS = 'there is nothing to walk';

function kindStep(kind, electron) {
  if (kind === 'Command-line tool') {
    return {
      reason: 'This repo is a command-line tool, so it has no web app to walk.',
      next: 'Next step: a terminal walk that runs the commands its README shows and keeps each output as a frame.',
    };
  }
  if (kind === 'Mobile app') {
    return {
      reason: 'This repo is a mobile app, so it has no web app to walk.',
      next: 'Next step: walk it in an Android emulator (the Android SDK and one system image), or in the iOS Simulator on a Mac.',
    };
  }
  if (kind === 'Desktop app') {
    return {
      reason: 'This repo is a desktop app, so it has no web app to walk.',
      next: electron
        ? "Next step: walk its windows with Playwright's Electron driver."
        : 'Next step: start it and record its windows with a screen capture (FFmpeg).',
    };
  }
  if (kind === 'Library' || kind === 'Service' || kind === 'Operating system kernel') {
    return {
      reason: `This repo is a ${kind.toLowerCase()}: it has no screens of its own, so ${NO_SCREENS}.`,
      next: null,
    };
  }
  return {
    reason: 'No web app found in this repo.',
    next: 'Next step: name the folder of the app with --app, or give its package.json a dev script.',
  };
}

export async function noAppStep(root) {
  const passport = await passportOf(root).catch(() => null);
  const runtime = passport?.targets?.find((row) => row.id === 'runtime')?.values ?? [];
  const electron = runtime.some((one) => /electron/iu.test(one.value));
  return { kind: passport?.kind ?? null, ...kindStep(passport?.kind, electron) };
}

const first = (root, dirs, names) =>
  names.find((name) => dirs.some((dir) => existsSync(path.join(root, dir, name)))) ?? null;

function pythonInstall(root, dir) {
  const dirs = [dir, '.'];
  const found = first(root, dirs, ['uv.lock', 'poetry.lock', 'Pipfile', 'requirements.txt', 'pyproject.toml']);
  return (
    {
      'uv.lock': 'uv sync',
      'poetry.lock': 'poetry install',
      Pipfile: 'pipenv install',
      'requirements.txt': 'python -m venv .venv, then pip install -r requirements.txt in it',
      'pyproject.toml': 'python -m venv .venv, then pip install -e . in it',
    }[found] ?? 'python -m venv .venv, then install its packages there'
  );
}

function nodeInstall(root, dir) {
  const found = first(root, [dir, '.'], ['pnpm-lock.yaml', 'yarn.lock', 'bun.lockb', 'package-lock.json']);
  return (
    { 'pnpm-lock.yaml': 'pnpm install', 'yarn.lock': 'yarn install', 'bun.lockb': 'bun install' }[found] ??
    'npm install'
  );
}

export function setupStep(root, app) {
  return `Next step: install its packages (${nodeInstall(root, app.dir)}), then walk again.`;
}

const MIGRATE = { Django: 'python manage.py migrate', Flask: 'flask db upgrade' };
const MODULE = /No module named '?(?<name>[\w.]+)'?/u;
const NODE_MODULE = /Cannot find (?:module|package) '(?<name>[^']+)'|ERR_MODULE_NOT_FOUND/u;
const DATABASE =
  /OperationalError|no such table|could not connect to server|connection to server .* failed|ECONNREFUSED[^\n]*:(?:5432|3306|27017|6379)/iu;
const SETTING =
  /KeyError: '(?<name>[A-Z][A-Z0-9_]+)'|environment variable (?<named>[A-Z][A-Z0-9_]+)|ImproperlyConfigured/u;

export function startStep(root, app, log) {
  const text = String(log ?? '');
  const python = MODULE.exec(text);
  if (python && app.kind === 'python') {
    return {
      cause: `Python cannot find the ${python.groups.name} package.`,
      next: `Next step: install the app's packages (${pythonInstall(root, app.dir)}), then walk again.`,
    };
  }
  const node = NODE_MODULE.exec(text);
  if (node) {
    const name = node.groups?.name;
    return {
      cause: name ? `Node cannot find ${name}.` : 'Node cannot find a module.',
      next: `Next step: install the app's packages (${nodeInstall(root, app.dir)}), then walk again.`,
    };
  }
  if (DATABASE.test(text)) {
    const migrate = MIGRATE[app.framework] ?? 'run its migrations';
    return {
      cause: 'The app could not reach its database.',
      next: `Next step: start or create its database (${migrate}), then walk again.`,
    };
  }
  const setting = SETTING.exec(text);
  if (setting) {
    const name = setting.groups.name ?? setting.groups.named;
    return {
      cause: name ? `The app needs the setting ${name}.` : 'The app is missing a setting.',
      next: `Next step: set ${name ?? 'it'} in a .env file or the environment, then walk again.`,
    };
  }
  if (/EADDRINUSE|address already in use/iu.test(text)) {
    return { cause: 'Its port was taken.', next: 'Next step: walk again; a new port is chosen each time.' };
  }
  return { cause: null, next: null };
}
