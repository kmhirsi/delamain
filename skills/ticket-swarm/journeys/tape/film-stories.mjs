const PROMISE = {
  title: 'Unlock the night shift.',
  line: 'Plan it today. Merge it tomorrow.',
  foot: 'npx @kmhirsi/delamain webui',
};
const IDEA = 'Use all of Delamain from my phone, over Tailscale';

const accept = (app) => app.locator('[data-accept]').first();
const green = (app, name) => app.getByRole('button', { name }).first();
const working = (app) => app.locator('.ex-card:has(canvas)').first();

async function answer({ app, press, wait }, count, pause = 1000) {
  for await (const _ of Array.from({ length: count })) {
    await accept(app).evaluate((button) => button.scrollIntoView({ block: 'center', behavior: 'smooth' }));
    await wait(300);
    await press(accept(app));
    await wait(pause);
  }
}

const between = (from, to, count) => Array.from({ length: count }, (_, i) => from + ((to - from) * i) / (count - 1));

async function merge({ app, wait, press, look, card }) {
  await look({ x: 0.92, y: 0.06, zoom: 1.7 });
  await wait(700);
  await press(app.getByRole('button', { name: 'Merge', exact: true }).first());
  await look({ x: 0.5, y: 0.45, zoom: 1.5 });
  await wait(800);
  await press(app.locator('dialog[open]').getByRole('button', { name: 'Merge', exact: true }));
  await look({ x: 0.16, y: 0.16, zoom: 1.6 });
  await wait(900);
  await card(PROMISE);
  await wait(900);
}

async function ship(film) {
  const { app, wait, press, to, say, look, drag, chapter, clean, roll, lapse, speed } = film;
  const row = (text) => app.locator('.ex-side a').filter({ hasText: text });
  await look({ x: 0.1, y: 0.42, zoom: 1.4 });
  await chapter('Pull request');
  await clean();
  await wait(800);
  await roll();
  await say('The checks go green.');
  await wait(500);
  await lapse({ from: 1, to: 3, ms: 700 });
  await wait(600);
  await to(app.getByRole('link', { name: 'Look at the demo' }));
  await wait(500);
  await look({});
  await wait(950);
  await press(app.getByRole('link', { name: 'Look at the demo' }));
  await say('Watch it work.');
  await wait(3800);
  await press(row('Use Delamain from the phone'));
  await say('Before. After.');
  await wait(300);
  await drag(app.locator('.ex-swipe'), [...between(0.5, 0.95, 18), ...between(0.95, 0.04, 34)]);
  await wait(600);
  await press(row('Nobody else gets in'));
  await wait(1200);
  await press(app.locator('.ex-lenses a[title="Architecture"]'));
  speed(Infinity);
  await app.getByText('The contract was respected').first().waitFor();
  await wait(900);
  speed(1);
  await say('Built as agreed.');
  await look({ x: 0.1, y: 0.2, zoom: 1.5 });
  await wait(1700);
  await merge(film);
}

async function run(film) {
  const { app, wait, press, to, say, look, chapter, keys, lapse, speed, clean, roll } = film;
  await chapter('Questions');
  await wait(1500);
  await chapter('Questions', { hash: 'plan' });
  await clean();
  await app.locator('#plan-idea').evaluate((field) => field.setAttribute('spellcheck', 'false'));
  await look({ x: 0.32, y: 0.2, zoom: 1.7 });
  await wait(1000);
  await roll();
  await say('Say what you want.');
  await wait(200);
  await press(app.locator('#plan-idea'));
  await keys.type(IDEA, { delay: 14 });
  await wait(300);
  await look({ x: 0.1, y: 0.62, zoom: 1.3 });
  await chapter('Questions', { says: 'It asks. You decide.' });
  await wait(400);
  await answer(film, 3, 400);
  await chapter('Scope', { says: 'You approve the plan.' });
  await look({});
  await wait(1000);
  await chapter('UX');
  await wait(1000);
  await chapter('UI');
  await wait(1100);
  await chapter('Architecture');
  await wait(1200);
  await chapter('Tickets');
  await wait(600);
  await press(green(app, 'Create 24 tickets'));
  await wait(500);
  await say('Agents build it.');
  await wait(400);
  speed(8);
  await lapse({ from: 1, to: 112, ms: 200 });
  await wait(900);
  speed(1);
  await press(working(app));
  await wait(700);
  await look({ x: 0.2, y: 0.38, zoom: 1.35 });
  await wait(2000);
  await look({});
  await chapter('Review', { says: 'You review once.' });
  await clean();
  await to(app.locator('.ex-side a').first());
  await wait(2800);
  await merge(film);
}

