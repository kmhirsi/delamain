// The health checks of the demonstrator: while `swarm.demonstrator` is on, its agent must be defined, and its
// browser (playwright-core and Chrome) must be there. Both rows are skipped while the switch is off.
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { demonstratorOn } from '../../runner/demo/demo-setting.mjs';
import { configOf, result } from '../registry/shared.mjs';

const AGENT = 'swarm-demonstrator';
const OPEN = { open: '.claude/agents' };

/** `CHROME_PATH` alone when set, as the demonstrator launches it; else the places Chrome installs to. */
function chromeCandidates(env) {
  if (env.CHROME_PATH) {
    return [env.CHROME_PATH];
  }
  const list = [];
  if (process.platform === 'win32') {
    const roots = [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA].filter(Boolean);
    for (const base of roots) {
      list.push(path.join(base, 'Google', 'Chrome', 'Application', 'chrome.exe'));
    }
  } else if (process.platform === 'darwin') {
    list.push('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
  } else {
    list.push('/usr/bin/google-chrome', '/usr/bin/google-chrome-stable');
  }
  return list;
}

/** True when playwright-core resolves from the repo `root`. */
function hasPlaywright(root) {
  try {
    createRequire(path.join(root, 'package.json')).resolve('playwright-core');
    return true;
  } catch {
    return false;
  }
}

/** True when Chrome is found: `CHROME_PATH`, or the install folder of the platform. */
function hasChrome() {
  return chromeCandidates(process.env).some((file) => existsSync(file));
}

/** The agent named by the switch is defined in `.claude/agents`. */
function definitionRow(root) {
  if (!demonstratorOn(configOf(root))) {
    return result('skip', 'swarm.demonstrator is off');
  }
  const file = path.join(root, '.claude', 'agents', `${AGENT}.md`);
  return existsSync(file)
    ? result('pass', `swarm.demonstrator is on, and ${AGENT} is defined`)
    : result('fail', `swarm.demonstrator is on, and no agent definition .claude/agents/${AGENT}.md`, OPEN);
}

/** playwright-core is installed and Chrome is there, while the switch is on. */
function browserRow(root) {
  if (!demonstratorOn(configOf(root))) {
    return result('skip', 'swarm.demonstrator is off');
  }
  const missing = [];
  if (!hasPlaywright(root)) {
    missing.push('playwright-core is not installed (npm install -D playwright-core)');
  }
  if (!hasChrome()) {
    missing.push('no Chrome found (install Google Chrome, or set CHROME_PATH)');
  }
  return missing.length > 0
    ? result('warn', `swarm.demonstrator is on, but ${missing.join('; ')}`)
    : result('pass', 'swarm.demonstrator is on, and playwright-core and Chrome are there');
}

/** The two demonstrator rows: the agent definition, and the browser. */
export const demonstratorChecks = [
  {
    id: 'demonstrator-definition',
    group: 'runtime',
    title: 'Swarm demonstrator agent',
    blocking: false,
    run: definitionRow,
  },
  {
    id: 'demonstrator-browser',
    group: 'runtime',
    title: 'Swarm demonstrator browser',
    blocking: false,
    run: browserRow,
  },
];
