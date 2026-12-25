import { branchQuery, chooseBranch, viewedBranch } from '../../shell/branch-menu.mjs';
import { h } from '../../shell/dom.mjs';
import { acceptedOn, onDrafts } from '../../shell/drafts.mjs';
import { failureOf, refusalWords } from '../../shell/failure.mjs';
import { checkoutOffer, commitOffer } from '../../shell/repo-acts.mjs';
import { draftSlot } from './ui-draft.mjs';
import { drawnSection, withDrawn } from './ui-drawn.mjs';
import { paintSpecRun, specRunBox } from './ui-run.mjs';
import { isSeatOf, revealSeat, seatFeature, seatRoot, uiSeat } from './ui-seat.mjs';
import { readOf, specRail, specSections } from './ui-spec-sections.mjs';

export const TONES = {
  clean: 'blue',
  'needs-work': 'amber',
  failing: 'red',
  unreadable: 'red',
  unstyled: 'blue',
  'no-ui': 'blue',
};

export const TITLES = {
  clean: 'Clean',
  'needs-work': 'Needs work',
  failing: 'Failing: no working design system',
  unreadable: 'Unreadable',
  unstyled: 'Unstyled: the toolkit defaults are used as they are',
  'no-ui': 'No user interface found',
};

export const SAVED_FILES = ['docs/design/DESIGN-REPORT.md', 'docs/design/design-spec.json'];

const state = {
  key: null,
  answer: null,
  error: null,
  busy: false,
  writing: false,
  offer: null,
  polling: null,
  walk: null,
  pick: {},
  turn: 0,
};

const POLL_MS = 600;
const FIRST_MS = 150;

async function readWalk() {
  try {
    const status = await fetch('/journeys/status', { cache: 'no-store' });
    const walked = status.ok ? await status.json() : null;
    if (!walked?.report) {
      return null;
    }
    const response = await fetch(`/journeys/map.json?at=${encodeURIComponent(walked.at ?? '')}`, { cache: 'no-store' });
    return response.ok ? { ...(await response.json()), at: walked.at } : null;
  } catch {
    return null;
  }
}

