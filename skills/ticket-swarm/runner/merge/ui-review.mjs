import path from 'node:path';
import { judgeChecks, probeSelectors } from './ui-checks.mjs';
import { clip } from '../run-files/text.mjs';
import { loopWhile } from '../loop/loop-while.mjs';

const THEMES = ['dark', 'light'];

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

const slash = (p) => p.replaceAll('\\', '/');

const arg = (value) => {
  const text = slash(String(value ?? ''));
  return /\s/u.test(text) ? `"${text}"` : text;
};

export function shotFor(swarm, { out, view, width, theme, fixture, probe }) {
  if (!swarm?.shot) {
    return null;
  }
  const values = { out, view, width, theme, fixture, probe };
  return swarm.shot.replaceAll(/\{(out|view|width|theme|fixture|probe)\}/gu, (_, key) => arg(values[key]));
}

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

const shotView = (view) => String(view ?? '').replace(/^#/u, '');

export const shotName = ({ view, width, theme }) =>
  `${(shotView(view) || 'home').replaceAll(/[^\w-]+/gu, '-')}-${width}-${theme}.png`;

const showsRepo = (screen) => !screen.fixture && String(screen.id).startsWith('component-');

function fixtureOf(mockup, screen) {
  if (showsRepo(screen)) {
    return '.';
  }
  return screen.fixture || slash(path.join(path.dirname(mockup), 'fixtures', screen.id));
}

export function fixtureTask({ cwd, screens, swarm }, deps) {
  const rows = screens.flatMap((mockup) => {
    const { screen } = screenOf(cwd, mockup, deps.readJson);
    if (!screen) {
      return [];
    }
    const fixture = fixtureOf(mockup, screen);
    if (deps.exists(path.join(cwd, fixture))) {
      return [];
    }
    const owner = screen.fixture ? 'tester' : 'coder';
    return [`- ${screen.id}: view ${shotView(screen.view) || 'home'}, folder ${fixture}, written by the ${owner}`];
  });
  if (rows.length === 0 || !swarm?.shot) {
    return '';
  }
  return `Sample data: after the review the runner opens each screen below on a folder of sample data, with no live agent, and checks it against its mockup (the checks are in checks.json beside the mockup). These folders do not exist yet:
${rows.join('\n')}
The screenshot command is: ${swarm.shot}
The role named writes the folder ({fixture} in the command) and commits it, though it is no source or test file. It holds the state that the mockup shows. When the app cannot show that state from such a folder yet, the coder makes the app read it.
`;
}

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

const outputOf = (r) => clip(`${r?.out ?? ''}${r?.err ?? ''}`.trim() || `exit ${r?.code}`, 600);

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
    const fixture = fixtureOf(mockup, screen);
    const record = { ...recordOf(mockup, screen), fixture };
    results.push(record);
    if (!deps.exists(path.join(cwd, fixture))) {
      record.missingFixture = true;
      findings.push(fixtureFinding(screen, fixture));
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

function recordOf(mockup, screen) {
  return {
    id: screen.id,
    mockup,
    png: screen.png ? slash(path.join(path.dirname(mockup), screen.png)) : undefined,
    view: screen.view,
    width: screen.width,
    theme: screen.theme,
    shots: {},
    checks: [],
  };
}

function fixtureFinding(screen, fixture) {
  const own = screen.fixture ? '' : ' When the app cannot show that state from a folder yet, make it read it.';
  return {
    role: screen.fixture ? 'tester' : 'coder',
    file: fixture,
    line: 1,
    problem: `The fixture folder ${fixture} of screen "${screen.id}" does not exist. Write it: the sample data that puts the app in the state the mockup shows, with no live agent.${own}`,
    acceptance: `The fixture of screen "${screen.id}" exists`,
    size: 'small',
  };
}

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

function readProbe(file, readJson) {
  try {
    return readJson(file) ?? undefined;
  } catch {
    return undefined;
  }
}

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
    const { width } = screen;
    const view = shotView(screen.view);
    const cmd = shotFor(swarm, { out, view, width, theme, fixture: record.fixture, probe });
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
      record.shots[theme] = { image: `${out}${shotName({ view, width, theme })}`, probe: slash(probeFile) };
      byTheme.push({ theme, results: judgeChecks(checks, measured) });
    }
  }
  if (!blocked) {
    record.checks = mergeThemes(checks, byTheme);
  }
  return blocked;
}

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

export function lookTask(looks) {
  const blocks = looks.map((s) => {
    const lines = s.checks.map((c) => `- ${c.id}: ${c.text}`).join('\n');
    return `Screen ${s.id}\nMockup: ${s.png}\nScreenshot: ${s.shot}\nChecks:\n${lines}`;
  });
  return `UI review: judge only the look checks below. Open the mockup PNG and the screenshot of each screen with Read, and compare order, spacing and tones. Ignore the text of the data. The runner judged the other checks. Do not edit, stage or commit, and do not run tests or gates. For a failed check set \`acceptance\` to its text. A check that the image cannot show (it needs a click, or its part is not in the image): put its text, word for word, first in an entry of \`skipped\`, with why; never pass it.\n<look>\n${blocks.join('\n\n')}\n</look>\n`;
}

export function withLook(results, rv) {
  const unseen = (c) => (rv?.skipped ?? []).find((entry) => entry.includes(c.text));
  const failed = new Set((rv?.findings ?? []).map((f) => f.acceptance));
  const named = results.some((s) => (s.checks ?? []).some((c) => c.kind === 'look' && failed.has(c.text)));
  const judge = (c) => {
    if (c.kind !== 'look' || c.state === 'waived' || !rv) {
      return c;
    }
    if (!failed.has(c.text) && unseen(c)) {
      return { ...c, judge: 'vision', state: 'look', reason: unseen(c) };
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
