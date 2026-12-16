// The large repo of the benchmark: a shop with many parts, areas and files that import each other, and a board
// with many features and tickets at each moment of their life. It is the demo repo of `demo.mjs` at the size of a
// real product, so the Web UI is measured on crowded views. Everything is made from the size alone, with no
// random number: two runs give the same repo.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { HEALTH, ago, building, done, inReview, ready, stopped, swarmOf, writeSceneFiles } from './demo.mjs';

/** How large the repo is: its parts, the areas of each part and the files of each area. */
export const SIZE = { parts: 14, areas: 6, files: 30 };

const PARTS = [
  ['Storefront', 'front', 'The pages a shopper sees'],
  ['Checkout', 'front', 'The steps from the cart to the order'],
  ['Admin', 'front', 'The pages of the staff of the shop'],
  ['Accounts', 'middle', 'Who a shopper is and what they may do'],
  ['Catalog', 'middle', 'The products and their variants'],
  ['Search', 'middle', 'Find a product by words and filters'],
  ['Pricing', 'middle', 'The price of a cart with its discounts and taxes'],
  ['Orders', 'middle', 'An order from its first line to its end'],
  ['Payments', 'middle', 'Take and return the money of an order'],
  ['Shipping', 'middle', 'Rates, labels and the way of a parcel'],
  ['Inventory', 'back', 'What is in stock, and where'],
  ['Notifications', 'back', 'The mails and messages the shop sends'],
  ['Analytics', 'back', 'What happened in the shop, as numbers'],
  ['Storage', 'back', 'What the shop keeps between two requests'],
];
const AREAS = ['Views', 'Forms', 'Rules', 'Queries', 'Models', 'Sync', 'Jobs', 'Events', 'Reports', 'Checks'];
const NOUNS = [
  'index',
  'cart',
  'basket',
  'line',
  'total',
  'coupon',
  'address',
  'session',
  'token',
  'profile',
  'listing',
  'variant',
  'filter',
  'facet',
  'ranking',
  'invoice',
  'refund',
  'ledger',
  'parcel',
  'label',
  'carrier',
  'stock',
  'shelf',
  'batch',
  'digest',
  'template',
  'queue',
  'metric',
  'funnel',
  'cache',
  'record',
  'schema',
  'cursor',
  'lock',
  'retry',
  'audit',
];
const VERBS = ['Show', 'Validate', 'Cache', 'Export', 'Rework', 'Speed up', 'Paginate', 'Translate', 'Log', 'Fix'];
const MODELS = ['Tier 1', 'Tier 2', 'Tier 2', 'Tier 3'];

const slug = (name) => name.toLowerCase();
const cap = (word) => word[0].toUpperCase() + word.slice(1);

/** The names of the size: each part with its tier, its purpose and its areas. */
function partsOf({ parts, areas }) {
  return PARTS.slice(0, parts).map(([name, tier, purpose], p) => ({
    name,
    tier,
    purpose,
    areas: Array.from({ length: areas }, (_, a) => AREAS[(a + p) % AREAS.length]),
  }));
}

/** The file `i` of area `a` of part `p`: its path in the repo and the name it exports. */
function fileOf(shop, p, a, i) {
  const part = shop[p];
  const noun = NOUNS[i % NOUNS.length] + (i >= NOUNS.length ? Math.floor(i / NOUNS.length) : '');
  return {
    path: `src/${slug(part.name)}/${slug(part.areas[a])}/${noun}.js`,
    name: `${slug(part.name)}${part.areas[a]}${cap(noun)}`,
  };
}

/**
 * What file `i` of area `a` of part `p` imports: the files before it in its area, a file of the area before, the
 * interface of a part further in, and for a few an inner file of another part (a rule break) or the interface of a
 * part further out (a cycle).
 */
function importsOf(shop, { files }, p, a, i) {
  const found = [];
  for (const back of [1, 5]) {
    if (i - back >= 1) {
      found.push(fileOf(shop, p, a, i - back));
    }
  }
  if (a > 0 && i > 0) {
    found.push(fileOf(shop, p, a - 1, (i * 3) % files || 1));
  }
  const inner = p + 1 + (i % 3);
  if (i % 5 === 2 && inner < shop.length) {
    found.push(fileOf(shop, inner, 0, 0));
  }
  if (i % 40 === 13 && p + 2 < shop.length) {
    found.push(fileOf(shop, p + 2, 1 % shop[p + 2].areas.length, 3 % files));
  }
  if (p % 5 === 4 && a === 0 && i === 9 % files) {
    found.push(fileOf(shop, p - 2, 0, 0));
  }
  return found;
}

/** The path from the file `from` to the file `to`, as an import names it. */
function relative(from, to) {
  const step = path.posix.relative(path.posix.dirname(from), to);
  return step.startsWith('.') ? step : `./${step}`;
}