async function runStatus() {
  try {
    const response = await fetch('/design-spec/run');
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

function watchRun() {
  clearTimeout(state.polling);
  const tick = async () => {
    const status = await runStatus();
    if (status) {
      paintSpecRun(status);
    }
    state.polling = state.busy ? setTimeout(tick, POLL_MS) : null;
  };
  state.polling = setTimeout(tick, FIRST_MS);
}

export const isDelamain = (model) => model?.webui?.self === true;

export function bodyOf(report) {
  const lines = report.replaceAll('\r\n', '\n').split('\n');
  const start = lines.findIndex((line) => line.startsWith('## '));
  return start === -1 ? report : lines.slice(start).join('\n');
}

export function bannerOf(spec) {
  const g = spec.grade;
  const tone = TONES[g.verdict] ?? 'amber';
  const failing = g.checks.filter((c) => c.status === 'fail').map((c) => c.problem);
  const lines = [];
  if (failing.length > 0) {
    lines.push(h('p', {}, `Failing: ${failing.join('; ')}.`));
  }
  if (g.gate) {
    lines.push(h('p', {}, `Capped at 49 (from ${g.raw}) because of ${g.gate.problem}: ${g.gate.summary}`));
  }
  if (g.next.length > 0) {
    lines.push(h('ol', { class: 'ui-spec-next' }, ...g.next.slice(0, 3).map((step) => h('li', {}, step.text))));
  }
  const grade = g.letter ? ` Grade ${g.letter} (${g.score} / 100).` : '';
  return h(
    'div',
    { class: 'banner ui-spec-banner', 'data-tone': tone, role: tone === 'red' ? 'alert' : 'status' },
    h('div', {}, h('b', {}, TITLES[g.verdict] ?? g.verdict), h('span', {}, `${grade} ${spec.kind}`), ...lines),
  );
}

export function savedBannerOf(answer, onWrite, writing = false, busy = false, { offer = null, checkout = [] } = {}) {
  const { saved, checkedOut } = answer;
  if (saved?.current) {
    const line = h(
      'p',
      { class: 'ui-spec-saved', role: 'status' },
      'Saved in ',
      h('code', {}, saved.path),
      ', up to date with the code.',
    );
    return offer ? h('div', { class: 'ui-spec-kept' }, line, offer) : line;
  }
  const label = saved ? 'Update the spec' : 'Write the spec';
  const button = h(
    'button',
    { type: 'button', class: 'primary', 'data-act': 'write-spec', disabled: writing || busy || !checkedOut },
    writing ? 'Writing…' : label,
  );
  button.addEventListener('click', onWrite);
  const text = saved
    ? [
        h('b', {}, 'The saved design spec is out of date.'),
        ' ',
        h('code', {}, saved.path),
        ` no longer matches the code${saved.commit ? ` it was read from at ${saved.commit.slice(0, 7)}` : ''}.`,
        h('p', {}, 'Update the spec to write what the code says now. The commit is offered here after.'),
      ]
    : [
        h('b', {}, 'This repo keeps no design spec yet.'),
        ' Write the spec to save this reading in ',
        h('code', {}, 'docs/design/'),
        ': the report as DESIGN-REPORT.md and the full spec as design-spec.json.',
      ];
  const off = checkedOut
    ? null
    : h(
        'p',
        { class: 'ui-spec-off' },
        'Only the checkout is written: check out this branch to write its spec.',
        ...checkout,
      );
  return h(
    'div',
    { class: 'banner ui-spec-save', 'data-tone': saved ? 'amber' : 'blue', role: 'status' },
    h('div', {}, ...text, off),
    button,
  );
}

async function ask(method, viewed, route = '/design-spec') {
  const response = await fetch(
    method === 'POST' ? route : `/design-spec${branchQuery(viewed)}`,
    method === 'POST'
      ? {
          method,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(viewed.query === null ? {} : { branch: viewed.query }),
        }
      : {},
  );
  const body = await response.json();
  if (!response.ok) {
    throw new Error(refusalWords(body.error));
  }
  return body;
}

export const keyOf = (viewed) => `${viewed.query ?? ''}@${viewed.sha ?? ''}`;

const viewedFor = (model, { extras }) =>
  extras?.branch
    ? {
        name: extras.branch,
        sha: model?.webui?.head?.branches?.find(({ name }) => name === extras.branch)?.sha ?? null,
        checkedOut: false,
        query: extras.branch,
      }
    : viewedBranch(model?.webui?.head);

const offerOf = (answer) => (answer?.saved && answer.checkedOut ? commitOffer(SAVED_FILES) : null);

function checkoutOf(model, nav) {
  const viewed = viewedBranch(model?.webui?.head);
  if (viewed.checkedOut || !viewed.name) {
    return [];
  }
  return checkoutOffer(viewed.name, {
    onDone: () => {
      chooseBranch(null);
      nav.redraw();
    },
  });
}

function redrawFor(id, el, model, nav) {
  state.turn += 1;
  if (uiSeat().id === id) {
    draw(el, model, nav);
  }
}

function write(el, model, nav) {
  const seat = uiSeat();
  const viewed = viewedFor(model, seat);
  const key = keyOf(viewed);
  state.writing = true;
  state.error = null;
  draw(el, model, nav);
  ask('POST', viewed, '/design-spec/write').then(
    (answer) => {
      state.writing = false;
      if (state.key === key) {
        state.answer = answer;
        state.offer = offerOf(answer);
      }
      redrawFor(seat.id, el, model, nav);
    },
    (error) => {
      state.writing = false;
      if (state.key === key) {
        state.error = failureOf(error);
      }
      redrawFor(seat.id, el, model, nav);
    },
  );
}

function load(el, model, nav, method) {
  const seat = uiSeat();
  const viewed = viewedFor(model, seat);
  const key = keyOf(viewed);
  state.key = key;
  state.busy = true;
  state.error = null;
  watchRun();
  Promise.all([ask(method, viewed), readWalk()]).then(
    ([answer, walk]) => {
      if (state.key === key) {
        state.answer = answer;
        state.offer = offerOf(answer);
        state.walk = walk;
        state.busy = false;
        redrawFor(seat.id, el, model, nav);
        watchRun();
      }
    },
    (error) => {
      if (state.key === key) {
        state.error = failureOf(error);
        state.busy = false;
        redrawFor(seat.id, el, model, nav);
        watchRun();
      }
    },
  );
}

const accepted = { id: null, read: () => {} };
onDrafts(() => {
  const done = acceptedOn('ui');
  if (done && done.id !== accepted.id) {
    accepted.id = done.id;
    accepted.read();
  }
});

const railGroups = (sections) =>
  [...Map.groupBy(sections, ({ group }) => group)].map(([group, own]) => [
    group,
    own.map(({ id, title }) => [id, title]),
  ]);

const sectionsOf = () => (state.answer ? withDrawn(state.answer.spec.sections ?? [], state.walk) : []);

const bodyEl = (rail, kids) =>
  h('div', { class: 'ui-body ui-ran' }, rail, h('div', { class: 'ui-main' }, ...kids), specRunBox());

const seenAt = (root, id) => root.querySelector(`[id="ui-${id}"]`)?.scrollIntoView?.({ block: 'start' });

function rootOf(el, seat) {
  const kept = el.querySelector(':scope > .ui-spec');
  if (seat.id && isSeatOf(kept, seat.id)) {
    return kept;
  }
  const root = seatRoot({ class: 'ui ui-spec', 'data-section': seat.id ? '' : null }, seat.id);
  el.replaceChildren(root);
  return root;
}

function place(el, model, seat, { head, lead, sections }) {
  const root = rootOf(el, seat);
  const was = root.querySelector('.ui-feature');
  const moves = !isDelamain(model);
  const groups = sectionsOf();
  const rail = () =>
    specRail(
      { name: state.answer?.spec.name ?? 'this repo', sections: groups },
      seat.id && moves ? null : (id) => seenAt(root, id),
      seat.hrefOf,
    );
  if (seat.id) {
    root.replaceChildren(head, bodyEl(rail(), [lead, ...sections]));
    seatFeature(root, seat, { was, moves });
    revealSeat(root, seat, railGroups(groups));
    return root;
  }
  root.replaceChildren(head, lead);
  if (state.answer) {
    root.append(bodyEl(rail(), sections));
  } else {
    lead.append(specRunBox());
  }
  return root;
}

function draw(el, model, nav) {
  accepted.read = () => {
    if (el.querySelector(':scope > .ui-spec') && !state.busy && !state.writing) {
      load(el, model, nav, 'POST');
      draw(el, model, nav);
    }
  };
  const again = h(
    'button',
    { type: 'button', class: 'ghost', disabled: state.busy || state.writing },
    state.busy ? 'Reading…' : 'Read again',
  );
  again.addEventListener('click', () => {
    load(el, model, nav, 'POST');
    draw(el, model, nav);
  });
  const seat = uiSeat();
  const repo = (model?.webui?.repo ?? 'this repo').split('/').at(-1);
  const name = seat.extras?.branch ? repo : (state.answer?.spec?.name ?? repo);
  const head = h(
    'header',
    { class: 'ui-head' },
    h('h1', {}, 'UI'),
    h('p', {}, `The design spec of ${name}, read from its code.`),
    h('span', { class: 'ui-grow' }),
    isDelamain(model) ? h('a', { href: seat.hrefOf(null) }, 'Delamain rules') : null,
    again,
  );
  const parts = seat.id ? [] : [draftSlot({ self: false, redraw: () => {} })];
  if (state.error) {
    parts.push(
      h('p', { class: 'banner', 'data-tone': 'red', role: 'alert' }, `Could not read the design spec: ${state.error}`),
    );
  }
  let sections = [];
  if (state.answer) {
    const { spec } = state.answer;
    sections = specSections(spec, seat.extras?.items);
    const colour = sections.findIndex((one) => one.id === 'ui-colour');
    if (colour !== -1) {
      sections.splice(colour + 1, 0, drawnSection(state.walk, state.pick));
    }
    const saved = () =>
      savedBannerOf(state.answer, () => write(el, model, nav), state.writing, state.busy, {
        offer: state.offer,
        checkout: checkoutOf(model, nav),
      });
    parts.push(...[bannerOf(spec), seat.extras?.branch ? null : saved(), readOf(spec)].filter(Boolean));
  } else if (!state.error) {
    parts.push(h('p', { class: 'ui-spec-wait', role: 'status' }, 'Reading every file of the repo…'));
  }
  const lead = h('div', { class: 'ui-spec-body' }, ...parts);
  place(el, model, seat, { head, lead, sections }).dataset.turn = String(state.turn);
}

export function renderSpec(el, model, nav) {
  const seat = uiSeat();
  const key = keyOf(viewedFor(model, seat));
  const fresh = state.key !== key || (!state.answer && !state.busy && !state.error);
  if (fresh) {
    state.answer = null;
    load(el, model, nav, 'GET');
  }
  const drawn = el.querySelector(':scope > .ui-spec');
  if (fresh || !drawn || !isSeatOf(drawn, seat.id) || drawn.dataset.turn !== String(state.turn)) {
    draw(el, model, nav);
    return;
  }
  if (seat.id) {
    seatFeature(drawn, seat, { moves: !isDelamain(model) });
    revealSeat(drawn, seat, railGroups(sectionsOf()));
  }
}
