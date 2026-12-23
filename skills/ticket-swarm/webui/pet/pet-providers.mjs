import { AGY_MODELS, AGY_MODES } from './pet-agy.mjs';

const EFFORTS = ['low', 'medium', 'high', 'max'];

export const PROVIDERS = {
  claude: {
    name: 'Claude Code',
    models: [
      { id: 'haiku', name: 'Haiku', tier: 1, note: 'Fast and cheap. Good for questions and small edits.' },
      { id: 'sonnet', name: 'Sonnet', tier: 2, note: 'The everyday one. Good for most work.' },
      { id: 'opus', name: 'Opus', tier: 3, note: 'The strongest. Slower, and it costs the most.' },
    ],
    efforts: EFFORTS,
    modes: [
      { id: 'default', name: 'Ask first', hint: 'It asks before it changes a file or runs a command.' },
      { id: 'acceptEdits', name: 'Edits alone', hint: 'It changes files without asking, and asks for commands.' },
      { id: 'plan', name: 'Plan only', hint: 'It reads and plans, and changes nothing.' },
      { id: 'auto', name: 'Acts alone', hint: 'It works without asking, inside the rules of the repo.', free: true },
    ],
    defaults: { model: 'sonnet', effort: 'medium', mode: 'default' },
    can: { ask: true, steer: true, skills: true, inline: true, tasks: true, live: true },
  },
  antigravity: {
    name: 'Antigravity',
    models: AGY_MODELS.map((id, at) => ({
      id,
      name: id.replace(/^gemini-4-/u, '').replace(/^./u, (c) => c.toUpperCase()),
      tier: at + 1,
      note: ['Fast and cheap.', 'The everyday one.', 'The strongest, and the slowest.'][at] ?? '',
    })),
    efforts: EFFORTS,
    modes: [
      { id: AGY_MODES[0], name: 'Plan only', hint: 'It reads and plans, and changes nothing.' },
      {
        id: AGY_MODES[1],
        name: 'Acts alone',
        hint: 'It works without asking, inside the rules of the repo.',
        free: true,
      },
    ],
    defaults: { model: AGY_MODELS[1], effort: 'medium', mode: AGY_MODES[0] },
    can: { ask: false, steer: false, skills: false, inline: false, tasks: false, live: false },
  },
};

const ids = (list) => list.map((entry) => entry.id ?? entry);

const pick = (value, list, fallback) => (ids(list).includes(value) ? value : fallback);

export function providerOf(model) {
  return Object.keys(PROVIDERS).find((id) => ids(PROVIDERS[id].models).includes(model)) ?? null;
}

export function normalSettings(given = {}, base = null) {
  const wanted = Object.hasOwn(PROVIDERS, given.provider) ? given.provider : providerOf(given.model);
  const provider = wanted ?? base?.provider ?? 'claude';
  const p = PROVIDERS[provider];
  const from = base?.provider === provider ? base : p.defaults;
  return {
    provider,
    model: pick(given.model, p.models, pick(from.model, p.models, p.defaults.model)),
    effort: pick(given.effort, p.efforts, pick(from.effort, p.efforts, p.defaults.effort)),
    mode: pick(given.mode, p.modes, pick(from.mode, p.modes, p.defaults.mode)),
  };
}

export const modelName = (provider, model) =>
  PROVIDERS[provider]?.models.find((entry) => entry.id === model)?.name ?? String(model);
