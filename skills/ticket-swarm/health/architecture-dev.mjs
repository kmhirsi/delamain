// What is only for the developers of the repo (SPEC 5.10): the tests and what they share, set apart from the code the
// product runs. It says which files are of that kind, which of them the package publishes, and which the code of the
// product imports. Pure: it reads the texts it is given.
import path from 'node:path';
import { globRegex, TEST_NAME } from './map-reader.mjs';

const PACKAGE_FILE = 'package.json';
/** A folder of files that only the tests use. */
const DEV_FOLDER = /(?:^|\/)(?:__tests__|tests?|fixtures|__fixtures__|__mocks__|testdata|__snapshots__|e2e)\//u;
/** The files a finding names: the first few. */
const NAMED = 4;
const plural = (value, word) => `${value} ${word}${value === 1 ? '' : 's'}`;
const code = (names) => names.map((name) => `\`${name}\``).join(', ');

/** Whether `file` is only for the developers of the repo by its name: a test, or a file of a folder of the tests. */
export const isDevFile = (file) => TEST_NAME.test(path.posix.basename(file)) || DEV_FOLDER.test(file);

/** Whether a path is of an entry of the `files` of a package file: a file, a folder or a glob. */
function matcher(entry) {
  const glob = entry.replace(/^\.\//u, '').replace(/\/$/u, '');
  const exact = globRegex(glob);
  const under = globRegex(`${glob}/**`);
  // As in an ignore file, a glob with no folder is of any folder.
  const anywhere = glob.includes('/') ? null : globRegex(`**/${glob}`);
  return (file) => exact.test(file) || under.test(file) || Boolean(anywhere?.test(file));
}

/**
 * Whether the package publishes a path, by the `files` of the package file: each entry is a file, a folder or a glob,
 * and one that begins with `!` leaves out what it matches. With no `files`, all is published.
 * @param {string | null} text the text of the package file
 * @returns {((file: string) => boolean) | null} null when the repo has no package file that can be read
 */
export function publishedOf(text) {
  let listed;
  try {
    listed = JSON.parse(text ?? '').files;
  } catch {
    return null;
  }
  if (!Array.isArray(listed)) {
    return () => true;
  }
  const entries = listed.filter((entry) => typeof entry === 'string' && entry.length > 0);
  const kept = entries.filter((entry) => !entry.startsWith('!')).map(matcher);
  const left = entries.filter((entry) => entry.startsWith('!')).map((entry) => matcher(entry.slice(1)));
  return (file) => kept.some((match) => match(file)) && !left.some((match) => match(file));
}

/**
 * The Structure findings on what is only for the developers: the files of that kind that the package publishes, and
 * each part whose product code imports one.
 * @param {{ files: Array<{ path: string, part: string, dev?: boolean }>, links: Array<{ file: string, target: string }>,
 *   support?: string[], packageText: string | null }} read
 */
export function devFindings({ files, links, support = [], packageText }) {
  const partOf = new Map(files.map((file) => [file.path, file.part]));
  const dev = new Set(files.filter((file) => file.dev || support.includes(file.part)).map((file) => file.path));
  const found = [];
  const published = publishedOf(packageText);
  const shipped = published ? [...dev].filter((file) => published(file)) : [];
  if (shipped.length > 0) {
    const tests = shipped.filter((file) => TEST_NAME.test(path.posix.basename(file))).length;
    const kinds = [
      ...(tests > 0 ? [plural(tests, 'test file')] : []),
      ...(shipped.length > tests
        ? [plural(shipped.length - tests, 'file') + ' of what the tests share or of a support part']
        : []),
    ];
    found.push({
      id: 'dev-published',
      kind: 'dev-published',
      title: 'Files of the package',
      measure: plural(shipped.length, 'file'),
      weight: shipped.length,
      lens: 'structure',
      severity: 'warning',
      text: `The package publishes ${plural(shipped.length, 'file')} that only the developers of the repo need (${kinds.join(' and ')}), such as ${code(shipped.slice(0, NAMED))}: leave them out in the \`files\` of ${PACKAGE_FILE}.`,
      places: [PACKAGE_FILE],
      files: [],
      parts: [],
    });
  }
  const reached = new Map();
  for (const link of links) {
    const part = partOf.get(link.file);
    if (dev.has(link.target) && !dev.has(link.file) && part) {
      reached.set(part, [...(reached.get(part) ?? []), link]);
    }
  }
  for (const [part, list] of reached) {
    const users = [...new Set(list.map((link) => link.file))];
    const targets = [...new Set(list.map((link) => link.target))];
    found.push({
      id: `dev-import:${part}`,
      kind: 'dev-import',
      title: part,
      measure: plural(users.length, 'file'),
      weight: users.length,
      lens: 'structure',
      severity: 'warning',
      text: `${part} runs code that is only for the developers of the repo: ${code(users.slice(0, NAMED))} ${users.length === 1 ? 'imports' : 'import'} ${code(targets.slice(0, NAMED))}. Move what the product needs to the part, or keep the import in a test.`,
      place: part,
      parts: [part],
      places: users,
      files: users,
    });
  }
  return found;
}
