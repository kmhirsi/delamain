import { chatBox } from '../../shell/chat-box.mjs';
import { chatOptions, chatRowOf, onChatFeed } from '../../shell/chat-feed.mjs';
import { chatLog, keyAnswers, sinceText } from '../../shell/chat-log.mjs';
import { ACTS, activityOf, mergeThread } from '../../shell/chat-model.mjs';
import { followChat, petPost } from '../../shell/chat-poll.mjs';
import { chatMenu, foldRow } from '../../shell/chat-menu.mjs';
import { btn } from '../../shell/code-block.mjs';
import { h, icon } from '../../shell/dom.mjs';
import { orb } from '../../shell/marks.mjs';
import { setOrb } from '../../shell/orb-loop.mjs';
import { petSees } from '../../shell/pet-context.mjs';
import { setHead, talkHead, talkLog } from '../../shell/talk.mjs';
import { CONTRACT } from '../../../plan/plan-stations.mjs';
import { plannerSettings } from './plan-box.mjs';

export const AGENTS = {
  plan: {
    name: 'Planner',
    role: 'Planner',
    asked: 'planner',
    about: 'The questions, the scope and the tickets',
    starters: ['What is the riskiest part of this plan?', 'What did we leave out?'],
  },
  ui: {
    name: 'UI',
    role: 'UI designer',
    asked: 'UI designer',
    about: 'What each screen looks like',
    starters: ['What is left to decide on these screens?', 'Which drawing differs most from the app today?'],
  },
  story: {
    name: 'UX',
    role: 'UX',
    asked: 'UX designer',
    about: 'How a person gets to it, and through it',
    starters: ['Walk me through it as a new user', 'Where could a person get stuck?'],
  },
  code: {
    name: 'Architecture',
    role: 'Architect',
    asked: 'architect',
    about: 'Where it goes in the code',
    starters: ['Why does it touch these files?', 'What is the riskiest part to build?'],
  },
};

const MODES = [
  {
    id: 'default',
    name: 'Proposes',
    hint: 'It reads, answers and proposes. Nothing in the contract changes until you accept.',
  },
  { id: 'auto', name: 'Acts alone', hint: 'Its changes to this view go in at once. Each can be undone.', free: true },
];
const MARKS = { need: 'need', work: 'work', fail: 'fail', done: 'done' };
const ACT = { need: 'need', work: 'think', fail: 'fail', new: 'done', done: 'idle' };
const SAYS = { need: 'asks you', work: 'working', fail: 'stopped' };
const TELLS = { need: 'Asks you', work: 'Working', fail: 'Stopped', new: 'New answer', done: 'Read' };

export const PLAN = 'plan';

const list = (value) => (Array.isArray(value) ? value : []);

export const agentChat = (plan, lens) => `${plan}-${lens}`;

export function agentOptions(options, provider) {
  const own = list(options?.providers).find(({ id }) => id === provider);
  return own ? { ...options, providers: [{ ...own, modes: MODES }] } : null;
}

export function agentWord(plan, lens, now = Date.now()) {
  const row = chatRowOf(agentChat(plan, lens));
  const word = SAYS[row?.at];
  if (!word) {
    return null;
  }
  return row.at === 'work'
    ? [`${word}${sinceText(row.began, now)}`, 'blue']
    : [word, row.at === 'fail' ? 'red' : 'amber'];
}

const outside = (chat) => Boolean(chat.thread?.meta?.outside && chat.thread.meta.busy);

const waitsOn = (thread) =>
  list(thread?.items).some((item) => item.state === 'open' && (item.kind === 'change' || item.kind === 'ask'));

