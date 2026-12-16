import { h, icon } from './dom.mjs';
import { TURBO_WARNING } from '../views/feature/provider-pick.mjs';

function modeMark(mode) {
  if (mode === 'turbo') {
    return h('span', { class: 'turbo-warning', title: TURBO_WARNING, 'aria-label': TURBO_WARNING }, '⚠ Turbo');
  }
  return mode ? h('span', { class: 'provider-mode' }, mode) : null;
}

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

export function featureRuns(feature, model) {
  const own = new RegExp(`^p${feature.n}(?:-catchup)?$`, 'u');
  const held = new Set((feature.tickets ?? []).map((t) => t.run));
  return (model.runs ?? []).filter((r) => own.test(r.key) || held.has(r.key));
}

export const providerTags = (runs) =>
  [...new Map(runs.filter((r) => r.provider).map((r) => [r.provider.id, r.provider])).values()].map((p) =>
    providerTag(p),
  );

export const modelsOf = (model, key) =>
  model?.runs?.find((r) => r.key === key)?.provider?.models ?? model?.provider?.models;
