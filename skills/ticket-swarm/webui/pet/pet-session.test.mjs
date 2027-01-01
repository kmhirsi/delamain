import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { after, describe, it } from 'node:test';
import { attacksOf } from '../codebase/webui-codebase-attacks.mjs';
import { checkMentions, checkPastes, checkUploads } from './pet-input.mjs';
import { checkAttach, inRoot, petMessage, readFiles } from './pet-prompt.mjs';
import { answerLine, petArgs, petSessions } from './pet-session.mjs';
import { notesOf } from '../../health/index.mjs';

const root = mkdtempSync(path.join(tmpdir(), 'pet-'));
writeFileSync(path.join(root, 'a.md'), '# A');
after(() => rmSync(root, { recursive: true, force: true }));

function fakeSpawn() {
  const calls = [];
  const spawn = (bin, argv) => {
    const child = new EventEmitter();
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.written = [];
    child.stdin.on('data', (d) =>
      child.written.push(
        ...String(d)
          .trim()
          .split('\n')
          .map((l) => JSON.parse(l)),
      ),
    );
    child.kill = () => {};
    child.feed = (event) => child.stdout.write(`${JSON.stringify(event)}\n`);
    calls.push({ bin, argv, child });
    return child;
  };
  return { spawn, calls };
}

function answerAgy(child) {
  for (const { id, method } of child.written) {
    child.feed({ jsonrpc: '2.0', id, result: method === 'session/new' ? { sessionId: 's1' } : {} });
  }
  child.stdin.on('data', (data) => {
    for (const line of String(data).trim().split('\n')) {
      const { id, method } = JSON.parse(line);
      child.feed({ jsonrpc: '2.0', id, result: method === 'session/new' ? { sessionId: 's1' } : {} });
    }
  });
}

const tick = () => new Promise((r) => setTimeout(r, 10));
const b64 = (text) => Buffer.from(text).toString('base64');
const sessions = (spawn, more = {}) =>
  petSessions({
    root,
    spawn,
    bin: 'claude',
    passport: () => Promise.reject(new Error('none')),
    dir: path.join(root, 'pet'),
    ...more,
  });

describe('the pet session, edits', () => {
  it('tells the server after the agent changed a file, once per edit and not for a read', async () => {
    const { spawn, calls } = fakeSpawn();
    let edits = 0;
    const pet = petSessions({
      root,
      spawn,
      bin: 'claude',
      passport: () => Promise.reject(new Error('none')),
      dir: path.join(root, 'pet-edits'),
      onEdit: () => {
        edits += 1;
      },
    });
    await pet.send({ id: null, text: 'Update the map', attach: checkAttach({}), settings: {} });
    const { child } = calls[0];
    child.feed({
      type: 'assistant',
      message: { id: 'a', content: [{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: 'a.md' } }] },
    });
    child.feed({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: '# A' }] } });
    await tick();
    assert.equal(edits, 0);
    child.feed({
      type: 'assistant',
      message: {
        id: 'b',
        content: [
          { type: 'tool_use', id: 't2', name: 'Edit', input: { file_path: 'a.md', old_string: 'A', new_string: 'B' } },
        ],
      },
    });
    child.feed({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't2', content: 'ok' }] } });
    child.feed({ type: 'result', total_cost_usd: 0.01 });
    await tick();
    assert.equal(edits, 1);
  });
});

const PROPOSE = 'mcp__swarm-home__propose';

function draftRepo() {
  const made = mkdtempSync(path.join(tmpdir(), 'pet-draft-'));
  mkdirSync(path.join(made, 'src'));
  mkdirSync(path.join(made, '.git'));
  writeFileSync(path.join(made, 'src', 'app.css'), ':root {\n  --accent: #06c;\n}\n');
  return made;
}

async function until(test, left = 200) {
  if (left > 0 && !(await test())) {
    await tick();
    await until(test, left - 1);
  }
}

async function startDrafting(made, more = {}) {
  const { spawn, calls } = fakeSpawn();
  const pet = petSessions({
    root: made,
    spawn,
    bin: 'claude',
    passport: () => Promise.reject(new Error('none')),
    dir: path.join(made, 'pet'),
    ...more,
  });
  const { id } = await pet.send({ id: null, text: 'A warmer accent', attach: checkAttach({}), settings: {} });
  const cards = async () =>
    (await pet.view({ id, since: -1 })).changed.map(([, item]) => item).filter((item) => item.kind === 'proposed');
  return { pet, id, child: calls[0].child, cards };
}

const propose = (id, to) => ({
  type: 'assistant',
  message: {
    id: `m-${id}`,
    content: [
      {
        type: 'tool_use',
        id,
        name: PROPOSE,
        input: {
          view: 'ui',
          title: `Accent ${to}`,
          files: [{ path: 'src/app.css', edits: [{ old: '#06c', new: to }] }],
        },
      },
    ],
  },
});

