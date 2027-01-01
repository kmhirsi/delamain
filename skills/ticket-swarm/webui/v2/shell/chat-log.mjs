import { activityOf, changesOf, filesOf, onlyNews, openAsk } from './chat-model.mjs';
import { stepCtx } from './chat-steps.mjs';
import { actingOn } from './drafts.mjs';
import { answerOf } from './failure.mjs';
import { openFile as openInFiles } from './editor-seat.mjs';
import { openOutputViewer } from './file-viewer.mjs';
import { keyedAnswer } from './talk-question.mjs';
import { noteLine, sayBlock, talkItem, workingLine, youBubble } from './talk.mjs';

const TICK_MS = 1000;
const SHOW_AFTER_S = 3;
const CARDS = new Set(['proposed', 'change']);

const TEXT_FIELDS = 'input, textarea, select, [contenteditable]';
const ANSWER_KEYS = { y: 'yes', a: 'always', n: 'no' };

export function keyAnswers(e, thread, reply) {
  const ask = openAsk(thread);
  if (!ask || e.ctrlKey || e.metaKey || e.altKey || e.target.matches(TEXT_FIELDS)) {
    return;
  }
  const picked = ask.questions ? keyedAnswer(ask, e.key) : null;
  const choice = ask.questions ? null : ANSWER_KEYS[e.key.toLowerCase()];
  if (picked) {
    e.preventDefault();
    reply(ask.id, 'answered', [picked]);
  } else if (choice && (choice !== 'always' || ask.always)) {
    e.preventDefault();
    reply(ask.id, choice);
  }
}

const lastYou = (items) => items.findLast((item) => item.kind === 'you');

export function sinceText(began, now = Date.now()) {
  const seconds = Math.floor((now - began) / 1000);
  if (!began || seconds < SHOW_AFTER_S) {
    return '';
  }
  return ` · ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export function askedSteps(thread) {
  const ids = new Set();
  for (const item of thread?.items ?? []) {
    if (item.kind === 'ask' && item.state === 'open' && item.step?.id) {
      ids.add(item.step.id);
    }
  }
  return ids;
}

function sync(parent, want) {
  let at = parent.firstChild;
  for (const el of want) {
    if (el === at) {
      at = at.nextSibling;
    } else {
      parent.insertBefore(el, at);
    }
  }
  while (at) {
    const next = at.nextSibling;
    at.remove();
    at = next;
  }
}

export function chatLog(log, host) {
  const nodes = new Map();
  const tail = { pending: null, live: null, error: null };
  let logFor = null;
  let ticks = null;

  const taskOf = (id) => host.thread()?.meta?.tasks?.find((task) => task.id === id) ?? null;

  function openFile(file, opts = {}) {
    return openInFiles(file, {
      ...opts,
      change: changesOf(host.thread()?.items).get(file) ?? null,
      root: host.root(),
    });
  }

  function showOutput(task) {
    const { id } = host.thread();
    return openOutputViewer(task, {
      read: async () =>
        answerOf(await fetch(`/pet/task-output?id=${encodeURIComponent(id)}&task=${encodeURIComponent(task.id)}`)),
    });
  }

  function ctxNow() {
    const waiting = askedSteps(host.thread());
    return stepCtx({
      known: filesOf(host.thread()?.items),
      folds: host.folds(),
      cache: host.cache(),
      unfolded: host.unfolded(),
      tray: true,
      model: host.model(),
      openFile,
      taskOf,
      waits: (id) => waiting.has(id),
      replied: (id) => host.replied().get(id) ?? null,
      drafting: actingOn,
      acting: (id) => host.acting?.(id) ?? null,
      stopTask: host.stopTask,
      showOutput,
      keys: true,
    });
  }

  function itemEl(given, at, ctx) {
    const before = (host.thread()?.items ?? []).slice(0, at);
    const item = given.kind === 'you' ? onlyNews(given, lastYou(before)) : given;
    return talkItem(item, {
      key: `${host.key()}:${at}`,
      onReply: host.reply,
      onDraft: host.draft,
      onOffer: host.offer,
      onGo: host.go,
      onAct: host.act,
      onFeature: host.feature,
      onChange: host.change,
      ctx,
    });
  }

  function kept(slot, key, make) {
    if (tail[slot]?.key !== key) {
      tail[slot] = { key, el: make() };
    }
    return tail[slot].el;
  }

  function liveEl(now) {
    const meta = host.thread()?.meta;
    if (!host.sending() && !meta?.busy) {
      return null;
    }
    if (!host.sending() && meta.draft) {
      return kept('live', `draft|${meta.draft}`, () => sayBlock(meta.draft, { draft: true }));
    }
    if (now.act === 'need') {
      return null;
    }
    const el = kept('live', `${now.act}|${now.text}|${host.model()}`, () =>
      workingLine(now.text, host.model(), now.act),
    );
    el.lastElementChild.textContent = `${now.text}${sinceText(meta?.busy ? meta.began : 0)}`;
    return el;
  }

  function sentOn(item) {
    if (item.kind === 'ask') {
      return host.replied().get(item.id) ?? '';
    }
    return CARDS.has(item.kind) ? (actingOn(item.id) ?? host.acting?.(item.id) ?? '') : '';
  }

  function tick(now) {
    const busy = Boolean(host.thread()?.meta?.busy);
    if (busy && !ticks) {
      ticks = setInterval(() => {
        if (log.isConnected && !document.hidden) {
          liveEl(activityOf(host.thread(), { sending: host.sending() }));
          host.tick?.();
        }
      }, TICK_MS);
    } else if (!busy && ticks) {
      clearInterval(ticks);
      ticks = null;
    }
    return liveEl(now);
  }

  function draw(now = activityOf(host.thread(), { sending: host.sending() })) {
    const items = host.thread()?.items ?? [];
    const fresh = host.key() !== logFor;
    if (fresh) {
      logFor = host.key();
      nodes.clear();
    }
    const ctx = ctxNow();
    const tasks = (host.thread()?.meta?.tasks ?? []).map((task) => `${task.id}:${task.state}`).join(',');
    const waiting = [...askedSteps(host.thread())].join(',');
    const want = [];
    for (const [at, item] of items.entries()) {
      const live = item.kind === 'work' || item.kind === 'note' ? `${tasks}|${waiting}` : '';
      const sig = `${item.kind}|${item.rev}|${host.unfolded()}|${live}|${sentOn(item)}`;
      if (nodes.get(at)?.sig !== sig) {
        nodes.set(at, { sig, el: itemEl(item, at, ctx) });
      }
      want.push(nodes.get(at).el);
    }
    for (const at of nodes.keys()) {
      if (at >= items.length) {
        nodes.delete(at);
      }
    }
    const pending = host.pending();
    if (pending) {
      want.push(kept('pending', pending, () => youBubble(onlyNews(pending, lastYou(items)), ctx)));
    }
    want.push(tick(now));
    const error = host.error();
    if (error) {
      want.push(kept('error', error, () => noteLine(error, 'bad')));
    }
    const shown = [...(host.before?.() ?? []), ...want, ...(host.after?.() ?? [])].filter(Boolean);
    const atEnd = fresh || log.scrollHeight - log.scrollTop - log.clientHeight < 40;
    sync(log, shown.length > 0 || host.waits() ? shown : [host.empty()].filter(Boolean));
    if (atEnd) {
      log.scrollTop = log.scrollHeight;
    }
  }

  return { draw, showOutput };
}