async function questions(film) {
  const { wait, say, look, chapter, clean, roll, to, app } = film;
  await look({ x: 0.02, y: 0.62, zoom: 1.45 });
  await chapter('Questions');
  await clean();
  await to(accept(app));
  await wait(600);
  await roll();
  await say('You answer. The scope writes itself.');
  await wait(400);
  await answer(film, 6, 900);
  await wait(900);
}

async function contract({ wait, look, chapter, roll }) {
  await chapter('UX');
  await wait(600);
  await roll();
  await chapter('UX', { says: 'Every place it adds.' });
  await wait(600);
  await look({ x: 0.5, y: 0.7, zoom: 1.5 });
  await wait(2400);
  await chapter('UI', { says: 'Every screen, before any code.' });
  await look({ x: 0.45, y: 0.75, zoom: 1.6 });
  await wait(2700);
  await chapter('Architecture', { says: 'Every file it will touch.' });
  await look({ x: 0.4, y: 0.7, zoom: 1.6 });
  await wait(2900);
}

async function build({ wait, say, chapter, clean, roll, speed, lapse }) {
  await chapter('Build');
  await clean();
  await wait(800);
  await roll();
  await say('24 tickets. Each in its turn.');
  await wait(600);
  speed(4);
  await lapse({ from: 1, to: 159, ms: 220 });
  speed(1);
  await wait(1500);
}

async function ticket(film) {
  const { app, wait, press, say, look, chapter, clean, roll } = film;
  const fold = (name) => app.locator('summary:visible').filter({ hasText: name }).first();
  await chapter('Build', { at: 112 });
  await clean();
  await wait(1500);
  await roll();
  await say('Look inside any ticket.');
  await wait(300);
  await press(working(app));
  await wait(900);
  await look({ x: 0.1, y: 0.45, zoom: 1.7 });
  await wait(1900);
  await look({ x: 0.1, y: 0.72, zoom: 1.7 });
  await wait(1000);
  await press(fold('Brief'));
  await wait(2300);
  await press(fold('Brief'));
  await wait(400);
  await press(fold('Transcripts'));
  await wait(2200);
}

async function cost({ wait, chapter, clean }) {
  await chapter('Cost');
  await clean();
  await wait(1500);
}

async function phone(film) {
  const { app, wait, press, say, chapter, clean, roll, speed, lapse } = film;
  await chapter('Questions');
  await clean();
  await wait(600);
  await roll();
  await say('All of it, on your phone.');
  await wait(300);
  await answer(film, 2, 800);
  await chapter('UX', { says: 'Approve the plan.' });
  await wait(1300);
  await chapter('UI');
  await wait(1500);
  await chapter('Tickets');
  await wait(900);
  await press(green(app, 'Create 24 tickets'));
  await wait(500);
  await say('Watch it get built.');
  await wait(500);
  speed(4);
  await lapse({ from: 1, to: 90, ms: 180 });
  speed(1);
  await wait(1200);
}

async function agents({ wait, say, chapter, clean, visit, roll }) {
  await chapter('Cost');
  await clean();
  await visit('agents');
  await wait(2500);
  await roll();
  await say('Two write. One checks.');
  await wait(6500);
}

async function views({ wait, say, look, chapter, clean, visit, roll }) {
  await chapter('Cost');
  await clean();
  for await (const place of ['design', 'ui', 'codebase']) {
    await visit(place);
    await wait(2200);
  }
  await look({ x: 0.5, y: 0.42, zoom: 1.25 });
  await wait(1200);
  await roll();
  await say('Your code, as a map.');
  await wait(2400);
  await look({});
  await visit('design');
  await say('Every screen, connected.');
  await wait(2500);
  await visit('ui');
  await say('Your design system, live.');
  await wait(2500);
}

const stillOf = (hash) => ({
  still: true,
  async play({ wait, chapter, clean, visit }) {
    await chapter('Cost');
    await clean();
    await visit(hash);
    await wait(2500);
  },
});

export const STORIES = {
  run: { play: run },
  questions: { play: questions },
  contract: { play: contract },
  build: { play: build },
  ticket: { play: ticket },
  ship: { play: ship },
  cost: { play: cost, still: true },
  agents: { play: agents },
  views: { play: views },
  rounds: stillOf('insights/rounds'),
  health: stillOf('health'),
  phone: { play: phone, screen: 'phone' },
};
