import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { rulesOf } from '../views/ui/ui-ratchet.mjs';

const ROOT = join(import.meta.dirname, '..');
const KIT = /\.(?:ck|kb|cl|tk|fv)-[\w-]+/gu;
const HAS_KIT = /\.(?:ck|kb|cl|tk|fv)-[\w-]+/u;
const KIT_SHEET = 'shell/chat.css';
const KIT_MODULES = [
  'chat-box.mjs',
  'chat-steps.mjs',
  'code-block.mjs',
  'file-viewer.mjs',
  'talk.mjs',
  'talk-question.mjs',
];

const sheets = readdirSync(ROOT, { recursive: true })
  .map((name) => name.replaceAll('\\', '/'))
  .filter((name) => name.endsWith('.css'));
const rules = sheets.flatMap((name) => rulesOf(readFileSync(join(ROOT, name), 'utf8'), name));
const where = (rule) => `${rule.file}: ${rule.selector}`;
const kitClasses = (rule) => rule.selector.match(KIT) ?? [];

const members = (selector) => {
  const out = [''];
  let depth = 0;
  for (const char of selector) {
    depth += char === '(' ? 1 : char === ')' ? -1 : 0;
    if (char === ',' && depth === 0) {
      out.push('');
    } else {
      out[out.length - 1] += char;
    }
  }
  return out.map((one) => one.trim());
};
const kitWritten = () => {
  const written = new Set();
  for (const name of KIT_MODULES) {
    const source = readFileSync(join(ROOT, 'shell', name), 'utf8');
    for (const found of source.matchAll(/\b(?:class|cls):\s*(?:`(?<a>[^`$]*)`|'(?<b>[^']*)')/gu)) {
      for (const word of (found.groups.a ?? found.groups.b).split(/\s+/u)) {
        if (/^[a-z]+-[\w-]+$/u.test(word)) {
          written.add(word);
        }
      }
    }
  }
  return written;
};

test('the chat stylesheet holds the look of the chat kit: another sheet names a kit class only in a shape it shares', () => {
  const kit = rules.filter((rule) => rule.file === KIT_SHEET && kitClasses(rule).length > 0);
  assert.ok(kit.length > 100, 'the chat stylesheet holds the kit');
  const elsewhere = rules.filter((rule) => rule.file !== KIT_SHEET && kitClasses(rule).length > 0);
  const alone = elsewhere.filter((rule) => members(rule.selector).every((one) => HAS_KIT.test(one)));
  assert.deepEqual(alone.map(where), [], 'a rule of kit classes alone belongs in the chat stylesheet');
  const written = kitWritten();
  const unknown = elsewhere.flatMap((rule) =>
    kitClasses(rule)
      .filter((name) => !written.has(name.slice(1)))
      .map((name) => `${rule.file}: ${name}`),
  );
  assert.deepEqual(unknown, [], 'a class with a kit prefix that the kit does not write');
});

test('the chat kit writes only its own class prefixes, so no view can style its markup by accident', () => {
  const own = new Set(['ck', 'kb', 'cl', 'tk', 'fv', 'talk']);
  const written = kitWritten();
  assert.ok(written.size > 100, 'the kit writes its classes');
  const foreign = [...written].filter((word) => !own.has(word.split('-')[0]));
  assert.deepEqual(foreign, []);
});

test('the key hints of an approval never change the size of a button', () => {
  const hints = rules.filter((rule) => rule.selector.includes('[data-keys]'));
  assert.ok(hints.length > 0, 'the hints have a rule');
  const moving = hints.filter((rule) => Object.keys(rule.decls).some((property) => property !== 'opacity'));
  assert.deepEqual(moving.map(where), []);
  const hidden = rules.filter((rule) => /\.talk-ask\b.*\bkbd\b/u.test(rule.selector) && 'display' in rule.decls);
  assert.deepEqual(hidden.map(where), []);
});
