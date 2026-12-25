import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const V2 = path.join(import.meta.dirname, '..');
const RULE = /(?<selector>[^{}]+)\{(?<body>[^{}]*)\}/gu;
const TOUCH = /@media \(hover: none\) \{(?<rules>(?:[^{}]*\{[^{}]*\})*)\s*\}/gu;
const SHOWS = [
  /(?:^|[;\s])opacity: (?:1|0?\.[1-9]\d*);/u,
  /(?:^|[;\s])display: (?!none)/u,
  /(?:^|[;\s])visibility: visible/u,
  /(?:^|[;\s])grid-template-(?:columns|rows): 1fr;/u,
];
const NO_NEED = {
  '.dz-stage[data-contract]:not([data-focus]) :is(.dz-place, .dz-way):not([data-agreed], [data-picked], :hover)':
    'it makes the places that are not part of the contract pale, and hides none',
};

const flat = (text) => text.trim().replaceAll(/\s+/gu, ' ');
const sheets = readdirSync(V2, { recursive: true })
  .filter((file) => file.endsWith('.css'))
  .map((file) => ({ file, css: readFileSync(path.join(V2, file), 'utf8') }));

const lastPart = (selector) =>
  flat(selector)
    .replaceAll(/:(?:hover|active|focus-visible|focus-within)/gu, '')
    .split(/[\s>~+]+(?![^()]*\))/u)
    .at(-1);

const touchParts = new Set(
  sheets.flatMap(({ css }) =>
    [...css.matchAll(TOUCH)].flatMap(({ groups }) =>
      [...groups.rules.matchAll(RULE)].flatMap((rule) => flat(rule.groups.selector).split(', ').map(lastPart)),
    ),
  ),
);

const revealing = sheets.flatMap(({ file, css }) =>
  [...css.replaceAll(TOUCH, '').matchAll(RULE)]
    .filter(({ groups }) => groups.selector.includes(':hover') && SHOWS.some((shows) => shows.test(groups.body)))
    .map(({ groups }) => ({ file, selector: flat(groups.selector) })),
);

test('each part that shows on hover has a rule for a screen with no hover', () => {
  const missing = revealing
    .filter(({ selector }) => !(selector in NO_NEED))
    .filter(({ selector }) => !touchParts.has(lastPart(selector)));

  assert.deepEqual(missing, []);
  assert.ok(revealing.length >= 5, `only ${revealing.length} rules were found`);
});

test('each exception is still a rule', () => {
  const known = new Set(revealing.map(({ selector }) => selector));
  assert.deepEqual(
    Object.keys(NO_NEED).filter((selector) => !known.has(selector)),
    [],
  );
});
