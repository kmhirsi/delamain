import { branchQuery, viewedBranch } from '../../shell/branch-menu.mjs';
import { h } from '../../shell/dom.mjs';
import { failureOf, refusalWords } from '../../shell/failure.mjs';
import { renderMarkdown } from '../../shell/markdown.mjs';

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

const state = { key: null, answer: null, error: null, busy: false };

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

async function ask(method, viewed) {
  const response = await fetch(
    method === 'POST' ? '/design-spec' : `/design-spec${branchQuery(viewed)}`,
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

function load(el, model, nav, method) {
  const viewed = viewedBranch(model?.webui?.head);
  const key = keyOf(viewed);
  state.key = key;
  state.busy = true;
  state.error = null;
  ask(method, viewed).then(
    (answer) => {
      if (state.key === key) {
        state.answer = answer;
        state.busy = false;
        draw(el, model, nav);
      }
    },
    (error) => {
      if (state.key === key) {
        state.error = failureOf(error);
        state.busy = false;
        draw(el, model, nav);
      }
    },
  );
}

function draw(el, model, nav) {
  const name = state.answer?.spec?.name ?? (model?.webui?.repo ?? 'this repo').split('/').at(-1);
  const again = h(
    'button',
    { type: 'button', class: 'ghost', disabled: state.busy },
    state.busy ? 'Reading…' : 'Read again',
  );
  again.addEventListener('click', () => {
    load(el, model, nav, 'POST');
    draw(el, model, nav);
  });
  const head = h(
    'header',
    { class: 'ui-head' },
    h('h1', {}, 'UI'),
    h('p', {}, `The design spec of ${name}, read from its code.`),
    h('span', { class: 'ui-grow' }),
    isDelamain(model) ? h('a', { href: '#ui' }, 'Delamain rules') : null,
    again,
  );
  const parts = [];
  if (state.error) {
    parts.push(
      h('p', { class: 'banner', 'data-tone': 'red', role: 'alert' }, `Could not read the design spec: ${state.error}`),
    );
  }
  if (state.answer) {
    parts.push(
      bannerOf(state.answer.spec),
      h('div', { class: 'markdown ui-spec-report' }, ...renderMarkdown(bodyOf(state.answer.report))),
    );
  } else if (!state.error) {
    parts.push(h('p', { class: 'ui-spec-wait', role: 'status' }, 'Reading every file of the repo…'));
  }
  el.replaceChildren(h('div', { class: 'ui ui-spec' }, head, h('div', { class: 'ui-spec-body' }, ...parts)));
}

export function renderSpec(el, model, nav) {
  const key = keyOf(viewedBranch(model?.webui?.head));
  const fresh = state.key !== key || (!state.answer && !state.busy && !state.error);
  if (fresh) {
    state.answer = null;
    load(el, model, nav, 'GET');
  }
  if (fresh || !el.querySelector(':scope > .ui-spec')) {
    draw(el, model, nav);
  }
}
