import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { checkSkill, checkUploads, extraLabels, handover, previewUploads, safeName, titleOf } from './pet-input.mjs';
import { petMessage, checkAttach } from './pet-prompt.mjs';
import { normalSettings, providerOf } from './pet-providers.mjs';

const b64 = (text) => Buffer.from(text).toString('base64');

describe('what a message can carry', () => {
  it('tells a picture, a PDF and a text file apart, by type or by name', () => {
    const kinds = checkUploads([
      { name: 'a.PNG', type: '', data: b64('x') },
      { name: 'b.bin', type: 'application/pdf', data: b64('x') },
      { name: 'c.mjs', type: 'application/octet-stream', data: b64('let a;') },
    ]).map((upload) => [upload.kind, upload.type]);
    assert.deepEqual(kinds, [
      ['image', 'image/png'],
      ['pdf', 'application/pdf'],
      ['text', 'text/plain'],
    ]);
  });

  it('refuses a file it cannot read, one that is too big, and too many of them', () => {
    assert.throws(() => checkUploads([{ name: 'a.zip', type: 'application/zip', data: b64('PK\0\0') }]), {
      status: 415,
    });
    assert.throws(() => checkUploads([{ name: 'a.txt', data: '' }]), { status: 400 });
    const big = Buffer.alloc(8 * 1024 * 1024 + 1).toString('base64');
    assert.throws(() => checkUploads([{ name: 'a.png', type: 'image/png', data: big }]), { status: 413 });
    const many = Array.from({ length: 11 }, () => ({ name: 'a.txt', data: b64('x') }));
    assert.throws(() => checkUploads(many), { status: 413 });
  });

  it('keeps only the name of a file, with nothing that can leave its folder', () => {
    assert.equal(safeName('..\\..\\secret/../a b.txt'), 'a b.txt');
    assert.equal(safeName('<x>.png'), '_x_.png');
    assert.equal(safeName(''), 'file');
  });

  it('previews a file by its name when its content was not sent', () => {
    const [file] = previewUploads([{ name: 'notes.md', type: 'text/markdown' }]);
    assert.deepEqual([file.kind, file.text], ['text', '(the file)']);
  });

  it('takes a skill by a plain name only', () => {
    assert.equal(checkSkill('tdd'), 'tdd');
    assert.equal(checkSkill('anthropic-skills:pdf'), 'anthropic-skills:pdf');
    assert.equal(checkSkill('a b'), null);
    assert.equal(checkSkill('x\n/clear'), null);
  });

  it('sends a built-in command alone, without the context of the page', () => {
    const attach = checkAttach({ title: 'Health' });
    assert.equal(petMessage({ text: '', attach, skill: 'compact' }), '/compact');
    assert.match(petMessage({ text: 'x', attach, skill: 'tdd' }), /^\/tdd x\n\nCONTEXT FROM THE WEB UI:/u);
  });

  it('labels what went with a message, and names a chat that has no text', () => {
    const labels = extraLabels({
      thread: 't1',
      uploads: [{ kind: 'image', name: 'a.png', stored: '1-0-a.png' }],
      pastes: [{ text: 'one' }],
      mentions: ['src/a.mjs'],
    });
    assert.deepEqual(labels, [
      { kind: 'image', label: 'a.png', src: '/pet/upload?id=t1&name=1-0-a.png' },
      { kind: 'paste', label: '1 pasted line' },
      { kind: 'mention', label: 'src/a.mjs', file: 'src/a.mjs' },
    ]);
    assert.equal(titleOf({ text: '', skill: 'tdd' }), '/tdd');
    assert.equal(titleOf({ text: '', skill: null, uploads: [{ name: 'a.png' }] }), 'a.png');
  });
});

describe('a move to another provider', () => {
  it('hands over the last messages and the files that changed, and nothing else', () => {
    const edit = { id: 'e', kind: 'edit', state: 'ok', file: 'a.mjs', edit: { added: 2, removed: 1, mode: 'edit' } };
    const text = handover(
      [
        { kind: 'you', text: 'Fix   the\nlogin' },
        { kind: 'work', steps: [edit] },
        { kind: 'note', text: 'Stopped.' },
        { kind: 'say', text: 'Fixed.' },
      ],
      'Claude Code',
    );
    assert.equal(
      text,
      [
        'The owner talked with Claude Code before, in another chat. You do not have that chat, only this summary.',
        'Files it changed: a.mjs (+2 −1)',
        'The last messages, shortened:',
        'OWNER: Fix the login',
        'AGENT: Fixed.',
      ].join('\n'),
    );
  });

  it('finds the provider of a model and fills the settings it does not name', () => {
    assert.equal(providerOf('gemini-4-carbon'), 'antigravity');
    assert.equal(providerOf('gpt'), null);
    assert.deepEqual(normalSettings({ model: 'haiku' }), {
      provider: 'claude',
      model: 'haiku',
      effort: 'medium',
      mode: 'default',
    });
    assert.deepEqual(normalSettings({ provider: 'antigravity', mode: 'default', effort: 'high' }), {
      provider: 'antigravity',
      model: 'gemini-4-neon',
      effort: 'high',
      mode: 'default',
    });
    assert.equal(normalSettings({ model: 'gemini-4-hydrogen', effort: 'xhigh' }).effort, 'xhigh');
    assert.equal(normalSettings({ model: 'gemini-4-carbon', effort: 'xhigh' }).effort, 'high');
    const kept = normalSettings({ mode: 'plan' }, { provider: 'claude', model: 'opus', effort: 'low', mode: 'auto' });
    assert.deepEqual(kept, { provider: 'claude', model: 'opus', effort: 'low', mode: 'plan' });
  });
});
