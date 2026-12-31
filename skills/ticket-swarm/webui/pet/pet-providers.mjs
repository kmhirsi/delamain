import { AGY_EFFORTS, capEffort, MODEL_MAP } from '../../providers/antigravity.mjs';

const EFFORTS = ['low', 'medium', 'high', 'max'];
const AGY_MODELS = Object.values(MODEL_MAP);

const MODES = [
  { id: 'default', name: 'Ask first', hint: 'It asks before it changes a file or runs a command.' },
  { id: 'acceptEdits', name: 'Edits alone', hint: 'It changes files without asking, and asks for commands.' },
  { id: 'plan', name: 'Plan only', hint: 'It reads and plans, and changes nothing.' },
  { id: 'auto', name: 'Acts alone', hint: 'It works without asking, inside the rules of the repo.', free: true },
];

export const PROVIDERS = {
  claude: {
    name: 'Claude Code',
    models: [
      { id: 'haiku', name: 'Haiku', tier: 1, note: 'Fast and cheap. Good for questions and small edits.' },
      { id: 'sonnet', name: 'Sonnet', tier: 2, note: 'The everyday one. Good for most work.' },
      { id: 'opus', name: 'Opus', tier: 3, note: 'The strongest. Slower, and it costs the most.' },
    ],
    efforts: EFFORTS,
    modes: MODES,
    byPath: [],
    window: 200_000,
    defaults: { model: 'sonnet', effort: 'medium', mode: 'default' },
  },
  antigravity: {
    name: 'Antigravity',
    models: AGY_MODELS.map((id, at) => ({
      id,
      name: id.replace(/^gemini-4-/u, '').replace(/^./u, (c) => c.toUpperCase()),
      tier: at + 1,
      efforts: AGY_EFFORTS.filter((effort) => capEffort(effort, id) === effort),
      note: ['Fast and cheap.', 'The everyday one.', 'The strongest, and the slowest.'][at] ?? '',
    })),
    efforts: AGY_EFFORTS,
    modes: MODES,
    byPath: ['pdf'],
    window: 1_048_576,
    defaults: { model: AGY_MODELS[1], effort: 'medium', mode: 'default' },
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
  const model = pick(given.model, p.models, pick(from.model, p.models, p.defaults.model));
  const effort = pick(given.effort, p.efforts, pick(from.effort, p.efforts, p.defaults.effort));
  return {
    provider,
    model,
    effort: provider === 'antigravity' ? capEffort(effort, model) : effort,
    mode: pick(given.mode, p.modes, pick(from.mode, p.modes, p.defaults.mode)),
    ...(from.window || given.window
      ? { window: given.window ?? from.window, sized: given.window ? given.sized : from.sized }
      : {}),
  };
}

export const modelName = (provider, model) =>
  PROVIDERS[provider]?.models.find((entry) => entry.id === model)?.name ?? String(model);