describe('the pet session, audits', () => {
  it('keeps the audit an agent hands in, shows it in the chat, and says why it refuses one', async () => {
    const made = draftRepo();
    mkdirSync(path.join(made, 'docs', 'agents'), { recursive: true });
    const way = { file: 'src/app.css', line: 2, text: '--accent: #06c;' };
    const side = { id: 'x', title: 'Paints it', from: 'a', to: 'b', state: 'open', in: [way], why: 'So.' };
    writeFileSync(
      path.join(made, 'docs', 'agents', 'threat-model.json'),
      JSON.stringify({ actors: [{ id: 'a', name: 'A' }], assets: [{ id: 'b', name: 'B' }], threats: [side] }),
    );
    let edits = 0;
    const { pet, id, child } = await startDrafting(made, { onEdit: () => (edits += 1) });
    const hand = (use, input) =>
      child.feed({
        type: 'assistant',
        message: {
          id: `m-${use}`,
          content: [{ type: 'tool_use', id: use, name: 'mcp__swarm-home__report_audit', input }],
        },
      });
    hand('t1', { threat: 'x', findings: [], held: [], read: ['src/app.css'] });
    hand('t2', { threat: 'gone', findings: [], held: [], read: [] });
    const cards = (await pet.view({ id, since: -1 })).changed
      .map(([, item]) => item)
      .filter((item) => item.kind === 'audited');
    assert.deepEqual(
      cards.map((one) => [one.state, one.title, one.found]),
      [
        ['taken', 'Paints it', 0],
        ['failed', undefined, undefined],
      ],
    );
    assert.match(cards[1].error, /id of a threat/u);
    assert.equal(edits, 1);
    pet.close();
  });
});

describe('the pet session, design notes', () => {
  it('keeps the notes an agent hands in, says how many the code does not hold, and refuses a call with no list', async () => {
    const made = draftRepo();
    const { pet, id, child } = await startDrafting(made);
    const hand = (use, input) =>
      child.feed({
        type: 'assistant',
        message: {
          id: `m-${use}`,
          content: [{ type: 'tool_use', id: use, name: 'mcp__swarm-home__report_design_notes', input }],
        },
      });
    const note = { title: 'The colour is written twice.', cost: 'One stays old.', fix: 'Share it.', smell: 'Shallow' };
    const real = { path: 'src/app.css', line: 2, quote: '--accent: #06c;' };
    hand('t1', {
      notes: [
        { ...note, places: [real] },
        { ...note, places: [{ ...real, quote: 'gone' }] },
      ],
    });
    hand('t2', {});
    const cards = (await pet.view({ id, since: -1 })).changed
      .map(([, item]) => item)
      .filter((item) => item.kind === 'noted');
    assert.deepEqual(
      cards.map((one) => [one.state, one.found, one.dropped]),
      [
        ['taken', 1, 1],
        ['failed', undefined, undefined],
      ],
    );
    assert.deepEqual(
      notesOf(made).map((one) => one.title),
      ['The colour is written twice.'],
    );
    pet.close();
  });
});

describe('the pet session, a command for Run app', () => {
  it('shows the command an agent offers, keeps what the owner chose, and drops a call with no command', async () => {
    const made = draftRepo();
    const { pet, id, child } = await startDrafting(made);
    const hand = (use, input) =>
      child.feed({
        type: 'assistant',
        message: {
          id: `m-${use}`,
          content: [{ type: 'tool_use', id: use, name: 'mcp__swarm-home__offer_run_app', input }],
        },
      });
    hand('t1', { name: 'Site', command: 'npm run dev', address: 'localhost:5173' });
    hand('t2', { name: 'Broken' });
    const cards = async () =>
      (await pet.view({ id, since: -1 })).changed.map(([, item]) => item).filter(({ kind }) => kind === 'offered');
    const [card, ...rest] = await cards();
    assert.deepEqual([card.app.command, card.state, rest.length], ['npm run dev', 'open', 0]);
    pet.offer({ id, item: card.id, state: 'added' });
    assert.equal((await cards())[0].state, 'added');
    assert.throws(() => pet.offer({ id, item: 'gone', state: 'added' }), /gone/u);
    pet.close();
  });
});

