import { runCli } from '../server/webui-private.mjs';
import { ActionError } from '../server/webui-http.mjs';
import { runsOf } from '../codebase/webui-codebase-runs.mjs';
import { isMapSource } from '../codebase/webui-codebase-shards.mjs';
import { rulesFound, rulesGiven, tryRule } from './setup-rules.mjs';
import { readState, setupBrief, STEPS, stepsOf, whoOf, writeState, writeStep } from './setup-state.mjs';
import {
  ACCEPT,
  factsFor,
  isPrivate,
  lostDraft,
  saveSetup,
  setupChanges,
  trackedIn,
  whoFacts,
  whoWords,
  WORK,
} from './setup-work.mjs';

const FREE = new Set(['health', 'ui', 'rules']);
const PAID = new Set(['map', 'stories']);
const MODES = new Set(['stop', 'all']);
const PER_MINUTE = 120;
const WHO_KEPT_MS = 30e3;
const USD = { map: 0.0009, stories: 0.003 };
const known = new Set(STEPS.map((step) => step.id));

const inWords = (error) => String(error?.message ?? error).slice(0, 1200);

export function estimates(files) {
  const priced = (id, least) => ({
    minutes: Math.max(least, Math.round(files / PER_MINUTE)),
    usd: Math.max(0.1, Math.round(files * USD[id] * 10) / 10),
  });
  return {
    map: priced('map', 2),
    stories: { ...priced('stories', 3), minutes: Math.min(15, Math.max(3, Math.round(files / 190))) },
  };
}