/** The source of a file: its imports, the function it exports, and helpers up to its length. */
function sourceOf(shop, size, p, a, i) {
  const own = fileOf(shop, p, a, i);
  const used = importsOf(shop, size, p, a, i);
  const lines = used.map((one) => `import { ${one.name} } from '${relative(own.path, one.path)}';`);
  // The first file of the first area is the interface of the part: it also offers the next files of its area.
  if (a === 0 && i === 0) {
    for (const n of [1, 2, 3].filter((at) => at < size.files)) {
      const offered = fileOf(shop, p, a, n);
      lines.push(`export { ${offered.name} } from '${relative(own.path, offered.path)}';`);
    }
  }
  const helpers = 2 + ((i * 7 + a * 5 + p * 3) % 22);
  for (let n = 0; n < helpers; n += 1) {
    lines.push(
      '',
      `/** Step ${n + 1} of ${own.name}. */`,
      `function step${n}(value) {`,
      `  const next = { ...value, step: ${n} };`,
      `  return next.skip ? value : next;`,
      '}',
    );
  }
  const calls = used.map((one) => `  value = ${one.name}(value);`);
  const steps = Array.from({ length: helpers }, (_, n) => `  value = step${n}(value);`);
  lines.push(
    '',
    `/** ${shop[p].purpose}: ${shop[p].areas[a].toLowerCase()}. */`,
    `export function ${own.name}(input) {`,
    '  let value = input;',
    ...calls,
    ...steps,
    '  return value;',
    '}',
    '',
  );
  return lines.join('\n');
}

/** The map doc of the shop: each part with its interface and its tier, each area with its folder. */
function mapDoc(shop) {
  const parts = shop.map((part, p) => {
    const surface = part.tier === 'front' ? ` Surface: the ${part.name} pages.` : '';
    const head = `${part.purpose}.${surface} Interface: \`${fileOf(shop, p, 0, 0).path}\`. Tier: ${part.tier}.`;
    const areas = part.areas.map(
      (area) => `- **${area}**: the ${area.toLowerCase()} of ${part.name}. \`src/${slug(part.name)}/${slug(area)}/\`.`,
    );
    return [`## ${part.name}`, '', head, '', ...areas, ''].join('\n');
  });
  return [
    '# Shop Codebase Map',
    '',
    'The product, its parts and their areas, from the user inward.',
    '',
    ...parts,
  ].join('\n');
}

/** The stories doc: for each front part, stories that go down the files of an area, each using the one before. */
function storiesDoc(shop, { areas, files }) {
  const front = shop.map((part, p) => ({ part, p })).filter(({ part }) => part.tier === 'front');
  const depth = Math.min(4, files - 1);
  const sections = front.map(({ part, p }) => {
    const stories = Array.from({ length: Math.min(12, areas * 2) }, (_, k) => {
      const a = k % areas;
      const top = Math.min(files - 1, depth + (k % Math.max(1, files - depth)));
      const steps = Array.from({ length: depth }, (_step, n) => {
        const file = fileOf(shop, p, a, top - n).path;
        const frame = n === 0 ? ` Frame: the ${part.areas[a].toLowerCase()} of ${part.name}.` : '';
        return `${n + 1}. Step ${n + 1} of the way. \`${file}\`${frame}`;
      });
      const title = `${VERBS[k % VERBS.length]} the ${part.areas[a].toLowerCase()} (${k + 1})`;
      return [`### ${title}`, '', `A person of ${part.name} does it and sees the result.`, '', ...steps, ''].join('\n');
    });
    return [`## ${part.name}`, '', `The pages of the ${part.name} part.`, '', ...stories].join('\n');
  });
  return ['# Shop Stories', '', 'What a person can do with the shop, as they see it.', '', ...sections].join('\n');
}

/**
 * The files of the large repo of `size`, by path: its source, its map and its stories.
 * @param {{ parts: number, areas: number, files: number }} [size]
 * @returns {Record<string, string>}
 */
export function largeRepo(size = SIZE) {
  const shop = partsOf(size);
  const repo = {
    'package.json': `${JSON.stringify({ name: 'shop', version: '1.0.0', type: 'module', scripts: { check: 'node --test' } }, null, 2)}\n`,
    'CLAUDE.md': '# Shop\n\nA shop with many parts. `npm run check` runs the tests.\n',
    'docs/MAP.md': mapDoc(shop),
    'docs/STORIES.md': storiesDoc(shop, size),
  };
  shop.forEach((part, p) => {
    part.areas.forEach((_, a) => {
      for (let i = 0; i < size.files; i += 1) {
        repo[fileOf(shop, p, a, i).path] = sourceOf(shop, size, p, a, i);
      }
    });
  });
  return repo;
}

/** How many tickets feature `f` has. */
const ticketsOf = (f) => 6 + ((f * 5) % 13);

/** The tickets of feature `f` on the board, each with the file its coder changes. */
function ticketsFor(shop, size, f, first) {
  return Array.from({ length: ticketsOf(f) }, (_, k) => {
    const p = (f + k) % shop.length;
    const a = k % size.areas;
    return {
      n: first + k,
      title: `${VERBS[(f + k) % VERBS.length]} the ${shop[p].areas[a].toLowerCase()} of ${shop[p].name}`,
      planned: MODELS[(f + k) % MODELS.length],
      blockedBy: k % 3 === 2 ? [first + k - 1, first + k - 2] : [],
      file: fileOf(shop, p, a, 1 + (k % (size.files - 1))).path,
    };
  });
}