describe('the pet session, attacks', () => {
  it('keeps the attack an agent hands in for the owner, runs nothing, and says why it refuses one', async () => {
    const made = draftRepo();
    mkdirSync(path.join(made, 'docs', 'agents'), { recursive: true });
    writeFileSync(path.join(made, 'lock.py'), 'def lock():\n');
    const place = { file: 'lock.py', line: 1, text: 'def lock():' };
    const held = { id: 'x', title: 'Walks in', from: 'a', to: 'b', state: 'guarded', in: [place], guard: place };
    writeFileSync(
      path.join(made, 'docs', 'agents', 'threat-model.json'),
      JSON.stringify({
        actors: [{ id: 'a', name: 'A' }],
        assets: [{ id: 'b', name: 'B' }],
        threats: [{ ...held, why: 'So.' }],
      }),
    );
    const { pet, id, child } = await startDrafting(made);
    const attack = 'import lock\nprint("HOLDS", 5)\nprint("BROKEN")\n';
    const hand = (use, input) =>
      child.feed({
        type: 'assistant',
        message: {
          id: `m-${use}`,
          content: [{ type: 'tool_use', id: use, name: 'mcp__swarm-home__report_attack', input }],
        },
      });
    hand('t1', { threat: 'x', attack, rule: 'It locks.', varies: 'Keys.', misses: 'Windows.' });
    hand('t2', { threat: 'x', attack, rule: '', varies: '', misses: '' });
    const cards = (await pet.view({ id, since: -1 })).changed
      .map(([, item]) => item)
      .filter((item) => item.kind === 'attacked');
    assert.deepEqual(
      cards.map((one) => [one.threat, one.state, one.title]),
      [
        ['x', 'taken', 'Walks in'],
        ['x', 'failed', undefined],
      ],
    );
    assert.deepEqual([attacksOf(made).x.state, attacksOf(made).x.attack], ['asks', attack]);
    pet.close();
  });
});

describe('the pet session, drafts', () => {
  it('makes the draft the agent proposes, in the chat, and writes it only when the owner accepts', async () => {
    const made = draftRepo();
    let edits = 0;
    const { pet, id, child, cards } = await startDrafting(made, { onEdit: () => (edits += 1) });
    child.feed(propose('toolu_1', '#c60'));
    await until(async () => (await cards())[0]?.state === 'open');
    const [card] = await cards();
    assert.deepEqual([card.id, card.view, card.title, card.state], ['toolu_1', 'ui', 'Accent #c60', 'open']);
    assert.ok(card.files[0].edit.hunks[0].lines.includes('+  --accent: #c60;'));
    assert.deepEqual(card.facts, [{ tone: 'blue', text: '1 token changes' }]);
    assert.equal(readFileSync(path.join(made, 'src', 'app.css'), 'utf8'), ':root {\n  --accent: #06c;\n}\n');
    assert.deepEqual(
      pet.drafts.open().map((draft) => [draft.id, draft.thread, draft.view]),
      [['toolu_1', id, 'ui']],
    );
    assert.deepEqual((await pet.drafts.full({ id: 'toolu_1' })).preview.tokens, [
      { name: 'accent', where: ':root', before: '#06c', after: '#c60' },
    ]);
    assert.equal(edits, 0);

    const accepted = await pet.drafts.accept({ id: 'toolu_1' });
    assert.equal(accepted.ok, true);
    assert.equal(accepted.patch.state, 'accepted', 'the page learns the new state with the answer');
    assert.deepEqual(Object.keys(accepted.patch), ['state', 'commit']);
    assert.equal(readFileSync(path.join(made, 'src', 'app.css'), 'utf8'), ':root {\n  --accent: #c60;\n}\n');
    assert.equal((await cards())[0].state, 'accepted');
    assert.equal(edits, 1);
    await assert.rejects(pet.drafts.accept({ id: 'toolu_1' }), { status: 409 });

    child.feed({ type: 'result', total_cost_usd: 0.01 });
    await tick();
    await pet.send({ id, text: 'And the gap?', attach: checkAttach({}), settings: {} });
    await tick();
    const sent = child.written.at(-1).message.content[0].text;
    assert.match(sent, /YOUR DRAFTS:\nThe owner accepted the draft "Accent #c60": src\/app\.css is written/u);
    pet.close();
  });

  it('replaces the open draft of a view with the next one, and drops a discarded one', async () => {
    const made = draftRepo();
    const { pet, child, cards } = await startDrafting(made);
    child.feed(propose('toolu_1', '#c60'));
    await until(async () => (await cards())[0]?.state === 'open');
    child.feed(propose('toolu_2', '#a40'));
    await until(async () => (await cards())[1]?.state === 'open');
    assert.deepEqual(
      (await cards()).map((card) => card.state),
      ['replaced', 'open'],
    );
    assert.deepEqual(await pet.drafts.discard({ id: 'toolu_2' }), {
      ok: true,
      patch: { state: 'discarded', commit: null },
    });
    assert.equal((await cards())[1].state, 'discarded');
    assert.equal(readFileSync(path.join(made, 'src', 'app.css'), 'utf8'), ':root {\n  --accent: #06c;\n}\n');
    child.feed(propose('toolu_3', '#06c'));
    await until(async () => (await cards())[2]?.state === 'failed');
    assert.match((await cards())[2].error, /the draft changes nothing/u);
    pet.close();
  });
});

