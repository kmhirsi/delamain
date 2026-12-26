import { git } from '../run-files/proc.mjs';

export const WEAKENED = 'weakened tests';

const HELPER = /\b(?:assert|expect|check|verify|ensure)[A-Z_]\w*\s*\(/gu;
const WHOLE =
  /\b(?:deepEqual|deepStrictEqual|partialDeepStrictEqual|toEqual|toStrictEqual|toMatchObject|to\w*Snapshot)\s*\(/gu;

const LANGUAGES = [
  {
    files: /\.[cm]?[jt]sx?$/u,
    comments: /^[ \t]*(?:\/\/.*|\/\*[\s\S]*?\*\/)/gmu,
    test: /(?<![\w.$])(?<off>x)?(?:test|it|specify)(?<how>(?:\.\w+)*)\s*(?:\([^()]*\)\s*)?\(\s*(?<quote>['"`])(?<name>(?:\\.|(?!\k<quote>)[^\\])+)\k<quote>/gu,
    end: /^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function|const|let|class)\s/gmu,
    assertion: /\b(?:assert|expect|check|verify|ensure)\w*(?:\.\w+)*\s*\(|\.should\b/gu,
    skip: /\bt\.(?:skip|todo)\s*\(|^[^{}]{0,300}\{\s*(?:skip|only|todo)\s*:\s*(?:true|['"`])/u,
  },
  {
    files: /\.py$/u,
    comments: /^[ \t]*#.*/gmu,
    test: /^(?:[ \t]*@.*\r?\n)*[ \t]*(?:async\s+)?def\s+(?<name>test\w*)/gmu,
    end: /^(?:@|def\s|class\s|async\s)/gmu,
    assertion: /^[ \t]*assert\b|\bself\.assert\w+\s*\(|\bpytest\.raises\s*\(/gmu,
    skip: /@(?:pytest\.mark|unittest)\.skip\b|\bpytest\.skip\s*\(|\bself\.skipTest\s*\(/u,
  },
  {
    files: /\.rs$/u,
    comments: /^[ \t]*\/\/.*/gmu,
    test: /#\[(?:\w+::)*test\b[^\]]*\](?:\s*#\[[^\]]*\])*\s*(?:pub\s+)?(?:async\s+)?fn\s+(?<name>\w+)/gu,
    end: /^(?:pub\s+)?(?:async\s+)?(?:fn|struct|enum|impl|mod)\s/gmu,
    assertion: /\b(?:debug_)?assert\w*!\s*[([{]|#\[should_panic/gu,
    skip: /#\[ignore\b/u,
  },
  {
    files: /\.go$/u,
    comments: /^[ \t]*\/\/.*/gmu,
    test: /^func\s+(?<name>Test\w+)\s*\(/gmu,
    end: /^(?:func|type|var|const)\s/gmu,
    assertion: /\bt\.(?:Error|Errorf|Fatal|Fatalf|Fail|FailNow)\s*\(|\b(?:assert|require)\.\w+\s*\(/gu,
    skip: /\bt\.Skip\w*\s*\(/u,
  },
  {
    files: /\.(?:java|kt)$/u,
    comments: /^[ \t]*(?:\/\/.*|\/\*[\s\S]*?\*\/)/gmu,
    test: /(?:@Disabled\b[^\n]*\s+)?@(?:Test|ParameterizedTest)\b[^{;]*?\b(?<name>\w+)\s*\([^()]*\)[^{;=]*[{=]/gu,
    end: null,
    assertion: /\b(?:assert|verify)\w*\s*\(/gu,
    skip: /@Disabled\b/u,
  },
];

const languageOf = (file) => LANGUAGES.find((one) => one.files.test(file));
const amount = (text, pattern) => [...text.matchAll(pattern)].length;

const strong = (text) => amount(text, HELPER) + amount(text, WHOLE);

function endOf(text, { from, next }, pattern) {
  if (!pattern) {
    return next;
  }
  const found = [...text.slice(from, next).matchAll(pattern)].find((m) => m.index > 0);
  return found ? from + found.index : next;
}

export function testsIn(file, source) {
  const language = languageOf(file);
  if (!language || source === null) {
    return [];
  }
  const text = source.replaceAll(language.comments, '');
  const found = [...text.matchAll(language.test)];
  return found.map((match, i) => {
    const { name, how = '', off } = match.groups;
    const body = match.index + match[0].length;
    const next = found[i + 1]?.index ?? text.length;
    const own = text.slice(match.index, endOf(text, { from: body, next }, language.end));
    const rest = own.slice(match[0].length);
    return {
      name,
      asserts: amount(own, language.assertion),
      strong: strong(own),
      skipped:
        Boolean(off) || /\.(?:skip|only|todo)\b/u.test(how) || language.skip.test(rest) || language.skip.test(match[0]),
    };
  });
}

function weaker(before, after) {
  if (after.skipped && !before.skipped) {
    return `"${before.name}" is skipped, or is now the only one that runs`;
  }
  if (after.asserts < before.asserts && after.strong <= before.strong) {
    return `"${before.name}" checks less: ${after.asserts} of its ${before.asserts} assertions are left`;
  }
  return null;
}

function take(list, name) {
  const at = list.findIndex((test) => test.name === name);
  return at === -1 ? null : list.splice(at, 1)[0];
}

const NAMED = 5;

function goneLine(gone, fewer) {
  const names = gone.slice(0, NAMED).map((test) => `"${test.name}"`);
  const more = gone.length > NAMED ? ` and ${gone.length - NAMED} more` : '';
  const count = `${fewer} ${fewer === 1 ? 'test is' : 'tests are'} gone`;
  return `${count}${gone.length > fewer ? ', out of' : ''}: ${names.join(', ')}${more}`;
}

function compare(one, from) {
  one.old = one.old.filter((test) => {
    const found = take(from.fresh, test.name);
    const line = found && weaker(test, found);
    if (line) {
      one.lines.push(line);
    }
    return !found;
  });
}

export function weakenedTests(changes) {
  const files = changes.map(({ file, before, after }) => ({
    file,
    deleted: after === null,
    known: Boolean(languageOf(file)),
    old: before === null ? [] : testsIn(file, before),
    fresh: testsIn(file, after),
    lines: [],
  }));
  for (const one of files) {
    compare(one, one);
  }
  for (const one of files) {
    for (const other of files) {
      compare(one, other);
    }
  }
  return files.flatMap(({ file, deleted, known, old, fresh, lines }) => {
    const fewer = old.length - fresh.length;
    const gone = fewer > 0 ? [goneLine(old, fewer)] : [];
    const whole = deleted && !known ? ['the file is deleted'] : [];
    return [...whole, ...gone, ...lines].map((line) => `${file}: ${line}`);
  });
}

function show(dir, ref, file) {
  try {
    return git(dir, 'show', `${ref}:${file}`);
  } catch {
    return null;
  }
}

function changedPairs(dir, from) {
  const parts = git(dir, 'diff', '--name-status', '-M', '-z', from, 'HEAD').split('\0').filter(Boolean);
  const pairs = [];
  while (parts.length > 0) {
    const status = parts.shift();
    const old = parts.shift();
    const file = /^[RC]/u.test(status) ? parts.shift() : old;
    pairs.push({ old, file });
  }
  return pairs;
}

const FIXTURE = /(?:^|\/)(?:fixtures|__fixtures__|testdata)\//u;

export function weakenedIn(dir, base, isTest) {
  const from = git(dir, 'merge-base', base, 'HEAD');
  const changes = changedPairs(dir, from)
    .filter(({ old, file }) => [old, file].some((f) => isTest(f) && !FIXTURE.test(f)))
    .map(({ old, file }) => ({ file, before: show(dir, from, old), after: show(dir, 'HEAD', file) }));
  return weakenedTests(changes);
}

export const mayWeaken = (body) => /^Removes tests:\s*\S/imu.test(body ?? '');

const LISTED = 15;

export function weakenedTail(lines) {
  const more = lines.length > LISTED ? [`and ${lines.length - LISTED} more`] : [];
  return [
    'These tests are gone or check less than on the base branch:',
    ...[...lines.slice(0, LISTED), ...more].map((line) => `- ${line}`),
    'Put each one back and make the source pass it. Never delete, skip or loosen a test to get a pass. If the ticket itself needs a test to go, name that test and the reason (the tester in unmet, the coder in blocker): the owner then adds the line "Removes tests: <which and why>" to the ticket.',
  ].join('\n');
}
