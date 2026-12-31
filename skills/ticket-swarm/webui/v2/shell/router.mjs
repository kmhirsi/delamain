export const VIEWS = [
  'home',
  'map',
  'feature',
  'inbox',
  'plan',
  'agents',
  'git',
  'machines',
  'insights',
  'codebase',
  'health',
  'design',
  'ui',
  'guide',
  'remote',
  'start',
  'projects',
];

export function issueUrl(repo, n) {
  return repo ? `https://github.com/${repo}/issues/${n}` : null;
}

export function parseHash(hash) {
  const [route, search = ''] = hash.replace(/^#\/?/u, '').split('?', 2);
  const [view, ...rest] = route.split('/');
  const arg = rest.join('/');
  if (!VIEWS.includes(view)) {
    return { view: 'home', arg: null, query: {} };
  }
  const query = Object.fromEntries(new URLSearchParams(search));
  if (view === 'health' && arg === 'quality') {
    return { view: 'codebase', arg: null, query: { ...query, lens: 'quality' } };
  }
  return { view, arg: arg || null, query };
}
