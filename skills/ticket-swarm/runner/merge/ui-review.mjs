// The UI check of the `ui-review` stage (SPEC 5.13, PIPELINE 3.5): for each `Mockup:` line, shots in both themes,
// the runner's DOM checks from `probe.json`, and the `look` checks left to the reviewer.
import path from 'node:path';
import { judgeChecks, probeSelectors } from './ui-checks.mjs';
import { clip } from '../run-files/text.mjs';
import { loopWhile } from '../loop/loop-while.mjs';

const THEMES = ['dark', 'light'];

/** The paths of the `Mockup:` lines of a ticket text, in order. */
export function mockupLines(text) {
  const out = [];
  for (const match of String(text ?? '').matchAll(/^[ \t]*(?:[-*][ \t]+)?Mockup:[ \t]*(.+?)[ \t]*$/gmu)) {
    const value = match[1].replaceAll('`', '').trim();
    if (value) {
      out.push(value);
    }
  }
  return out;
}

/** `p` with forward slashes: a POSIX shell reads a backslash as an escape. */
const slash = (p) => p.replaceAll('\\', '/');

/** A path with forward slashes, quoted when it has a space. */
const arg = (value) => {
  const text = slash(String(value ?? ''));
  return /\s/u.test(text) ? `"${text}"` : text;
};

/** The `swarm.shot` command with its six placeholders filled; null when the repo has none. */
export function shotFor(swarm, { out, view, width, theme, fixture, probe }) {
  if (!swarm?.shot) {
    return null;
  }
  const values = { out, view, width, theme, fixture, probe };
  return swarm.shot.replaceAll(/\{(out|view|width|theme|fixture|probe)\}/gu, (_, key) => arg(values[key]));
}

/** The screen of `mockup` in the `checks.json` beside it, or the reason it has none. */
function screenOf(cwd, mockup, readJson) {
  const file = path.join(cwd, path.dirname(mockup), 'checks.json');
  let doc;
  try {
    doc = readJson(file);
  } catch (error) {
    return { error: `Cannot read ${file}: ${error.message}` };
  }
  const html = path.basename(mockup);
  const id = html.replace(/\.html?$/u, '');
  const screen = (doc?.screens ?? []).find((s) => s.html === html || s.id === id);
  return screen ? { screen } : { error: `No screen for ${mockup} in ${file}` };
}

/** One result per check from the results of each theme: a check fails when it fails in either theme. */
function mergeThemes(checks, byTheme) {
  return checks.map((check, i) => {
    const per = byTheme.map(({ theme, results }) => ({ theme, ...results[i] }));
    const failed = per.find((r) => r.state === 'fail');
    const first = failed ?? per[0] ?? { id: check.id, kind: check.kind, text: check.text, state: 'look' };
    const result = { id: check.id, kind: check.kind, text: check.text, state: first.state };
    if (failed) {
      result.found = failed.found;
      result.theme = failed.theme;
    }
    if (first.judge) {
      result.judge = first.judge;
    }
    if (check.waived) {
      result.state = 'waived';
      result.reason = check.waived.reason ?? '';
      delete result.judge;
    }
    if (result.state === 'look') {
      result.judge = 'vision';
    }
    return result;
  });
}

/** The output of a failed command, clipped for a reason line. */
const outputOf = (r) => clip(`${r?.out ?? ''}${r?.err ?? ''}`.trim() || `exit ${r?.code}`, 600);

/**
 * Run the UI check of round folder `dir` for the `Mockup:` lines `screens` in the integration worktree `cwd`.
 * `deps = { run(cmd, { cwd }) -> { code, out, err }, readJson(file), writeJson(file, data), exists(file) }`.
 * Writes `ui-check.json` in `dir`. `blocked` is the reason when the shots are missing or fail.
 */
export async function uiCheck({ n, cwd, dir, screens, swarm }, deps) {
  const results = [];
  const findings = [];
  const list = screens ?? [];
  let blocked;
  for await (const i of loopWhile((at) => at < list.length && !blocked)) {
    const mockup = list[i];
    const found = screenOf(cwd, mockup, deps.readJson);
    if (!found.screen) {
      blocked = found.error;
      continue;
    }
    const { screen } = found;
    const record = recordOf(mockup, screen);
    results.push(record);
    if (screen.fixture && !deps.exists(path.join(cwd, screen.fixture))) {
      record.missingFixture = true;
      findings.push(fixtureFinding(screen));
      continue;
    }
    blocked = await shootScreen({ cwd, dir, swarm, screen, record }, deps);
    if (!blocked) {
      findings.push(...domFindings(mockup, record));
    }
  }
  deps.writeJson(path.join(dir, 'ui-check.json'), { n, screens: results, ...(blocked && { blocked }) });
  return { results, findings, ...(blocked && { blocked }) };
}

/** The record of one screen in `ui-check.json`, before its shots. */
function recordOf(mockup, screen) {
  return {
    id: screen.id,
    mockup,
    png: screen.png ? slash(path.join(path.dirname(mockup), screen.png)) : undefined,
    view: screen.view,
    width: screen.width,
    theme: screen.theme,
    fixture: screen.fixture,
    shots: {},
    checks: [],
  };
}

