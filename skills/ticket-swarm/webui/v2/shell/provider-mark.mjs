// Which Provider a run or chat uses: its tag with the mode, and the model list that names its tiers.
import { h, icon } from './dom.mjs';
import { TURBO_WARNING } from '../views/feature/provider-pick.mjs';

/** The mode of a session: a **Turbo** warning, else its plain name; null when not known. */
function modeMark(mode) {
  if (mode === 'turbo') {
    return h('span', { class: 'turbo-warning', title: TURBO_WARNING, 'aria-label': TURBO_WARNING }, '⚠ Turbo');
  }
  return mode ? h('span', { class: 'provider-mode' }, mode) : null;
}

/** The icon, name and mode of `provider`; null with none. */
export const providerTag = (provider) =>
  provider
    ? h(
        'span',
        { class: 'provider-tag', 'data-provider': provider.id, title: provider.displayName },
        icon(`provider-${provider.id}`),
        provider.displayName,
        modeMark(provider.mode),
      )
    : null;

/** The runs of `feature`: its own, its catch-up and those that hold one of its tickets. */
export function featureRuns(feature, model) {
  const own = new RegExp(`^p${feature.n}(?:-catchup)?$`, 'u');
  const held = new Set((feature.tickets ?? []).map((t) => t.run));
  return (model.runs ?? []).filter((r) => own.test(r.key) || held.has(r.key));
}

/** One tag for each Provider of `runs`. */
export const providerTags = (runs) =>
  [...new Map(runs.filter((r) => r.provider).map((r) => [r.provider.id, r.provider])).values()].map((p) =>
    providerTag(p),
  );

/** The models of the Provider of run `key`, else of the default one. */
export const modelsOf = (model, key) =>
  model?.runs?.find((r) => r.key === key)?.provider?.models ?? model?.provider?.models;
