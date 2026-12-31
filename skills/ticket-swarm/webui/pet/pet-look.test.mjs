import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { aboutOf, fileFinder, fileView, optionsOf, rawFile, skillList, uploadFile } from './pet-look.mjs';
import { COMMANDS } from './pet-commands.mjs';
import { petRoutes } from './pet-routes.mjs';

const root = mkdtempSync(path.join(tmpdir(), 'pet-look-'));
const home = path.join(root, 'home');
const write = (file, text) => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
};
write('src/app.mjs', 'export const a = 1;\nexport const b = 2;\n');
write('logo.png', 'png');
write('blob.dat', 'a\0b');
write('.claude/skills/tdd/SKILL.md', '---\nname: tdd\ndescription: Test first.   Then code.\n---\n# TDD');
write(
  '.claude/skills/pr/SKILL.md',
  '---\nname: pr\ndescription: >\n  Write the body\n  of a pull request.\nother: x\n---\n',
);
write('.agents/skills/tdd/SKILL.md', '---\ndescription: The one for other agents.\n---\n');
write('.agents/skills/gem/SKILL.md', '---\ndescription: For Antigravity.\n---\n');
write('home/.claude/skills/mine/SKILL.md', '---\ndescription: "Quoted: yes"\n---\n');
write('home/.claude/skills/tdd/SKILL.md', '---\ndescription: The one of the user.\n---\n');
write('pet/uploads/t1/1-0-a.png', 'png');
after(() => rmSync(root, { recursive: true, force: true }));

describe('the skills a chat can use', () => {
  it('reads what a skill is for from its head', () => {
    assert.equal(aboutOf('---\ndescription: |\n  One.\n  Two.\n---'), 'One. Two.');
    assert.equal(aboutOf('# No head'), '');
    assert.equal(aboutOf(`---\ndescription: ${'x'.repeat(400)}\n---`).length, 180);
  });

  it('lists the skills of the repo, of the user and of the agent, the repo first when a name is twice', async () => {
    const skills = await skillList({ root, home, known: ['tdd', 'docs:pdf', 'init'] });
    assert.deepEqual(
      skills.map((skill) => [skill.name, skill.about, skill.from, skill.only]),
      [
        ['docs:pdf', '', 'a plugin', 'claude'],
        ['gem', 'For Antigravity.', 'this repo', 'antigravity'],
        ['init', '', 'Claude Code', 'claude'],
        ['mine', 'Quoted: yes', 'you', undefined],
        ['pr', 'Write the body of a pull request.', 'this repo', undefined],
        ['tdd', 'Test first. Then code.', 'this repo', undefined],
        ...COMMANDS.map(({ name, about, only }) => [name, about, 'built in', only]),
      ],
    );
  });

  it('says which providers are there, and why one is not', async () => {
    const finders = {
      claude: () => 'claude',
      antigravity: () => {
        throw new Error('agy CLI not found.');
      },
    };
    const modes = ['default', 'acceptEdits', 'plan', 'auto'];
    const { providers } = await optionsOf({ root, home, finders });
    assert.deepEqual(
      providers.map((p) => [p.id, p.ready, p.why, p.models.length, p.modes.map((m) => m.id)]),
      [
        ['claude', true, '', 3, modes],
        ['antigravity', false, 'agy CLI not found.', 3, modes],
      ],
    );
  });
});

