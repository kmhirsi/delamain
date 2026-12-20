import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

const IGNORED =
  /(^|\/)(node_modules|\.git|dist|build|out|bin\/(Debug|Release)|obj|coverage|\.next|\.nuxt|\.svelte-kit|\.turbo|\.cache|\.gradle|\.idea|\.vs|target|vendor|vendored|third_party|Pods|DerivedData|__pycache__|\.venv|venv|env|site-packages|\.claude|\.delamain|\.pytest_cache|\.mypy_cache|\.tox)(\/|$)/u;
const SKIPPED =
  /\.min\.\w+$|\.map$|\.d\.ts$|(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb|Cargo\.lock|go\.sum|poetry\.lock)$|\.(test|spec|e2e|stories|story|snap)\.\w+$|_test\.(go|py|dart|exs)$|(^|\/)(__tests__|tests?|e2e|fixtures|__fixtures__|__mocks__|mocks?|mockups?|storybook-static|\.storybook|generated|__generated__)\//u;
const OWN = /(^|\/)docs\/design\/(DESIGN-REPORT\.md|design-spec\.json)$/u;
const GENERATED = /\.(g|generated|designer)\.\w+$|(^|\/)R\.java$|Designer\.cs$/u;

export const MAX_BYTES = 600_000;

export function listFiles(root) {
  let listed;
  try {
    listed = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .split('\n')
      .filter(Boolean);
  } catch {
    listed = walk(root, '');
  }
  if (listed.length === 0) {
    listed = walk(root, '');
  }
  return listed.filter((file) => !IGNORED.test(file) && !OWN.test(file));
}

function walk(root, dir, out = []) {
  let entries;
  try {
    entries = readdirSync(path.join(root, dir), { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const rel = dir ? `${dir}/${entry.name}` : entry.name;
    if (IGNORED.test(rel) || entry.isSymbolicLink()) {
      continue;
    }
    if (entry.isDirectory()) {
      walk(root, rel, out);
    } else {
      out.push(rel);
    }
  }
  return out;
}

export const isSkipped = (file) => SKIPPED.test(file) || GENERATED.test(file);

export function readText(root, file) {
  const full = path.join(root, file);
  try {
    if (statSync(full).size > MAX_BYTES) {
      return null;
    }
    const text = readFileSync(full, 'utf8');
    if (text.includes('\u0000')) {
      return null;
    }
    const lines = text.split('\n', 40);
    if (lines.some((line) => line.length > 3000) && /\.(m?js|cjs|css)$/u.test(file)) {
      return null;
    }
    return text;
  } catch {
    return null;
  }
}

export function sizeOf(root, file) {
  try {
    return statSync(path.join(root, file)).size;
  } catch {
    return 0;
  }
}

export const lineAt = (text, index) => {
  let line = 1;
  for (let at = text.indexOf('\n'); at !== -1 && at < index; at = text.indexOf('\n', at + 1)) {
    line += 1;
  }
  return line;
};

export function lineIndex(text) {
  const starts = [0];
  for (let at = text.indexOf('\n'); at !== -1; at = text.indexOf('\n', at + 1)) {
    starts.push(at + 1);
  }
  return (index) => {
    let [low, high] = [0, starts.length - 1];
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (starts[mid] <= index) {
        low = mid;
      } else {
        high = mid - 1;
      }
    }
    return low + 1;
  };
}
