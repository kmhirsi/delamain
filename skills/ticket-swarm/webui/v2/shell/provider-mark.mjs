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

export const modelsOf = (model, key) =>
  model?.runs?.find((r) => r.key === key)?.provider?.models ?? model?.provider?.models;