export function planAgents({ plan, planner, act, stage = () => {}, usage = () => null, dress = () => {} }) {
  const chats = new Map();
  const seen = new Map();
  const kept = { unfolded: false };
  let at = null;
  let foot = null;
  let paused = false;
  let views = false;

  const model = (chat) => chat.thread?.settings?.model ?? planner()?.model;

  const settingsOf = (chat) => ({
    ...plannerSettings(planner()),
    effort: planner()?.effort ?? 'medium',
    mode: 'default',
    ...chat.thread?.settings,
  });

  const head = talkHead({ role: AGENTS.ui.role, model: planner()?.model, status: 'Ready', slot: true, acts: [] });
  const face = head.querySelector('.talk-face');
  const roleEl = head.querySelector('.talk-role');
  const chips = h('ul', { class: 'pet-chats', 'aria-label': 'The chats of the plan', hidden: true });
  const strip = h('div', { class: 'pf-agent-strip' });
  const seat = h('div', { class: 'pf-agent-log' });
  const under = h('div', { class: 'pf-agent-foot' });
  const boxSeat = h('div', { class: 'pf-agent-box' });
  const el = h(
    'aside',
    { class: 'pf-dock pf-agent ck-chat', 'aria-label': 'The agent of this view' },
    head,
    chips,
    strip,
    seat,
    under,
    boxSeat,
  );
  let faceFor = null;

  function markOf(lens) {
    const chat = chats.get(lens);
    const row = chatRowOf(agentChat(plan, lens));
    if (chat?.thread) {
      const { meta } = chat.thread;
      if (waitsOn(chat.thread)) {
        return 'need';
      }
      if (meta?.busy || chat.sending) {
        return 'work';
      }
    }
    if (chat && at === lens) {
      return chat.thread?.meta?.error ? 'fail' : 'done';
    }
    const mark = MARKS[row?.at] ?? 'done';
    return mark === 'done' && row && row.updated > (seen.get(lens) ?? row.updated) ? 'new' : mark;
  }

  function drawChips() {
    chips.hidden = !views;
    const marks = [PLAN, ...CONTRACT].map((lens) => [lens, markOf(lens)]);
    const key = JSON.stringify([at, marks]);
    if (chips.dataset.key === key) {
      return;
    }
    chips.dataset.key = key;
    chips.replaceChildren(
      ...marks.map(([lens, mark], n) => {
        const { name, role, asked } = AGENTS[lens];
        return h(
          'li',
          { class: 'pet-chat', 'data-mark': mark, 'data-act': ACT[mark], 'data-here': lens === at ? '' : null },
          btn(
            `${role}. ${TELLS[mark]}`,
            [h('i', { 'aria-hidden': 'true' }), h('span', {}, name)],
            () => open(lens, { focus: true }),
            {
              cls: 'ghost pet-chat-open',
              title: `Talk to the ${asked}. The page stays where it is.${n > 0 ? ` Alt+${n} opens its view too.` : ''}`,
              props: { 'aria-pressed': String(lens === at), 'data-item': `agent:${lens}` },
            },
          ),
        );
      }),
    );
  }

  function drawHead(chat, now = activityOf(chat.thread, { sending: chat.sending })) {
    const text = now.act === 'need' ? now.text.split(':')[0] : now.text;
    const { meta } = chat.thread ?? {};
    const waits = now.act !== 'need' && !meta?.busy && waitsOn(chat.thread);
    roleEl.textContent = ` · ${AGENTS[chat.lens].role}`;
    const asks = !waits && now.act !== 'need' && !meta?.busy ? (chat.cards?.asks ?? '') : '';
    const calls = waits || Boolean(asks);
    setHead(head, {
      act: calls ? 'need' : now.act,
      status: waits ? 'A change waits for you' : asks || `${text}${sinceText(meta?.busy ? meta.began : 0)}`,
    });
    folds.draw(kept.unfolded);
    const wears = `${model(chat)}:${chat.lens}`;
    if (faceFor?.key !== wears) {
      faceFor = { key: wears, orb: orb({ model: model(chat), role: 'agent', size: 20, act: 'resting' }) };
      face.replaceChildren(faceFor.orb);
    }
    setOrb(faceFor.orb, { act: (calls ? ACTS.need : (ACTS[now.act] ?? ACTS.idle)).orb });
  }

  function drawChat(chat) {
    const now = activityOf(chat.thread, { sending: chat.sending });
    chat.talk.draw(now);
    dress(chat.log);
    if (chat.lens === at) {
      drawHead(chat, now);
      seen.set(chat.lens, chatRowOf(agentChat(plan, chat.lens))?.updated ?? 0);
    }
    drawChips();
    chat.box.draw();
    if (chat.box.queued() && !chat.sending && !outside(chat)) {
      void chat.box.send();
    }
  }

  function told(chat, answer) {
    if (answer.error) {
      chat.error = answer.error;
    }
    drawChat(chat);
    return !answer.error;
  }

  async function submit(chat, message, shown) {
    if (chat.sending) {
      return false;
    }
    Object.assign(chat, {
      sending: true,
      pending: shown ?? null,
      sentCount: chat.thread?.items?.length ?? 0,
      error: '',
    });
    drawChat(chat);
    chat.log.scrollTop = chat.log.scrollHeight;
    const role = { plan, lens: chat.lens };
    const answer = await petPost('/pet/send', { ...message, id: null, role, settings: settingsOf(chat) });
    chat.sending = false;
    if (answer.error) {
      chat.pending = null;
    }
    return told(chat, answer);
  }

  async function reply(chat, ask, choice, answers) {
    if (chat.replied.has(ask)) {
      return;
    }
    chat.replied.set(ask, choice);
    drawChat(chat);
    const body = { id: agentChat(plan, chat.lens), ask, choice, ...(answers ? { answers } : {}) };
    if (!told(chat, await petPost('/pet/answer', body))) {
      chat.replied.delete(ask);
      drawChat(chat);
    }
  }

  async function onChange(chat, what, given) {
    if (what === 'show') {
      act.show(given);
      return;
    }
    if (what === 'stop-drawing') {
      act.stopDrawing(given);
      return;
    }
    if (chat.acting.has(given)) {
      return;
    }
    chat.acting.set(given, what);
    chat.error = '';
    drawChat(chat);
    const answer = await petPost(`/pet/change/${what}`, { chat: agentChat(plan, chat.lens), id: given });
    chat.acting.delete(given);
    if (told(chat, answer)) {
      act.changed();
    }
  }

  async function pick(chat, { provider: _provider, ...change }) {
    if (chat.lens === PLAN && (change.model || change.effort)) {
      act.pick(change);
    }
    if (chat.thread) {
      chat.thread = { ...chat.thread, settings: { ...settingsOf(chat), ...change } };
    }
    drawChat(chat);
    told(chat, await petPost('/pet/set', { id: agentChat(plan, chat.lens), ...change }));
  }

  const emptyOf = (chat) => {
    const { role, asked, about, starters } = AGENTS[chat.lens];
    chat.empty ??= h(
      'div',
      { class: 'ck-empty' },
      h(
        'div',
        { class: 'ck-empty-top' },
        orb({ model: model(chat), role: 'agent', size: 36, act: 'resting' }),
        h('h3', {}, asked === 'architect' ? role : asked, h('span', {}, `${about}. A question changes nothing.`)),
      ),
      h(
        'div',
        { class: 'ck-starters' },
        ...starters.map((text) => btn(text, text, () => chat.box.fill(text), { cls: '' })),
      ),
    );
    return chat.empty;
  };

  const anew = (chat) => void submit(chat, { text: '', skill: 'clear', attach: {} }, { text: '', attach: [] });

  function make(lens) {
    const log = talkLog({ tabindex: 0, 'aria-label': `The chat with the ${AGENTS[lens].role}` });
    const chat = {
      lens,
      log,
      thread: null,
      error: '',
      sending: false,
      pending: null,
      sentCount: 0,
      folds: {},
      cache: new Map(),
      replied: new Map(),
      acting: new Map(),
    };
    chat.talk = chatLog(log, {
      key: () => `${agentChat(plan, lens)}:${chat.born ?? 0}`,
      thread: () => chat.thread,
      sending: () => chat.sending,
      pending: () => chat.pending,
      error: () => chat.error,
      unfolded: () => kept.unfolded,
      model: () => model(chat),
      folds: () => chat.folds,
      cache: () => chat.cache,
      replied: () => chat.replied,
      acting: (id) => chat.acting.get(id) ?? null,
      root: () => chatOptions()?.root ?? '',
      reply: (id, choice, answers) => void reply(chat, id, choice, answers),
      change: (what, given) => void onChange(chat, what, given),
      stopTask: (task) => void stopTask(chat, task),
      before: () => chat.cards?.before ?? [],
      after: () => chat.cards?.after ?? [],
      empty: () => emptyOf(chat),
      waits: () => !chat.thread && !chat.error,
      tick: () => lens === at && drawHead(chat),
    });
    chat.box = chatBox({
      view: () => AGENTS[lens].name,
      options: () => agentOptions(chatOptions(), settingsOf(chat).provider),
      settings: () => settingsOf(chat),
      thread: () => chat.thread,
      busy: () => Boolean(chat.thread?.meta?.busy),
      sending: () => chat.sending,
      queues: () => outside(chat),
      planUsage: usage,
      fail: (text) => {
        chat.error = text;
        drawChat(chat);
      },
      send: (message, shown) => submit(chat, message, shown),
      stop: () => void petPost('/pet/stop', { id: agentChat(plan, lens) }).then((answer) => told(chat, answer)),
      pick: (change) => void pick(chat, change),
      newChat: () => anew(chat),
      showOutput: (task) => chat.talk.showOutput(task),
      stopTask: (task) => void stopTask(chat, task),
      changed: () => drawChat(chat),
    });
    chat.box.input.id = lens === PLAN ? 'plan-ask' : `plan-ask-${lens}`;
    chat.box.el.setAttribute('data-planner', '');
    chat.box.input.setAttribute('data-item', 'ask');
    chat.box.input.setAttribute('aria-label', `Message the ${AGENTS[lens].role}`);
    chat.poll = followChat({
      onGone: () => {
        chat.error = 'This plan is gone.';
        drawChat(chat);
      },
      onFail: (text) => {
        if (!chat.thread) {
          chat.error = text;
          drawChat(chat);
        }
      },
      onThread: (answer) => {
        if (!chat.thread) {
          chat.error = '';
        }
        chat.thread = mergeThread(chat.thread, answer);
        if (chat.pending && chat.thread.items.slice(chat.sentCount).some((item) => item.kind === 'you')) {
          chat.pending = null;
        }
        drawChat(chat);
      },
    });
    return chat;
  }

  async function stopTask(chat, task) {
    told(chat, await petPost('/pet/task', { id: agentChat(plan, chat.lens), task: task.id }));
  }

  function chatOf(lens) {
    if (!chats.has(lens)) {
      chats.set(lens, make(lens));
    }
    return chats.get(lens);
  }

  function open(lens, { focus = false } = {}) {
    const chat = chatOf(lens);
    if (at !== lens) {
      chats.get(at)?.poll.stop();
      at = lens;
      seat.replaceChildren(chat.log);
      boxSeat.replaceChildren(chat.box.el);
      el.dataset.lens = lens;
      el.setAttribute('aria-label', AGENTS[lens].role);
      chat.poll.start({ plan, lens });
      drawChat(chat);
      chat.log.scrollTop = chat.log.scrollHeight;
      foot?.();
    }
    if (focus) {
      chat.box.input.focus({ preventScroll: true });
    }
  }

  const folds = foldRow(() => {
    kept.unfolded = !kept.unfolded;
    for (const chat of chats.values()) {
      chat.folds = {};
    }
    drawChat(chats.get(at));
  });
  const newBtn = btn('New chat', icon('plus'), () => anew(chats.get(at)));
  head.querySelector('.talk-acts').append(newBtn, chatMenu(folds.row));

  el.addEventListener('keydown', (e) => {
    const chat = chats.get(at);
    if (e.key === 'Escape' && !e.defaultPrevented && chat.thread?.meta?.busy) {
      e.preventDefault();
      void petPost('/pet/stop', { id: agentChat(plan, at) }).then((answer) => told(chat, answer));
      return;
    }
    keyAnswers(e, chat.thread, (...given) => void reply(chat, ...given));
  });

  onChatFeed(() => {
    if (!el.isConnected) {
      chats.get(at)?.poll.stop();
      paused = Boolean(at);
      return;
    }
    drawChips();
    stage();
    if (at) {
      chats.get(at).box.draw();
    }
  });

  return {
    el,
    open,
    lens: () => at,
    box: () => chatOf(at ?? PLAN).box,
    under(lens, { sees, foot: draw, cards = null, contract = true }) {
      petSees(AGENTS[lens].name, sees);
      views = contract;
      foot = () => {
        under.replaceChildren(...(at === lens ? draw() : [away(lens)]).filter(Boolean));
        strip.replaceChildren(...[at === lens ? cards?.strip : null].filter(Boolean));
      };
      foot();
      chatOf(lens).cards = cards;
      drawChat(chatOf(lens));
    },
    wake() {
      if (paused) {
        paused = false;
        chats.get(at).poll.start({ plan, lens: at });
      }
    },
  };

  function away(lens) {
    return h(
      'p',
      { class: 'pf-agent-away' },
      `The page shows ${AGENTS[lens].name}.`,
      btn(`Talk about ${AGENTS[lens].name}`, `Talk about ${AGENTS[lens].name}`, () => open(lens, { focus: true }), {
        cls: 'ghost pf-link',
      }),
    );
  }
}
