import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { applyEdits, readDraft } from './draft-edits.mjs';

function repo(files) {
  const root = mkdtempSync(path.join(tmpdir(), 'draft-edits-'));
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  }
  return root;
}

const MAP = '# Map\n\n## Notes\n\nKeeps the notes.\n';

describe('the edits of a draft', () => {
  it('replaces each piece of text that is in the file exactly once', () => {
    const done = applyEdits(MAP, [
      { old: '## Notes', new: '## Notebook' },
      { old: 'Keeps the notes.', new: 'Keeps every note.' },
    ]);
    assert.deepEqual(done, { ok: true, text: '# Map\n\n## Notebook\n\nKeeps every note.\n' });
  });

  it('says which edit missed, and why', () => {
    assert.match(applyEdits(MAP, [{ old: '## Gone', new: 'x' }]).error, /^Edit 1: .* is not in the file/u);
    const twice = applyEdits('a\na\n', [{ old: 'a', new: 'b' }]);
    assert.match(twice.error, /is in the file 2 times/u);
  });

  it('keeps the line ends of the file, whatever the agent sends', () => {
    const done = applyEdits('one\r\ntwo\r\n', [{ old: 'one\ntwo', new: 'one\nthree' }]);
    assert.equal(done.text, 'one\r\nthree\r\n');
    assert.equal(applyEdits('$1\n', [{ old: '$1', new: '$&$&' }]).text, '$&$&\n');
  });
});

describe('a draft read from a call', () => {
  const root = repo({
    'docs/MAP.md': MAP,
    'src/app.css': ':root {\n  --accent: #06c;\n}\n',
    'journeys/stories/home.mjs': 'export default { id: "home", steps: [] };\n',
    'src/a.mjs': 'export const a = 1;\n',
  });
  const draft = (view, files, title = 'A change') => readDraft(root, { view, title, files });

  it('gives each file before and after, and writes nothing', () => {
    const read = draft('codebase', [{ path: 'docs/MAP.md', edits: [{ old: '## Notes', new: '## Notebook' }] }]);
    assert.deepEqual(read, {
      ok: true,
      view: 'codebase',
      title: 'A change',
      files: [{ path: 'docs/MAP.md', before: MAP, after: MAP.replace('Notes', 'Notebook') }],
    });
  });

  it('takes a new file as its whole text, in a folder the repo has', () => {
    const made = draft('design', [{ path: 'journeys/stories/sync.mjs', text: 'export default {};\n' }]);
    assert.deepEqual(made.files, [{ path: 'journeys/stories/sync.mjs', before: null, after: 'export default {};\n' }]);
    const lost = draft('design', [{ path: 'other/journeys/stories/sync.mjs', text: 'x' }]);
    assert.match(lost.error, /its folder does not exist/u);
    const edited = draft('codebase', [{ path: 'docs/STORIES.md', edits: [{ old: 'a', new: 'b' }] }]);
    assert.match(edited.error, /does not exist yet: give its whole "text"/u);
  });

  it('keeps each view to its own files', () => {
    assert.match(draft('codebase', [{ path: 'src/a.mjs', text: 'x' }]).error, /not a file of the Architecture view/u);
    assert.match(draft('ui', [{ path: 'docs/MAP.md', text: 'x' }]).error, /not a file of the UI view/u);
    assert.match(draft('design', [{ path: 'src/app.css', text: 'x' }]).error, /not a file of the UX view/u);
    assert.equal(draft('ui', [{ path: 'src/app.css', edits: [{ old: '#06c', new: '#c60' }] }]).ok, true);
  });

  it('takes a threat model whose places are in the code, on its own, also where the repo has no docs/agents', () => {
    const model = {
      actors: [{ id: 'guest', name: 'A guest', holds: 'a bell to ring' }],
      assets: [{ id: 'safe', name: 'The safe' }],
      threats: [
        {
          id: 'walk-in',
          title: 'Someone walks in',
          from: 'guest',
          to: 'safe',
          state: 'open',
          in: [{ file: 'src/a.mjs', line: 9, text: 'export const a = 1;' }],
          why: 'No lock.',
        },
      ],
    };
    const file = (over = {}) => ({
      path: 'docs/agents/threat-model.json',
      text: JSON.stringify({ ...model, ...over }),
    });
    const made = draft('codebase', [file()]);
    assert.equal(made.ok, true, made.error);
    const [{ before, after }] = made.files;
    assert.deepEqual([before, JSON.parse(after).confirmed, JSON.parse(after).threats[0].in[0].line], [null, null, 1]);
    const own = file({ confirmed: { at: '2026-12-27', model: 'abc' } });
    assert.match(draft('codebase', [own]).error, /written when the owner presses Confirm/u);
    const outside = [{ ...model.threats[0], in: [{ file: '../../etc/passwd', line: 1, text: 'root' }] }];
    assert.match(draft('codebase', [file({ threats: outside })]).error, /the repo has no such file/u);
    const both = [file(), { path: 'docs/MAP.md', edits: [{ old: '## Notes', new: '## Notebook' }] }];
    assert.match(draft('codebase', both).error, /a draft of its own/u);
  });

  it('refuses a path outside the repo or in a folder kept out', () => {
    for (const file of ['../x.css', '/etc/x.css', '.git/x.css', 'node_modules/a/x.css', '.claude/x.css', '']) {
      assert.match(draft('ui', [{ path: file, text: 'x' }]).error, /"path" inside the repo/u, file);
    }
  });

  it('refuses a call that is not one clear change', () => {
    const edit = { path: 'docs/MAP.md', edits: [{ old: '## Notes', new: '## Notebook' }] };
    assert.match(readDraft(root, { view: 'home', title: 'x', files: [edit] }).error, /"view" as one of/u);
    assert.match(draft('codebase', [edit], ' ').error, /"title"/u);
    assert.match(draft('codebase', []).error, /1 to 4 files/u);
    assert.match(draft('codebase', [edit, edit]).error, /given twice/u);
    assert.match(draft('codebase', [{ ...edit, text: 'x' }]).error, /not both/u);
    assert.match(draft('codebase', [{ path: 'docs/MAP.md' }]).error, /not both/u);
    assert.match(draft('codebase', [{ path: 'docs/MAP.md', text: MAP }]).error, /changes nothing/u);
    assert.match(
      draft('codebase', [{ path: 'docs/MAP.md', edits: [{ old: '', new: 'x' }] }]).error,
      /at most 40 edits/u,
    );
  });
});
