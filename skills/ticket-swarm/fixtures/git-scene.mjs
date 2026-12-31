import path from 'node:path';
import { commitIn, gitIn, gitRepo, linkFolder, numbered, put } from './git-repo.mjs';

const DAY = 24 * 60 * 60e3;
const HOUR = 60 * 60e3;
const code = (name, uses = []) =>
  `${uses.map((one) => `import '${one}';\n`).join('')}export const ${name} = 1;\n${numbered(30)}`;

const FILES = {
  'package.json': '{ "name": "shop", "type": "module" }\n',
  'src/api/cart.mjs': code('cart', ['../store/items.mjs']),
  'src/api/orders.mjs': code('orders', ['../store/items.mjs']),
  'src/api/pay.mjs': code('pay', ['../store/keys.mjs']),
  'src/store/items.mjs': code('items'),
  'src/store/keys.mjs': code('keys'),
  'src/store/old.mjs': code('old'),
  'web/page.mjs': code('page', ['../src/api/cart.mjs']),
  'web/list.mjs': code('list', ['../src/api/orders.mjs']),
  'web/style.css': '.page {\n  color: red;\n}\n',
  'docs/guide.md': '# Guide\n',
  'test/cart.test.mjs': code('test', ['../src/api/cart.mjs']),
};

function landedTree(repo, folder, branch, days, files) {
  const dir = repo.tree(folder, branch);
  commitIn(dir, `Work of ${branch}`, files, { at: Date.now() - days * DAY });
  gitIn(repo.root, ['merge', '-q', '--no-ff', '-m', `Merge ${branch}`, branch], { at: Date.now() - days * DAY + HOUR });
  return dir;
}

export function gitScene(t) {
  const repo = gitRepo(t, { origin: true, name: 'shop' });
  const now = Date.now();
  repo.commit('The shop: cart, orders and pages', FILES, { at: now - 50 * DAY });
  const shared = path.join(repo.root, '.claude', 'worktrees', 'deps-0a1b2c');
  put(shared, 'left/index.js', 'shared\n'.repeat(4000));
  const done = landedTree(repo, 't21-coder', 'ticket/21-coder', 30, { 'src/api/tax.mjs': code('tax') });
  linkFolder(shared, path.join(done, 'node_modules'));
  landedTree(repo, 'tidy', 'tidy-names', 22, { 'src/store/names.mjs': code('names') });
  const look = repo.tree('try-colours', 'try-colours');
  commitIn(look, 'Try other colours', { 'web/style.css': '.page {\n  color: blue;\n}\n' }, { at: now - 25 * DAY });
  put(look, 'web/list.mjs', 'half done\n');
  repo.git('tag', 'v1.0');
  repo.git('push', '-q', '--tags', 'origin', 'main');
  repo.git('checkout', '-q', '-b', 'parent/7');
  repo.git('checkout', '-q', 'main');
  const coder = repo.tree('t9-coder', 'ticket/9-coder', 'parent/7');
  commitIn(coder, 'Pay by card', { 'src/api/pay.mjs': `${code('pay')}card\n` }, { at: now - 2 * HOUR });
  put(coder, 'src/api/card.mjs', code('card'));
  repo.swarm({ tickets: { 9: { phase: 'swarm' } } });
  repo.git('checkout', '-q', '-b', 'faster-list');
  repo.commit('Read the list in pages', { 'web/list.mjs': `${code('list')}pages\n` }, { at: now - 5 * DAY });
  repo.commit('Keep the last page', { 'src/api/orders.mjs': `${code('orders')}last\n` }, { at: now - 4 * DAY });
  repo.git('checkout', '-q', '-b', 'red-buttons', 'main');
  repo.commit('Red buttons', { 'web/page.mjs': `${code('page')}red\n` }, { at: now - 9 * DAY });
  repo.git('checkout', '-q', 'main');
  repo.commit('Check the page', { 'web/page.mjs': `${code('page')}checked\n` }, { at: now - 3 * DAY });
  repo.put('docs/guide.md', '# Guide\n\nLater\n');
  repo.git('stash', 'push', '-q', '-m', 'Words for the guide');
  repo.put('src/api/cart.mjs', FILES['src/api/cart.mjs'].replace('line 3\n', 'line three\n').replace('line 28\n', ''));
  repo.put('src/store/items.mjs', `${FILES['src/store/items.mjs']}more\n`);
  repo.git('add', 'src/store/items.mjs');
  repo.git('rm', '-q', '--cached', 'src/store/old.mjs');
  repo.git('add', '-A', 'src/store');
  repo.put('src/api/gift.mjs', code('gift'));
  return { ...repo, shared, done, look, coder };
}
