#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const readJson = (file) => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null);

export function gatesOf(root, { fix = false, only = null } = {}) {
  const scripts = readJson(path.join(root, 'package.json'))?.scripts ?? {};
  const pick = (prefix) =>
    Object.keys(scripts)
      .filter((s) => s.startsWith(prefix) && (!only || only.includes(s.slice(prefix.length))))
      .map((name) => ({ name, command: `npm run --silent ${name}`, bin: 'npm', args: ['run', '--silent', name] }));
  const checks = pick('check:');
  if (checks.length > 0) {
    return { fixes: fix ? pick('fix:') : [], checks };
  }
  const board = readJson(path.join(root, 'docs', 'agents', 'board.json'));
  const listed = [board?.swarm?.checks ?? []].flat().filter((c) => typeof c === 'string');
  return {
    fixes: [],
    checks: listed
      .filter((command) => !only || only.includes(command))
      .map((command) => ({ name: command, command, bin: command, args: [] })),
  };
}

function run(root, { name, bin, args }) {
  const t = Date.now();
  return new Promise((resolve) => {
    let out = '';
    const p = spawn(bin, args, { cwd: root, shell: true, env: process.env, windowsHide: true });
    p.stdout.on('data', (d) => {
      out += d;
    });
    p.stderr.on('data', (d) => {
      out += d;
    });
    p.on('close', (code) => {
      resolve({ name, code, out, ms: Date.now() - t });
    });
  });
}

function report(results) {
  for (const r of results) {
    const mark = r.code === 0 ? 'ok  ' : 'FAIL';
    console.log(`${mark} ${r.name} (${(r.ms / 1000).toFixed(1)}s)`);
    if (r.code !== 0) {
      console.log(
        r.out
          .trim()
          .split('\n')
          .slice(-40)
          .map((l) => `     ${l}`)
          .join('\n'),
      );
    }
  }
  return results.every((r) => r.code === 0);
}

async function main(argv, root) {
  const only = argv.includes('--only') ? argv[argv.indexOf('--only') + 1].split(',') : null;
  const { fixes, checks } = gatesOf(root, { fix: argv.includes('--fix'), only });
  if (checks.length === 0) {
    console.log(
      'FAIL no gate: add check:* scripts to package.json, or commands to swarm.checks in docs/agents/board.json',
    );
    return false;
  }
  const fixed = [];
  for await (const one of fixes) {
    fixed.push(await run(root, one));
  }
  report(fixed);
  return report(await Promise.all(checks.map(async (one) => run(root, one))));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.exit((await main(process.argv.slice(2), process.cwd())) ? 0 : 1);
}