/** The tester's finding for a screen whose fixture folder does not exist. */
function fixtureFinding(screen) {
  return {
    role: 'tester',
    file: screen.fixture,
    line: 1,
    problem: `The fixture folder ${screen.fixture} of screen "${screen.id}" does not exist. Write the fixture of the screen.`,
    acceptance: `The fixture of screen "${screen.id}" exists`,
    size: 'small',
  };
}

/** The coder's findings for the failed DOM checks of a screen: the found text, the check as the acceptance item. */
function domFindings(mockup, record) {
  return record.checks
    .filter((c) => c.state === 'fail')
    .map((check) => {
      const finding = {
        role: 'coder',
        file: mockup,
        line: 1,
        problem: check.found,
        acceptance: check.text,
        size: 'small',
      };
      const shot = record.shots[check.theme]?.image;
      if (shot) {
        finding.image = shot;
      }
      return finding;
    });
}

/** Read `probe.json`, or undefined when it is missing or not JSON. */
function readProbe(file, readJson) {
  try {
    return readJson(file) ?? undefined;
  } catch {
    return undefined;
  }
}

/**
 * Shoot one screen in each theme (its own first) and judge its checks into `record`. Returns the reason when
 * the shots are missing or fail, else undefined.
 */
async function shootScreen({ cwd, dir, swarm, screen, record }, deps) {
  const checks = screen.checks ?? [];
  const probe = path.join(dir, screen.id, 'selectors.json');
  deps.writeJson(probe, probeSelectors(checks.filter((c) => !c.waived)));
  const themes = [screen.theme, ...THEMES].filter((t, i, all) => THEMES.includes(t) && all.indexOf(t) === i);
  const byTheme = [];
  let blocked;
  for await (const i of loopWhile((at) => at < themes.length && !blocked)) {
    const theme = themes[i];
    const out = `${slash(path.join(dir, screen.id, theme))}/`;
    const { view, width, fixture } = screen;
    const cmd = shotFor(swarm, { out, view, width, theme, fixture, probe });
    if (!cmd) {
      blocked = 'There is no screenshot command (swarm.shot).';
      continue;
    }
    const r = await deps.run(cmd, { cwd });
    const probeFile = path.join(out, 'probe.json');
    const measured = r?.code === 0 ? readProbe(probeFile, deps.readJson) : undefined;
    if (r?.code !== 0) {
      blocked = `Screenshot command failed: ${cmd}\n${outputOf(r)}`;
    } else if (!measured) {
      blocked = `Screenshot command wrote no probe.json: ${cmd}\n${outputOf(r)}`;
    } else {
      record.shots[theme] = { image: `${out}${view}-${width}-${theme}.png`, probe: slash(probeFile) };
      byTheme.push({ theme, results: judgeChecks(checks, measured) });
    }
  }
  if (!blocked) {
    record.checks = mergeThemes(checks, byTheme);
  }
  return blocked;
}

/** The `look` checks the reviewer judges: not waived, with the mockup PNG and the shot in the mockup's theme. */
export function lookChecks(results) {
  return results
    .map((screen) => ({
      id: screen.id,
      png: screen.png,
      shot: screen.shots?.[screen.theme]?.image ?? Object.values(screen.shots ?? {})[0]?.image,
      checks: (screen.checks ?? []).filter((c) => c.kind === 'look' && c.state !== 'waived'),
    }))
    .filter((s) => s.checks.length > 0);
}

/** The task of the UI reviewer: only the `look` checks, the mockup and the screenshot. */
export function lookTask(looks) {
  const blocks = looks.map((s) => {
    const lines = s.checks.map((c) => `- ${c.id}: ${c.text}`).join('\n');
    return `Screen ${s.id}\nMockup: ${s.png}\nScreenshot: ${s.shot}\nChecks:\n${lines}`;
  });
  return `UI review: judge only the look checks below. Open the mockup PNG and the screenshot of each screen with Read, and compare order, spacing and tones. Ignore the text of the data. The runner judged the other checks. Do not edit, stage or commit, and do not run tests or gates. For a failed check set \`acceptance\` to its text.\n<look>\n${blocks.join('\n\n')}\n</look>\n`;
}

/**
 * The results with the `look` checks judged by the reviewer's verdict `rv` (`vision`): a failed one names the
 * check in a finding's `acceptance`; a FAIL that names none fails them all.
 */
export function withLook(results, rv) {
  const failed = new Set((rv?.findings ?? []).map((f) => f.acceptance));
  const named = results.some((s) => (s.checks ?? []).some((c) => c.kind === 'look' && failed.has(c.text)));
  const judge = (c) => {
    if (c.kind !== 'look' || c.state === 'waived' || !rv) {
      return c;
    }
    const fail = rv.verdict === 'FAIL' && (!named || failed.has(c.text));
    const finding = rv.findings?.find((f) => f.acceptance === c.text);
    return Object.assign(
      {},
      c,
      { state: fail ? 'fail' : 'pass', judge: 'vision' },
      fail && finding && { found: finding.problem },
    );
  };
  return results.map((screen) => Object.assign({}, screen, { checks: (screen.checks ?? []).map(judge) }));
}