describe('the pet session', () => {
  it('starts one live claude, sends the message with the view and files, and reads the answer', async () => {
    const { spawn, calls } = fakeSpawn();
    const pet = sessions(spawn);
    const attach = checkAttach({
      view: 'codebase',
      title: 'Architecture · docs',
      lines: ['3 files'],
      files: ['a.md', '../x'],
    });
    const { id } = await pet.send({ id: null, text: 'What is this?', attach, settings: { model: 'haiku' } });
    assert.equal(calls.length, 1);
    const { argv, child } = calls[0];
    assert.equal(argv[argv.indexOf('--model') + 1], 'haiku');
    assert.equal(argv[argv.indexOf('--permission-prompt-tool') + 1], 'stdio');
    await tick();
    const sent = child.written[0].message.content[0].text;
    assert.match(sent, /THE OWNER IS ON: Architecture · docs/u);
    assert.match(sent, /--- a\.md ---\n# A/u);
    assert.doesNotMatch(sent, /\.\.\/x/u);
    child.feed({ type: 'assistant', message: { id: 'm', content: [{ type: 'text', text: 'A doc.' }] } });
    child.feed({ type: 'result', total_cost_usd: 0.01 });
    await tick();
    const spent = readFileSync(path.join(root, '.claude', 'swarm', 'usage.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l))
      .filter((r) => r.role === 'delamain');
    assert.equal(spent.at(-1).costUsd, 0.01);
    assert.equal(spent.at(-1).provider, 'claude');
    const seen = await pet.view({ id, since: -1 });
    assert.deepEqual(
      seen.changed.map(([at, item]) => [at, item.kind]),
      [
        [0, 'you'],
        [1, 'say'],
      ],
    );
    assert.deepEqual(
      seen.changed[0][1].attach.map((a) => a.kind),
      ['view', 'files'],
    );
    assert.equal(seen.total, 2);
    assert.deepEqual((await pet.view({ id, since: seen.seq, wait: 0 })).changed, []);
    assert.equal(seen.settings.provider, 'claude');
    assert.equal(seen.meta.busy, false);
    assert.equal(pet.list()[0].id, id);
    pet.close();
  });

  it('lists a chat as soon as its first message is in, as busy while the agent works', async () => {
    const { spawn, calls } = fakeSpawn();
    const pet = petSessions({
      root,
      spawn,
      bin: 'claude',
      passport: () => Promise.reject(new Error('none')),
      dir: path.join(root, 'pet-listed'),
    });
    const { id } = await pet.send({ id: null, text: 'hello', attach: checkAttach({}), settings: {} });
    assert.deepEqual(
      pet.list().map((entry) => [entry.id, entry.busy]),
      [[id, true]],
    );
    calls[0].child.feed({ type: 'result', total_cost_usd: 0.01 });
    await tick();
    assert.equal(pet.list()[0].busy, false);
    pet.close();
  });

  it('runs chats side by side, says where each stands, and tells each one about the others', async () => {
    const { spawn, calls } = fakeSpawn();
    const pet = petSessions({
      root,
      spawn,
      bin: 'claude',
      passport: () => Promise.reject(new Error('none')),
      dir: path.join(root, 'pet-side'),
    });
    const ask = (text) => pet.send({ id: null, text, attach: checkAttach({}), settings: {} });
    const standing = () => Object.fromEntries(pet.list().map(({ title, at }) => [title, at]));
    await ask('Map the codebase');
    calls[0].child.feed({
      type: 'assistant',
      message: { id: 'm', content: [{ type: 'text', text: 'Half of the parts are named.' }] },
    });
    await tick();
    await ask('Is the mapping done?');
    assert.equal(calls.length, 2, 'the first chat goes on in its own process');
    assert.deepEqual(standing(), { 'Map the codebase': 'work', 'Is the mapping done?': 'work' });
    const sent = calls[1].child.written[0].message.content[0].text;
    assert.match(sent, /- "Map the codebase": at work now\. It said last: Half of the parts are named\./u);
    assert.doesNotMatch(calls[0].child.written[0].message.content[0].text, /THE OTHER CHATS/u);

    calls[0].child.feed({
      type: 'control_request',
      request_id: 'r1',
      request: { subtype: 'can_use_tool', tool_name: 'Write', input: { file_path: 'b' } },
    });
    calls[1].child.feed({ type: 'result', total_cost_usd: 0.01 });
    await tick();
    assert.deepEqual(standing(), { 'Map the codebase': 'need', 'Is the mapping done?': 'done' });
    pet.close();
  });

  it('answers an approval on stdin, and sends a second message to the working agent as steering', async () => {
    const { spawn, calls } = fakeSpawn();
    const pet = sessions(spawn);
    const { id } = await pet.send({ id: null, text: 'Write it', attach: checkAttach({}), settings: {} });
    const { child } = calls[0];
    child.feed({
      type: 'control_request',
      request_id: 'r1',
      request: {
        subtype: 'can_use_tool',
        tool_name: 'Write',
        input: { file_path: 'b' },
        permission_suggestions: [{ type: 'setMode' }],
      },
    });
    await tick();
    await pet.send({ id, text: 'not that file', attach: checkAttach({}) });
    await tick();
    assert.equal(calls.length, 1);
    assert.match(child.written.at(-1).message.content[0].text, /MESSAGE OF THE OWNER:\nnot that file$/u);
    const steered = await pet.view({ id, since: -1 });
    assert.equal(steered.changed.at(-1)[1].steer, true);
    pet.answer({ id, ask: 'r1', choice: 'always' });
    await tick();
    const reply = child.written.at(-1).response;
    assert.equal(reply.request_id, 'r1');
    assert.deepEqual(reply.response.updatedPermissions, [{ type: 'setMode' }]);
    assert.throws(() => pet.answer({ id, ask: 'r1', choice: 'yes' }), { status: 409 });
    pet.close();
  });

  it('wakes a waiting reader when the thread changes', async () => {
    const { spawn, calls } = fakeSpawn();
    const pet = sessions(spawn);
    const { id } = await pet.send({ id: null, text: 'hi', attach: checkAttach({}), settings: {} });
    const now = await pet.view({ id, since: -1 });
    const waiting = pet.view({ id, since: now.seq, wait: 2000 });
    calls[0].child.feed({ type: 'result', total_cost_usd: 0 });
    const woke = await waiting;
    assert.equal(woke.meta.busy, false);
    pet.close();
  });

  it('restarts with resume on an effort change, and switches the model in place', async () => {
    const { spawn, calls } = fakeSpawn();
    const pet = sessions(spawn);
    const { id } = await pet.send({ id: null, text: 'hi', attach: checkAttach({}), settings: {} });
    calls[0].child.feed({ type: 'system', subtype: 'init', session_id: 's-1' });
    calls[0].child.feed({ type: 'result', total_cost_usd: 0 });
    await tick();
    pet.set({ id, model: 'opus' });
    await tick();
    assert.equal(calls[0].child.written.at(-1).request.subtype, 'set_model');
    pet.set({ id, effort: 'high' });
    await pet.send({ id, text: 'again', attach: checkAttach({}) });
    assert.equal(calls.length, 2);
    const argv = calls[1].argv;
    assert.equal(argv[argv.indexOf('--resume') + 1], 's-1');
    assert.equal(argv[argv.indexOf('--effort') + 1], 'high');
    assert.equal(argv[argv.indexOf('--model') + 1], 'opus');
    pet.close();
  });
});

describe('the pet session, what a message can carry', () => {
  it('runs a skill as a command, with the context after it', async () => {
    const { spawn, calls } = fakeSpawn();
    const pet = sessions(spawn);
    const attach = checkAttach({ title: 'Health' });
    const { id } = await pet.send({ id: null, text: 'the login', attach, settings: {}, skill: 'tdd' });
    await tick();
    const sent = calls[0].child.written[0].message.content[0].text;
    assert.match(sent, /^\/tdd the login\n\nCONTEXT FROM THE WEB UI:\n\nTHE OWNER IS ON: Health$/u);
    const seen = await pet.view({ id });
    assert.deepEqual(seen.changed[0][1].attach.at(-1), { kind: 'skill', label: '/tdd' });
    pet.close();
  });

  it('sends a picture and a PDF as blocks, a text file and a paste in the text, and keeps the files', async () => {
    const { spawn, calls } = fakeSpawn();
    const pet = sessions(spawn);
    const uploads = checkUploads([
      { name: 'shot.png', type: 'image/png', data: b64('png-bytes') },
      { name: 'spec.pdf', type: 'application/pdf', data: b64('%PDF-1.4') },
      { name: 'notes.txt', type: 'text/plain', data: b64('line one\nline two') },
    ]);
    const pastes = checkPastes([{ text: 'a\nb\nc' }]);
    const mentions = checkMentions(root, ['a.md', '../out']);
    const { id } = await pet.send({ id: null, text: 'Look', attach: checkAttach({}), uploads, pastes, mentions });
    await tick();
    const { content } = calls[0].child.written[0].message;
    assert.deepEqual(
      content.map((block) => [block.type, block.source?.media_type ?? null]),
      [
        ['text', null],
        ['image', 'image/png'],
        ['document', 'application/pdf'],
      ],
    );
    assert.match(content[0].text, /FILE FROM THE OWNER: notes\.txt\n```\nline one\nline two\n```/u);
    assert.match(content[0].text, /PASTED TEXT FROM THE OWNER: Pasted text 1\n```\na\nb\nc\n```/u);
    assert.match(content[0].text, /THE OWNER ATTACHED: shot\.png, spec\.pdf/u);
    assert.match(content[0].text, /FILES THE OWNER POINTS AT \(read them\): a\.md\n/u);
    const labels = (await pet.view({ id })).changed[0][1].attach;
    assert.deepEqual(
      labels.map((label) => label.kind),
      ['image', 'file', 'file', 'paste', 'mention'],
    );
    assert.equal(labels.at(-2).label, '3 pasted lines');
    const stored = decodeURIComponent(labels[0].src.split('name=')[1]);
    assert.equal(readFileSync(path.join(root, 'pet', 'uploads', id, stored), 'utf8'), 'png-bytes');
    pet.close();
  });

  it('shows the exact text before it is sent, part by part', async () => {
    const pet = sessions(fakeSpawn().spawn);
    const attach = checkAttach({ title: 'UI', lines: ['12 rules'], files: ['a.md'] });
    const seen = await pet.preview({ id: null, text: 'Hi', attach, settings: {} });
    assert.deepEqual(
      seen.parts.map((part) => part.label),
      ['The page you are on', 'What the page shows', 'Files of the page', 'Your message'],
    );
    assert.equal(seen.chars, seen.text.length);
    assert.match(seen.text, /MESSAGE OF THE OWNER:\nHi$/u);
  });
});

describe('the pet session, tasks and providers', () => {
  it('stops a background task with a control request', async () => {
    const { spawn, calls } = fakeSpawn();
    const pet = sessions(spawn);
    const { id } = await pet.send({ id: null, text: 'run it', attach: checkAttach({}), settings: {} });
    const { child } = calls[0];
    child.feed({ type: 'system', subtype: 'task_started', task_id: 'k1', task_type: 'local_bash', description: 'dev' });
    child.feed({ type: 'result', total_cost_usd: 0 });
    await tick();
    pet.stopTask({ id, task: 'k1' });
    await tick();
    assert.deepEqual(child.written.at(-1).request, { subtype: 'stop_task', task_id: 'k1' });
    assert.equal((await pet.view({ id })).meta.tasks[0].state, 'stopping');
    assert.throws(() => pet.stopTask({ id, task: 'k1' }), { status: 409 });
    pet.close();
  });

  it('reads the output of a background command while it runs, from the file the agent named', async () => {
    const { spawn, calls } = fakeSpawn();
    const pet = sessions(spawn);
    const out = path.join(root, 'k2.output');
    writeFileSync(out, 'listening on 3000\n');
    const { id } = await pet.send({ id: null, text: 'run it', attach: checkAttach({}), settings: {} });
    const { child } = calls[0];
    child.feed({
      type: 'assistant',
      message: { id: 'a', content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'npm run dev' } }] },
    });
    child.feed({
      type: 'user',
      message: {
        content: [
          {
            type: 'tool_result',
            tool_use_id: 't1',
            content: `Command running in background with ID: k2. Output is being written to: ${out}`,
          },
        ],
      },
      tool_use_result: { stdout: '', stderr: '', backgroundTaskId: 'k2' },
    });
    await tick();
    await assert.rejects(pet.taskOutput({ id, task: 'k2' }), { status: 404 });
    child.feed({
      type: 'system',
      subtype: 'task_started',
      task_id: 'k2',
      task_type: 'local_bash',
      description: 'dev',
      tool_use_id: 't1',
    });
    await tick();
    const running = await pet.taskOutput({ id, task: 'k2' });
    assert.equal(running.state, 'run');
    assert.equal(running.text, 'listening on 3000\n');
    pet.close();
  });

  it('keeps the process of a chat while a background command runs, and ends it after', async () => {
    const { spawn, calls } = fakeSpawn();
    const pet = petSessions({
      root,
      spawn,
      bin: 'claude',
      idleMs: 30,
      passport: () => Promise.reject(new Error('none')),
      dir: path.join(root, 'pet-idle'),
    });
    await pet.send({ id: null, text: 'Start it', attach: checkAttach({}), settings: {} });
    const { child } = calls[0];
    const task = { type: 'system', task_id: 'k1', task_type: 'local_bash', description: 'dev' };
    child.feed({ ...task, subtype: 'task_started' });
    child.feed({ type: 'result', total_cost_usd: 0 });
    await new Promise((r) => setTimeout(r, 90));
    assert.equal(child.stdin.writableEnded, false);
    child.feed({ ...task, subtype: 'task_notification', status: 'completed' });
    await new Promise((r) => setTimeout(r, 90));
    assert.equal(child.stdin.writableEnded, true);
    pet.close();
  });

  it('moves to another provider in a new chat that starts with a summary of the old one', async () => {
    const { spawn, calls } = fakeSpawn();
    const pet = petSessions({
      root,
      spawn,
      bin: 'claude',
      agyBin: 'agy',
      passport: () => Promise.reject(new Error('none')),
      dir: path.join(root, 'pet-move'),
    });
    const { id } = await pet.send({ id: null, text: 'Rename the map', attach: checkAttach({}), settings: {} });
    calls[0].child.feed({ type: 'assistant', message: { id: 'm', content: [{ type: 'text', text: 'Renamed.' }] } });
    await tick();
    assert.throws(() => pet.moveTo({ id, settings: { provider: 'antigravity' } }), { status: 409 });
    calls[0].child.feed({ type: 'result', total_cost_usd: 0 });
    await tick();
    const moved = pet.moveTo({ id, settings: { provider: 'antigravity' } });
    assert.notEqual(moved.id, id);
    const fresh = await pet.view({ id: moved.id });
    assert.equal(fresh.settings.provider, 'antigravity');
    assert.match(fresh.changed[0][1].text, /^A new chat with Antigravity\./u);
    await pet.send({ id: moved.id, text: 'Go on', attach: checkAttach({}) });
    await tick();
    assert.deepEqual([calls[1].bin, calls[1].argv[0]], ['agy', 'acp']);
    answerAgy(calls[1].child);
    await tick();
    const sent = calls[1].child.written.find((line) => line.method === 'session/prompt').params.prompt[0].text;
    assert.match(sent, /A SUMMARY OF THE CHAT BEFORE THIS ONE:\nThe owner talked with Claude Code before/u);
    assert.match(sent, /OWNER: Rename the map\nAGENT: Renamed\./u);
    assert.deepEqual(
      pet.list().map((entry) => entry.provider),
      ['antigravity', 'claude'],
    );
    pet.close();
  });
});

