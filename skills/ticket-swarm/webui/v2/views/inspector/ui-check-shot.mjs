import { h } from '../../shell/dom.mjs';
import { uiCheckTab } from './ui-check-tab.mjs';

const n = new URLSearchParams(location.search).get('n') ?? '';
const response = await fetch(`/ticket/ui-check?${new URLSearchParams({ n })}`);
const data = response.ok ? await response.json() : null;

const failed = (data?.screens ?? []).flatMap((s) => s.checks).filter((c) => c.state === 'fail').length;
const tab = h(
  'button',
  { type: 'button', role: 'tab', 'aria-selected': 'true' },
  'UI check',
  failed > 0 ? h('span', { class: 'badge', 'data-tone': 'red', 'data-badge': 'ui-check' }, String(failed)) : null,
);
document
  .getElementById('inspector')
  .replaceChildren(
    h('div', { class: 'tabs', role: 'tablist' }, tab),
    h('div', { class: 'tab-body', 'data-tab-body': 'UI check' }, uiCheckTab(data, {})),
  );

for (const img of document.images) {
  img.loading = 'eager';
}
await Promise.all([...document.images].map((img) => img.decode().catch(() => null)));
document.body.dataset.ready = '';
