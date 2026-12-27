import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { agentFile } from '../../agent-streams/agent-files/agent-files.mjs';
import { demonstratorOn } from '../../runner/interface-files.mjs';
import { configOf, result } from '../registry/shared.mjs';

const AGENT = 'swarm-demonstrator';
const OPEN = { open: '.claude/agents' };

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

function hasPlaywright(root) {
  try {
    createRequire(path.join(root, 'package.json')).resolve('playwright-core');
    return true;
  } catch {
    return false;
  }
}

function hasChrome() {
  return chromeCandidates(process.env).some((file) => existsSync(file));
}

function definitionRow(root) {
  if (!demonstratorOn(configOf(root))) {
    return result('skip', 'swarm.demonstrator is off');
  }
  return agentFile(root, AGENT)
    ? result('pass', `swarm.demonstrator is on, and ${AGENT} is defined`)
    : result('fail', `swarm.demonstrator is on, and no agent definition .claude/agents/${AGENT}.md`, OPEN);
}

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

export const demonstratorChecks = [
  {
    id: 'demonstrator-definition',
    group: 'swarm',
    title: 'Swarm demonstrator agent',
    blocking: false,
    optional: true,
    run: definitionRow,
  },
  {
    id: 'demonstrator-browser',
    group: 'swarm',
    title: 'Swarm demonstrator browser',
    blocking: false,
    optional: true,
    run: browserRow,
  },
];