const DAY = 24 * 60;

/** The moment of feature `f`: the first are merged, then one waits for its review, two run, and the last are ready. */
function momentOf(f, features) {
  if (f < Math.floor(features * 0.4)) {
    return 'merged';
  }
  if (f === Math.floor(features * 0.4)) {
    return 'pr';
  }
  return f <= Math.floor(features * 0.4) + 2 ? 'running' : 'ready';
}

/** The children of a feature that runs: the first landed, then tickets at work and in review, one stopped, the rest wait. */
function runningChildren(tickets) {
  return tickets.map((ticket, k) => {
    if (k < 3) {
      return done(ticket, 1 + (k % 2), 30 + k * 20);
    }
    if (k < 6) {
      return building(ticket);
    }
    if (k === 6) {
      return inReview(ticket);
    }
    return k === 7 ? stopped(ticket) : ready(ticket, k % 2 ? 'Backlog' : 'Ready');
  });
}

/** One feature of the board at its moment. */
function boardOf(shop, size, f, features) {
  const n = 100 + f * 30;
  const tickets = ticketsFor(shop, size, f, n + 1);
  const moment = momentOf(f, features);
  const pr = { n: n + 29, url: `https://github.com/example/shop/pull/${n + 29}` };
  const parent = {
    n,
    title: `${VERBS[(f * 3) % VERBS.length]} ${shop[f % shop.length].name} for the next season`,
    state: 'OPEN',
    status: { merged: 'Done', pr: 'In review', running: 'In progress', ready: 'Ready' }[moment],
    base: `parent/${n}`,
    behind: f % 4,
    pr: null,
  };
  if (moment === 'merged') {
    const closedAt = ago((features - f) * DAY);
    Object.assign(parent, { state: 'CLOSED', closedAt, pr: { ...pr, state: 'MERGED' } });
    return { parent, children: tickets.map((ticket, k) => done(ticket, 1 + (k % 3), (features - f) * DAY + k * 30)) };
  }
  if (moment === 'pr') {
    parent.pr = { ...pr, state: 'OPEN' };
    return { parent, children: tickets.map((ticket, k) => done(ticket, 1 + (k % 2), 40 + k * 15)) };
  }
  if (moment === 'running') {
    return { parent, children: runningChildren(tickets) };
  }
  return { parent, children: tickets.map((ticket, k) => ready(ticket, k % 3 ? 'Ready' : 'Backlog')) };
}

/** What the agents of the running features ask the owner: a crowded Inbox. */
function asksOf(boards) {
  const working = boards.flatMap((board) =>
    board.children.filter((child) => child.agents).map((child) => ({ key: `p${board.parent.n}`, child })),
  );
  return Object.fromEntries(
    working.map(({ key, child }, k) => [
      path.join('ask', `allow-${child.n}.json`),
      JSON.stringify({
        source: 'permission',
        key,
        ticket: child.n,
        text: `Allow Bash?\n{\n  "command": "npm install --save-dev tool-${k}"\n}`,
        options: ['Allow', 'Deny'],
        timeoutMin: 30,
        default: 'Deny',
        since: ago(2 + k),
      }),
    ]),
  );
}

/**
 * What the app reads of the large scene: the recorded data, no plan session, and the files of the runs.
 * @param {{ parts: number, areas: number, files: number }} [size]
 * @param {number} [features] how many features the board has
 */
export function largeScene(size = SIZE, features = 12) {
  const shop = partsOf(size);
  const boards = Array.from({ length: features }, (_, f) => boardOf(shop, size, f, features));
  const files = new Map(
    boards.flatMap((_, f) => ticketsFor(shop, size, f, 100 + f * 30 + 1).map((ticket) => [ticket.n, ticket.file])),
  );
  return {
    data: {
      now: ago(0),
      worktrees: [],
      stale: [],
      peers: [],
      boards: Object.fromEntries(boards.map((board) => [board.parent.n, board])),
      features: boards,
      health: HEALTH,
    },
    sessions: {},
    swarm: { ...swarmOf('large', boards), ...asksOf(boards) },
    fileOf: (n) => files.get(n),
  };
}

/**
 * Make the large repo in the folder `home`, which holds nothing else, in git, with its scene. Gives the root to
 * start the app on: a folder of the checkout, as `writeRepo` of the demo.
 */
export function writeLarge(home, size = SIZE) {
  const root = path.join(home, 'shop');
  for (const [file, text] of Object.entries(largeRepo(size))) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  }
  const git = (...args) => execFileSync('git', args, { cwd: home, stdio: 'ignore', windowsHide: true });
  git('init', '--quiet', '--initial-branch', 'main');
  git('add', 'shop');
  git('-c', 'user.name=Demo', '-c', 'user.email=demo@example.com', 'commit', '--quiet', '--no-gpg-sign', '-m', 'Shop');
  const { fileOf: changed, ...scene } = largeScene(size);
  writeSceneFiles(root, scene, changed);
  return root;
}