describe('the pet prompt', () => {
  it('keeps files inside the repo', async () => {
    assert.equal(inRoot(root, '../etc'), null);
    assert.equal(inRoot(root, 'a.md').rel, 'a.md');
    const files = await readFiles(root, ['a.md', 'missing.md']);
    assert.deepEqual(files, { read: [{ path: 'a.md', text: '# A', cut: false }], listed: [] });
  });

  it('puts the message last', () => {
    const text = petMessage({ text: 'Hi', attach: checkAttach({ title: 'UI' }) });
    assert.equal(text, 'THE OWNER IS ON: UI\n\nMESSAGE OF THE OWNER:\nHi');
  });

  it('allows its own tools and resumes a known session', () => {
    const argv = petArgs({
      settings: { model: 'sonnet', effort: 'low', mode: 'plan' },
      session: 's',
      allow: ['Bash(ls)'],
    });
    assert.deepEqual(JSON.parse(argv[argv.indexOf('--settings') + 1]).permissions.deny, [
      'Edit(docs/agents/threat-model.json)',
    ]);
    assert.deepEqual(JSON.parse(argv[argv.indexOf('--settings') + 1]).permissions.allow, [
      'Bash(ls)',
      'mcp__swarm-home__show',
      'mcp__swarm-home__propose',
      'mcp__swarm-home__report_audit',
      'mcp__swarm-home__report_attack',
      'mcp__swarm-home__report_design_notes',
      'mcp__swarm-home__offer_run_app',
      'mcp__swarm-home__look',
      'mcp__swarm-home__go',
      'mcp__swarm-home__do',
      'mcp__swarm-home__plan_feature',
      'mcp__swarm-home__findings',
      'mcp__swarm-home__accept_findings',
      'mcp__swarm-home__reopen_findings',
    ]);
    assert.equal(argv[argv.indexOf('--resume') + 1], 's');
  });

  it('denies with a reason', () => {
    const line = JSON.parse(answerLine('r', 'no', { input: {}, suggestions: [] }));
    assert.equal(line.response.response.behavior, 'deny');
  });
});