export function setupEngine({
  root,
  changed = () => {},
  saved = async () => {},
  run = runCli(root),
  work = WORK,
  accept = ACCEPT,
}) {
  const live = { step: null, from: 0, trying: null, who: null };
  const counted = { files: null };

  const running = () => live.step;

  const count = async () => {
    counted.files = (await trackedIn(root)).filter(isMapSource).length;
    return counted.files;
  };

  const costsNothing = (id) => FREE.has(id) || (PAID.has(id) && counted.files === 0);

  function keep(id, { state, result = null, data, costUsd }, more = {}) {
    writeStep(root, id, {
      state,
      result,
      error: null,
      ms: Date.now() - live.from,
      endedAt: new Date().toISOString(),
      ...(data === undefined ? {} : { data }),
      ...(costUsd === undefined ? {} : { costUsd }),
      ...more,
    });
  }

  const current = () => {
    const { steps, at } = stepsOf(root, live.step);
    return steps[at];
  };

  function goOn() {
    const state = readState(root);
    const next = current();
    if (live.step || next.state !== 'next' || state?.finishedAt) {
      return;
    }
    if (costsNothing(next.id) || (state.mode === 'all' && PAID.has(next.id))) {
      void start(next.id, {});
    }
  }

  async function take(id, input) {
    const old = readState(root)?.steps[id] ?? {};
    const spent = old.ms ?? 0;
    const done = await accept[id]({ root, run, input, state: readState(root) });
    writeStep(root, id, { ...done, error: null, ms: spent, costUsd: old.costUsd ?? 0 });
  }

  async function start(id, input) {
    live.step = id;
    live.from = Date.now();
    writeState(root, { later: false });
    changed();
    try {
      const done = await work[id]({ root, run, input, state: readState(root) });
      keep(id, done);
      if (done.state === 'review' && readState(root).mode === 'all' && accept[id]) {
        await take(id, id === 'rules' ? { rules: done.data.rules } : {});
      }
    } catch (error) {
      keep(id, { state: 'failed' }, { error: inWords(error) });
    }
    await count();
    live.step = null;
    void saved();
    changed();
    goOn();
  }

  function begin(id, input = {}) {
    if (live.step) {
      throw new ActionError('Delamain still works on the step before. Wait for it, or stop it.');
    }
    if (!work[id]) {
      throw new ActionError('There is no such step.');
    }
    if (id !== 'who' && whoOf(root) === null) {
      throw new ActionError('First say who sees Delamain in this repo.');
    }
    void start(id, input);
  }

  async function confirm(id, input = {}) {
    if (live.step) {
      throw new ActionError('Delamain still works. Wait for it to end.');
    }
    if (!accept[id]) {
      throw new ActionError('This step has nothing to accept.');
    }
    if (id === 'rules') {
      restWhileTrying();
    }
    const given = id === 'rules' ? { rules: rulesGiven(input.rules) } : input;
    if (id === 'rules' && !given.rules) {
      throw new ActionError('Give each rule one command, on one line.');
    }
    await take(id, given);
    changed();
    goOn();
  }

  function skip(id) {
    if (!known.has(id) || id === 'who') {
      throw new ActionError('This step cannot be skipped.');
    }
    if (live.step === id) {
      throw new ActionError('Stop this step before you skip it.');
    }
    writeStep(root, id, { state: 'skipped', result: 'Skipped for now', error: null });
    changed();
    goOn();
  }

  function restWhileTrying() {
    if (live.trying) {
      throw new ActionError('The rules still run. Wait for them to end.');
    }
  }

  async function tryRules(input) {
    const rules = rulesGiven(input.rules) ?? rulesFound(root);
    const stopped = new AbortController();
    live.trying = stopped;
    const told = rules.map(({ name, command, from }) => ({ name, command, from, on: true, trying: 'waits' }));
    const show = () => {
      writeStep(root, 'rules', { data: { rules: told } });
      changed();
    };
    try {
      show();
      for await (const rule of told) {
        rule.trying = 'runs';
        Object.assign(live, { ruleFrom: Date.now(), ruleSays: null });
        show();
        const tried = await tryRule(root, rule, {
          signal: stopped.signal,
          says: (line) => {
            live.ruleSays = line;
          },
        });
        if (stopped.signal.aborted) {
          break;
        }
        delete rule.trying;
        Object.assign(rule, { tried, on: tried.ok });
        show();
      }
    } finally {
      live.trying = null;
      changed();
    }
  }

  function setMode(mode) {
    if (!MODES.has(mode)) {
      throw new ActionError('The mode is stop or all.');
    }
    writeState(root, { mode });
    changed();
    goOn();
  }

  const mark = (change) => {
    writeState(root, change);
    changed();
  };

  const acts = {
    run: ({ step, input }) => begin(step, input),
    accept: async ({ step, input }) => confirm(step, input),
    skip: ({ step }) => skip(step),
    again: ({ step }) => {
      writeStep(root, step, { state: 'next', error: null });
      begin(step);
    },
    try: ({ input = {} }) => {
      restWhileTrying();
      void tryRules(input);
    },
    'stop-try': () => live.trying?.abort(),
    mode: ({ mode }) => setMode(mode),
    save: async () => {
      await saveSetup(root);
      changed();
    },
    later: () => mark({ later: true }),
    close: () => mark({ closed: true }),
    open: () => mark({ closed: false, later: false, finishedAt: null }),
    finish: () => mark({ finishedAt: new Date().toISOString() }),
  };

  function tryingNow(rule) {
    if (!live.trying) {
      return { trying: undefined };
    }
    return rule.trying === 'runs' ? { ranMs: Date.now() - live.ruleFrom, says: live.ruleSays } : {};
  }

  const dataOf = (state, id) => {
    const data = state?.steps[id]?.data ?? null;
    if (id !== 'rules' || !data?.rules) {
      return data;
    }
    return { ...data, rules: data.rules.map((rule) => Object.assign(rule, tryingNow(rule))) };
  };

  const runNow = () => {
    if (!PAID.has(live.step)) {
      return null;
    }
    const one = runsOf(root).find((record) => record.kind === live.step);
    if (one?.status !== 'running') {
      return null;
    }
    const { id, steps, costUsd, tokens, files, startedAt, share = null, now } = one;
    return { id, steps: steps.filter((step) => step.id !== 'review'), costUsd, tokens, files, startedAt, share, now };
  };

  function whoNow() {
    if (!live.who || Date.now() - live.who.at > WHO_KEPT_MS) {
      live.who = { at: Date.now(), facts: whoFacts(root) };
    }
    return live.who.facts;
  }

  async function read() {
    const state = readState(root);
    const { steps, at } = stepsOf(root, live.step);
    const step = steps[at];
    const review = step.state === 'review' && lostDraft(root, step.id);
    if (review) {
      writeStep(root, step.id, { state: 'next', error: 'The draft is gone. Run this step again.' });
      return read();
    }
    counted.files ??= await count();
    const [who, facts, unsaved] = await Promise.all([
      step.id === 'who' ? whoNow() : null,
      step.state === 'review' ? factsFor(root, step.id) : null,
      step.id === 'build' ? setupChanges(root) : null,
    ]);
    return {
      started: state !== null,
      finished: Boolean(state?.finishedAt),
      closed: Boolean(state?.closed),
      mode: state?.mode ?? 'stop',
      private: isPrivate(root),
      whoWords: whoWords(root, state),
      files: counted.files,
      estimates: estimates(counted.files),
      steps: steps.map((one) => Object.assign(one, { data: dataOf(state, one.id) })),
      at,
      trying: live.trying !== null,
      who,
      facts,
      unsaved,
      run: runNow(),
      from: live.step ? new Date(live.from).toISOString() : null,
      failing: (state?.rules ?? []).filter((one) => one.tried?.ok === false && !one.tried.missing),
      spentUsd: steps.reduce((sum, one) => sum + (one.costUsd ?? 0), 0),
      spentMs: steps.reduce((sum, one) => sum + (one.ms ?? 0), 0),
    };
  }

  async function act(body) {
    if (!Object.hasOwn(acts, body?.act)) {
      throw new ActionError('There is no such action.');
    }
    await count();
    live.who = null;
    await acts[body.act](body);
    return read();
  }

  return { read, act, running, brief: () => setupBrief(root, live.step) };
}
