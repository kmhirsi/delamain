import { h, icon } from '../../shell/dom.mjs';
import { orb } from '../../shell/marks.mjs';
import { setOrb } from '../../shell/orb-loop.mjs';
import { agentAct } from '../../shell/orb-act.mjs';
import { D, agentState, who } from './git-state.mjs';

const FLOATS = 24;
const SMALL = 20;
const kept = new Map();
const RESTING = { paused: 'paused', done: 'done', stopped: 'resting' };

const liveOf = ({ agent }) =>
  (D.app?.hive?.agents ?? []).find(
    (one) => one.ticket === agent.ticket && one.role === agent.role && (!agent.key || one.key === agent.key),
  );

export function orbOf(p, size, slot) {
  const [word, tone, mark] = agentState(p);
  const live = liveOf(p);
  const act = RESTING[p.agent.state] ?? agentAct(live ?? {});
  const key = `${slot}|${p.id}|${size}`;
  let el = kept.get(key);
  if (el) {
    setOrb(el, { act });
  } else {
    el = orb({ model: live?.model, role: p.agent.role, size, act, id: `git#${p.id}`, floats: size > FLOATS });
    el.removeAttribute('title');
    kept.set(key, el);
  }
  return h(
    'span',
    {
      class: 'g-orbit',
      'data-tone': tone,
      'data-small': size === SMALL ? '' : null,
      title: `${who(p.agent)}, ${word}`,
    },
    el,
    h('i', { class: `g-orb-st c-${tone}` }, icon(mark)),
  );
}

export function orbButton(p, size, slot) {
  const words = `${who(p.agent)}, ${agentState(p)[0]}`;
  return h(
    'button',
    { type: 'button', class: 'g-orb-btn', 'data-act': 'agent', 'data-arg': p.id, title: words, 'aria-label': words },
    orbOf(p, size, slot),
  );
}