describe('the pet session, questions', () => {
  it('says which chats wait for the owner, and tells at each change', async () => {
    let told = 0;
    const { pet, id, child } = await startDrafting(draftRepo(), { onAsks: () => (told += 1) });
    assert.deepEqual(pet.waiting(), []);
    const request = { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'npm test' } };
    child.feed({ type: 'control_request', request_id: 'r1', request });
    await tick();
    assert.deepEqual(
      pet.waiting().map((one) => [one.chat, one.ask, one.questions, one.at > 0]),
      [[id, 'r1', null, true]],
    );
    assert.equal(told, 1);
    pet.answer({ id, ask: 'r1', choice: 'yes' });
    assert.deepEqual([pet.waiting(), told], [[], 2]);
  });

  it('shows a question of the agent whole, refuses a bare yes, and sends the answer back', async () => {
    const made = draftRepo();
    const { pet, id, child } = await startDrafting(made);
    const input = {
      questions: [{ question: 'Keep them?', header: 'Copies', options: [{ label: 'Keep' }, { label: 'Drop' }] }],
    };
    child.feed({
      type: 'control_request',
      request_id: 'r1',
      request: { subtype: 'can_use_tool', tool_name: 'AskUserQuestion', tool_use_id: 't1', input },
    });
    const card = async () => (await pet.view({ id, since: -1 })).changed.at(-1)[1];
    const open = await card();
    assert.equal(open.detail, '');
    assert.equal(open.title, 'It wants to ask you: Copies');
    assert.deepEqual(
      open.questions[0].options.map((one) => one.label),
      ['Keep', 'Drop'],
    );
    assert.throws(() => pet.answer({ id, ask: 'r1', choice: 'yes' }), /Answer every question first/u);
    pet.answer({ id, ask: 'r1', choice: 'answered', answers: ['Drop'] });
    await tick();
    const sent = child.written.findLast((one) => one.type === 'control_response');
    assert.deepEqual(sent.response.response, {
      behavior: 'allow',
      updatedInput: { ...input, answers: { 'Keep them?': 'Drop' } },
    });
    const told = await card();
    assert.deepEqual([told.state, told.answers], ['answered', ['Drop']]);
    pet.close();
  });
});