describe('the files a chat can show', () => {
  it('shows a text file with its size, a picture by address, and says so for the rest', async () => {
    const text = await fileView(root, 'src/app.mjs');
    assert.deepEqual([text.kind, text.lines, text.path], ['text', 2, 'src/app.mjs']);
    assert.deepEqual(await fileView(root, path.join(root, 'logo.png')), {
      path: 'logo.png',
      size: 3,
      kind: 'image',
      src: '/pet/raw?path=logo.png',
    });
    assert.equal((await fileView(root, 'blob.dat')).kind, 'binary');
    await assert.rejects(fileView(root, '../outside.txt'), { status: 403 });
    await assert.rejects(fileView(root, 'src/gone.mjs'), { status: 404 });
  });

  it('reads the file of a worktree and not the same file of the checkout', async () => {
    write('src/total.mjs', 'export const total = 1;\n');
    write('.claude/worktrees/t5-merge/src/total.mjs', 'export const total = 2;\nexport const more = 3;\n');
    const view = await fileView(root, '.claude/worktrees/t5-merge/src/total.mjs');
    assert.equal(view.text, 'export const total = 2;\nexport const more = 3;\n');
    assert.equal(view.path, '.claude/worktrees/t5-merge/src/total.mjs');
    assert.equal((await fileView(root, 'src/total.mjs')).text, 'export const total = 1;\n');
  });

  it('says that a worktree went away, and never gives the file of the checkout in its place', async () => {
    await assert.rejects(fileView(root, '.claude/worktrees/t6-merge/src/app.mjs'), {
      status: 404,
      message: 'The worktree t6-merge is gone, so its version of this file cannot show.',
    });
    write('.claude/worktrees/t7-merge/README.md', '# App\n');
    await assert.rejects(fileView(root, '.claude/worktrees/t7-merge/src/app.mjs'), {
      status: 404,
      message: 'There is no such file. It may have been moved or deleted.',
    });
  });

  it('gives the first part of a text file over the limit, marked as cut, and ends it at a whole line', async () => {
    const line = `${'é'.repeat(49)}\n`;
    write('long.txt', line.repeat(12_000));
    const view = await fileView(root, 'long.txt');
    assert.deepEqual([view.kind, view.cut, view.size], ['text', true, 12_000 * 99]);
    assert.equal(view.text, line.repeat(Math.floor((1024 * 1024) / 99)));
    assert.equal(view.lines, Math.floor((1024 * 1024) / 99));
    assert.equal(Object.hasOwn(await fileView(root, 'src/app.mjs'), 'cut'), false);
  });

  it('cuts a file that is one long line between two letters, and still says so for a binary', async () => {
    write('one-line.txt', `a${'é'.repeat(600_000)}`);
    const view = await fileView(root, 'one-line.txt');
    assert.deepEqual([view.kind, view.cut, view.lines], ['text', true, 1]);
    assert.equal(view.text, `a${'é'.repeat(524_287)}`);
    write('large.bin', 'a\0'.repeat(600_000));
    assert.equal((await fileView(root, 'large.bin')).kind, 'binary');
  });

  it('gives the bytes of a picture only, and of an upload only from its own folder', async () => {
    assert.equal((await rawFile(root, 'logo.png')).type, 'image/png');
    await assert.rejects(rawFile(root, 'src/app.mjs'), { status: 404 });
    const dir = path.join(root, 'pet');
    assert.equal(String((await uploadFile(dir, 't1', '1-0-a.png')).data), 'png');
    assert.throws(() => uploadFile(dir, 't1', '../../../logo.png'), { status: 404 });
    assert.throws(() => uploadFile(dir, '../t1', '1-0-a.png'), { status: 404 });
  });

  it('finds files by name first, then by path, and reads the list once', async () => {
    let reads = 0;
    const list = () => {
      reads += 1;
      return ['docs/MAP.md', 'src/map.mjs', 'src/map-view.mjs', 'src/roadmap/index.mjs', 'README.md'];
    };
    const find = fileFinder({ root, list, now: () => 0 });
    assert.deepEqual((await find('map')).files, [
      'docs/MAP.md',
      'src/map.mjs',
      'src/map-view.mjs',
      'src/roadmap/index.mjs',
    ]);
    assert.deepEqual((await find('MAP.md')).files, ['docs/MAP.md']);
    assert.equal((await find('')).total, 5);
    assert.equal(reads, 1);
  });
});

describe('the routes of the chat', () => {
  const calls = [];
  const sessions = {
    dir: path.join(root, 'pet'),
    send: (message) => {
      calls.push(message);
      return { id: 'x' };
    },
    skills: () => ['tdd'],
    close: () => {},
  };
  const routes = petRoutes({ root, sessions, home });
  const server = createServer((req, res) => {
    if (!routes(req, res, new URL(req.url, 'http://x'))) {
      res.writeHead(404).end();
    }
  });
  const listening = new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  after(() => server.close());
  const base = async () => {
    await listening;
    return `http://127.0.0.1:${server.address().port}`;
  };
  const post = async (url, body) => {
    const origin = await base();
    return fetch(`${origin}${url}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin },
      body: JSON.stringify(body),
    });
  };

  it('takes a message with a skill, files and a paste, and checks each of them', async () => {
    const data = Buffer.from('hello').toString('base64');
    const res = await post('/pet/send', {
      text: '  Look  ',
      skill: 'tdd',
      settings: { provider: 'antigravity', model: 'gemini-4-neon', mode: 7 },
      uploads: [{ name: '../a.txt', data }],
      pastes: [{ text: 'p' }, { text: '   ' }],
      mentions: ['src/app.mjs', '../../etc/passwd'],
    });
    assert.deepEqual(await res.json(), { id: 'x' });
    const [message] = calls;
    assert.deepEqual(
      [message.text, message.skill, message.settings, message.uploads[0].name, message.pastes.length, message.mentions],
      ['Look', 'tdd', { provider: 'antigravity', model: 'gemini-4-neon' }, 'a.txt', 1, ['src/app.mjs']],
    );
    assert.equal((await post('/pet/send', { text: ' ' })).status, 400);
    assert.equal((await post('/pet/send', { text: '', uploads: [{ name: 'a.zip', data: 'UEsAAA==' }] })).status, 415);
  });

  it('answers the options, a file and a picture to the page, and nothing to another site', async () => {
    const origin = await base();
    const options = await (await fetch(`${origin}/pet/options`)).json();
    assert.equal(options.root, root);
    assert.ok(options.skills.some((skill) => skill.name === 'tdd' && skill.from === 'this repo'));
    const file = await (await fetch(`${origin}/pet/file?path=src/app.mjs`)).json();
    assert.equal(file.lines, 2);
    assert.equal((await fetch(`${origin}/pet/file?path=../x`)).status, 403);
    const raw = await fetch(`${origin}/pet/raw?path=logo.png`);
    assert.equal(raw.headers.get('content-type'), 'image/png');
    assert.match(raw.headers.get('content-security-policy'), /sandbox/u);
    assert.equal((await fetch(`${origin}/pet/upload?id=t1&name=1-0-a.png`)).status, 200);
    const status = await new Promise((resolve) => {
      request(`${origin}/pet/options`, { headers: { host: 'evil.test' } }, (res) => resolve(res.statusCode)).end();
    });
    assert.equal(status, 403);
  });
});
