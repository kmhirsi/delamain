import { h } from '../../shell/dom.mjs';
import { byNeed, chatsNow, homeRows, plansNow } from '../../shell/plan-feed.mjs';
import { PLAN_ORB, fill, planOrb, planRows, planSwitch } from '../../shell/plan-orbs.mjs';

const state = { open: false, parts: null };

const title = (words) => h('h2', { class: 'caps' }, words);

function build() {
  const list = h('ul', { class: 'plan-list' });
  const rest = h('button', { type: 'button', class: 'plan-rest', 'data-item': 'plans-rest', hidden: true });
  rest.setAttribute('aria-expanded', 'false');
  rest.addEventListener('click', () => {
    const before = list.children.length;
    state.open = true;
    drawPlans();
    list.children[before]?.querySelector('a').focus({ preventScroll: true });
  });
  const chips = planSwitch('Features in planning, short');
  const chats = planSwitch('Live chats');
  state.parts = {
    rows: planRows(),
    list,
    rest,
    chips,
    chats,
    plansEl: h(
      'section',
      { class: 'home-plans', 'aria-label': 'Features in planning' },
      h('header', {}, title('In planning'), h('a', { href: '#plan' }, 'All plans')),
      list,
      rest,
    ),
    stripEl: h(
      'section',
      { class: 'home-strip', 'aria-label': 'Features in planning' },
      title('In planning'),
      chips.el,
    ),
    chatsEl: h(
      'section',
      { class: 'home-plans', 'aria-label': 'Live chats' },
      h('header', {}, title('Chats')),
      chats.el,
    ),
  };
  return state.parts;
}

function drawPlans() {
  const { rows, list, rest } = state.parts;
  const { shown, rest: folded } = homeRows(plansNow(), state.open);
  fill(list, rows(shown));
  rest.hidden = folded.length === 0;
  const names = folded.map(({ name }) => name).join(', ');
  const key = JSON.stringify(folded.map(({ id, name, state: at, at: station }) => [id, name, at, station]));
  if (rest.dataset.key !== key) {
    rest.dataset.key = key;
    rest.replaceChildren(
      ...folded.slice(0, 4).map((plan) => planOrb(plan, PLAN_ORB.small)),
      h('span', {}, `${folded.length} more: ${names}`),
    );
  }
}

export function homePlans() {
  const { plansEl, stripEl, chatsEl, chips, chats } = state.parts ?? build();
  const plans = byNeed(plansNow());
  const live = chatsNow();
  plansEl.hidden = plans.length === 0;
  stripEl.hidden = plans.length === 0;
  chatsEl.hidden = live.length === 0;
  drawPlans();
  chips.draw({ plans });
  chats.draw({ plans: [], chats: live });
  return [stripEl, plansEl, chatsEl];
}