const say = (pet, id, text, skill = null) =>
  pet.send({ id, text, skill, attach: checkAttach({}), settings: { model: 'sonnet' } });

const flagOf = ({ argv }) => (argv.includes('--autocompact') ? argv[argv.indexOf('--autocompact') + 1] : null);

describe('the pet session, commands', () => {
  it('sets the size of this chat alone: the next process gets it as a flag', async () => {
    const { spawn, calls } = fakeSpawn();
    const pet = sessions(spawn);
    const { id } = await say(pet, null, 'Hi');
    calls[0].child.feed({ type: 'system', subtype: 'init', session_id: 's9' });
    calls[0].child.feed({ type: 'result', total_cost_usd: 0.01 });
    await until(async () => !(await pet.view({ id, wait: 0 })).meta.busy);
    await say(pet, id, '120k', 'autocompact');
    const { settings, meta, changed } = await pet.view({ id, wait: 0 });
    assert.equal(settings.window, 120_000);
    assert.equal(meta.busy, false, 'no turn runs for a setting');
    assert.match(changed.at(-1)[1].text, /now made shorter at 120k/u);
    await say(pet, id, 'Go on');
    assert.equal(calls.length, 2);
    assert.equal(calls[0].argv.includes('--autocompact'), false);
    assert.equal(calls[1].argv[calls[1].argv.indexOf('--autocompact') + 1], '120000');
    assert.equal(calls[1].argv[calls[1].argv.indexOf('--resume') + 1], 's9');
  });

  it('uses the size set for every chat, until a chat has its own', async () => {
    const { spawn, calls } = fakeSpawn();
    let at = Date.now();
    const pet = sessions(spawn, { now: () => (at += 1) });
    const rest = async (id, n) => {
      calls[n].child.feed({ type: 'system', subtype: 'init', session_id: `s${n}` });
      calls[n].child.feed({ type: 'result', total_cost_usd: 0.01 });
      await until(async () => !(await pet.view({ id, wait: 0 })).meta.busy);
    };
    const { id } = await say(pet, null, 'Hi');
    await rest(id, 0);
    assert.equal(pet.setSize(100_000).size, 100_000);
    await say(pet, id, 'Go on');
    await rest(id, 1);
    await say(pet, id, '150k', 'autocompact');
    await say(pet, id, 'And now');
    await rest(id, 2);
    pet.setSize('auto');
    assert.equal((await pet.view({ id, wait: 0 })).settings.window, 'auto', 'every chat means this one too');
    await say(pet, id, 'And at the end');
    assert.deepEqual(calls.map(flagOf), [null, '100000', '150000', null]);
    assert.throws(() => pet.setSize(5), /from 100k/u);
    pet.setSize('auto');
  });

  it('says why a setting has to wait while the agent works', async () => {
    const { spawn } = fakeSpawn();
    const pet = sessions(spawn);
    const { id } = await say(pet, null, 'Hi');
    await say(pet, id, 'low', 'effort');
    const { settings, changed } = await pet.view({ id, wait: 0 });
    assert.equal(settings.effort, 'medium');
    assert.match(changed.at(-1)[1].text, /when the agent is done/u);
  });

  it('forgets the chat on clear, and tells the agent about the repo again', async () => {
    const { spawn, calls } = fakeSpawn();
    const pet = sessions(spawn);
    const { id } = await say(pet, null, 'Hi');
    const { child } = calls[0];
    child.feed({ type: 'result', total_cost_usd: 0.5 });
    await say(pet, id, '', 'clear');
    child.feed({ type: 'conversation_reset' });
    child.feed({ type: 'system', subtype: 'init', session_id: 'fresh' });
    child.feed({ type: 'result', total_cost_usd: 0 });
    child.feed({ type: 'result', total_cost_usd: 0.1 });
    await until(async () => (await pet.view({ id, wait: 0 })).meta.cost > 0.5);
    const { meta } = await pet.view({ id, wait: 0 });
    assert.ok(Math.abs(meta.cost - 0.6) < 1e-9, `the cost goes on from before: ${meta.cost}`);
    assert.equal(meta.session, 'fresh');
    assert.equal(meta.context.used, 0);
  });
});
