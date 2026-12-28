import { counts } from '../../health/index.mjs';

export const PART_CHECKS = {
  health: ['agent-cli', 'agent-signin', 'webui-skills', 'agent-definitions', 'own-copies', 'gh-login', 'claude-md'],
  map: ['map-doc'],
  stories: ['stories-doc'],
  ui: ['design-spec', 'design-report'],
  rules: ['lint-strict'],
  board: ['board-config', 'triage-labels'],
};

const FINE = { health: 'Agents can work here', ui: 'Read and saved', board: 'It has all that Delamain needs' };

const plural = (n, one, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
const listed = (detail, before) => detail.slice(detail.indexOf(before) + before.length).split(', ').length;
const upper = (text) => `${text.slice(0, 1).toUpperCase()}${text.slice(1)}`;

const SAID = {
  'own-copies': ({ choice }) => choice && `${choice.old ? 'Old copies' : 'Copies'} of Delamain are in git`,
  'map-doc': ({ detail }) =>
    detail.includes('form Architecture cannot draw') && 'The map is in an old form: no file is on it',
  'design-spec': () => 'How it looks was never read',
  'design-report': () => 'How it looks was never read',
  'lint-strict': ({ rules = [], lax = [] }) => {
    const open = rules.filter((one) => one.state === 'open').length;
    return [
      open > 0 && `${plural(open, 'lint rule is', 'lint rules are')} off or weaker with no reason`,
      lax.length > 0 && 'the lint gate lets warnings pass',
    ]
      .filter(Boolean)
      .join(', and ');
  },
  'board-config': ({ detail }) =>
    detail.includes('lacks: ') && `The board lacks ${plural(listed(detail, 'lacks: '), 'thing')} that Delamain needs`,
  'triage-labels': ({ missing }) => missing && `${plural(missing.length, 'label is', 'labels are')} missing`,
};

const inWords = (check) => upper(SAID[check.id]?.({ detail: '', ...check }) || check.detail || check.title || check.id);

const checksOf = (id, health) => health.checks.filter((check) => counts(check) && PART_CHECKS[id]?.includes(check.id));

const UNREAD = 'GitHub did not answer, so it was not checked';
const isUnread = (id, health) => health.checks.some((check) => check.unread && PART_CHECKS[id].includes(check.id));

export const wrongIn = (id, health) => checksOf(id, health).filter((check) => check.status !== 'pass');

export function partsOf(health) {
  return Object.keys(PART_CHECKS).map((id) => {
    const wrong = wrongIn(id, health);
    const said = wrong.length > 0 ? wrong : checksOf(id, health);
    const words = [...new Set(said.map(inWords))].join(' · ');
    const ok = wrong.length === 0;
    const anew = wrong.some((check) => check.status === 'fail');
    return Object.assign(
      { id, ok, words: (ok && (isUnread(id, health) ? UNREAD : FINE[id])) || words },
      ok ? {} : { anew },
    );
  });
}
