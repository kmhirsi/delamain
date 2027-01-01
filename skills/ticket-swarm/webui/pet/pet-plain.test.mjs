import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { after, describe, it } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { acpAgent } from '../../fixtures/acp-agent.mjs';
import { checkUploads } from './pet-input.mjs';
import { rulesOf } from './pet-plain.mjs';
import { checkAttach } from './pet-prompt.mjs';
import { petSessions } from './pet-session.mjs';

const top = mkdtempSync(path.join(tmpdir(), 'pet-plain-'));
after(() => rmSync(top, { recursive: true, force: true }));

const ATTACH = checkAttach({ view: 'Health', title: 'Health: Tests', lines: ['3 tests fail'], files: ['a.md'] });

const PASSPORT = {
  name: 'notes',
  kind: 'app',
  about: 'A passport',
  targets: [],
  madeOf: { languages: [], files: 1, licence: null },
};

let count = 0;
function open(root = path.join(top, `r${(count += 1)}`)) {
  mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  writeFileSync(path.join(root, 'a.md'), '# A');
  writeFileSync(
    path.join(root, 'docs', 'agents', 'board.json'),
    JSON.stringify({ swarm: { allow: ['Bash(npm test:*)'] } }),
  );
  const started = [];
  const prompts = [];
  const spawn = (_bin, argv) => {
    const child = new EventEmitter();
    Object.assign(child, { argv, written: [], kill: () => {} });
    for (const name of ['stdin', 'stdout', 'stderr']) {
      child[name] = new PassThrough();
    }
    child.feed = (event) => child.stdout.write(`${JSON.stringify(event)}\n`);
    if (argv[0] === 'acp') {
      acpAgent(child, { hear: (given) => prompts.push(given) });
    } else {
      child.stdin.on('data', (data) => child.written.push(JSON.parse(String(data))));
    }
    started.push(child);
    return child;
  };
  const pet = petSessions({
    root,
    spawn,
    bin: 'claude',
    agyBin: 'agy',
    home: path.join(top, 'home'),
    passport: () => Promise.resolve(PASSPORT),
    dir: path.join(root, 'pet'),
  });
  const send = (text, more = {}) => pet.send({ text, attach: ATTACH, ...more });
  return { root, pet, started, prompts, send };
}

const sentBy = (child) => child.written.map((line) => line.message.content[0].text);
const settingsIn = (argv) => JSON.parse(argv[argv.indexOf('--settings') + 1]);

describe('a plain chat', () => {
  it('starts Claude Code with no instructions, tools or rules of Delamain', async () => {
    const { started, send } = open();
    await send('Why?', { plain: true });
    const [{ argv }] = started;
    assert.equal(argv.includes('--append-system-prompt'), false);
    assert.equal(argv.includes('--mcp-config'), false);
    assert.deepEqual(settingsIn(argv).permissions, { allow: [], deny: [] });
  });

  it('sends the words alone: no page, no passport, no other chat', async () => {
    const { pet, started, send } = open();
    await send('A chat with Delamain');
    const { id } = await send('Why?', { plain: true });
    assert.deepEqual(sentBy(started[1]), ['Why?']);
    const { changed } = await pet.view({ id, wait: 0 });
    assert.deepEqual(changed[0][1].attach, [], 'the bubble claims no page either');
  });

  it('sends what the owner attached, and a skill as the owner typed it', async () => {
    const { started, send } = open();
    const uploads = checkUploads([
      { name: 'log.txt', type: 'text/plain', data: Buffer.from('boom').toString('base64') },
    ]);
    const { id } = await send('Read it', { plain: true, uploads, mentions: ['a.md'] });
    const [first] = sentBy(started[0]);
    assert.match(first, /boom/u);
    assert.match(first, /a\.md/u);
    assert.ok(first.endsWith('Read it'));
    await send('the diff', { id, skill: 'code-review' });
    assert.equal(sentBy(started[0])[1], '/code-review the diff');
  });

  it('starts Antigravity with no server and no instructions, still behind its guard', async () => {
    const { started, prompts, send } = open();
    await send('Where?', { plain: true, settings: { provider: 'antigravity' } });
    await sleep(50);
    assert.deepEqual(prompts[0].opened.mcpServers, []);
    assert.equal(Object.hasOwn(prompts[0].opened, '_meta'), false);
    assert.equal(prompts[0].text, 'Where?');
    assert.ok(started[0].argv.includes('--add-dir'));
  });

  it('stays plain after a restart, and when it moves to the other provider', async () => {
    const { root, pet, started, send } = open();
    const { id } = await send('Why?', { plain: true });
    started[0].feed({ type: 'result', subtype: 'success', result: 'Because.' });
    await sleep(30);
    const again = open(root);
    assert.equal(again.pet.list().find((row) => row.id === id).plain, true);
    await again.send('And now?', { id });
    assert.equal(again.started[0].argv.includes('--mcp-config'), false);
    const moved = pet.moveTo({ id, settings: { provider: 'antigravity' } });
    assert.equal(pet.list().find((row) => row.id === moved.id).plain, true);
    assert.equal(JSON.parse(readFileSync(path.join(root, 'pet', `${moved.id}.json`), 'utf8')).plain, true);
  });

  it('leaves a chat with Delamain as it was', async () => {
    const { started, send } = open();
    await send('Why?');
    const [{ argv }] = started;
    assert.ok(argv.includes('--append-system-prompt'));
    assert.ok(argv.includes('--mcp-config'));
    assert.ok(settingsIn(argv).permissions.allow.includes('Bash(npm test:*)'));
    assert.match(sentBy(started[0])[0], /About: A passport/u);
    assert.match(sentBy(started[0])[0], /THE OWNER IS ON: Health: Tests/u);
  });
});

describe('the rules file of a provider', () => {
  it('is named only when the repo has it', () => {
    const root = path.join(top, 'rules');
    mkdirSync(root);
    writeFileSync(path.join(root, 'CLAUDE.md'), '# Rules');
    assert.equal(rulesOf(root, 'claude'), 'CLAUDE.md');
    assert.equal(rulesOf(root, 'antigravity'), null);
  });
});
