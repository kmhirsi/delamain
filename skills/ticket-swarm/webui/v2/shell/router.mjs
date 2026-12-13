// The hash routes of Web UI v2: `#[/]<view>[/<arg>][?<query>]`. A view `v` is the module `views/<v>/<v>.mjs`. Also
// the address of a ticket outside the page, its GitHub issue.

export const VIEWS = ['map', 'feature', 'inbox', 'plan', 'agents', 'insights', 'codebase', 'health', 'design', 'ui'];

/** The GitHub issue `n` of `repo`; null with no repo. */
export function issueUrl(repo, n) {
  return repo ? `https://github.com/${repo}/issues/${n}` : null;
}

/** @typedef {{ view: string, arg: string | null, query: Record<string, string> }} Route */

/**
 * The route of a location hash. An unknown or empty hash gives `map`, with no argument and no query.
 * @param {string} hash
 * @returns {Route}
 */
export function parseHash(hash) {
  const [route, search = ''] = hash.replace(/^#\/?/u, '').split('?', 2);
  const [view, ...rest] = route.split('/');
  const arg = rest.join('/');
  if (!VIEWS.includes(view)) {
    return { view: 'map', arg: null, query: {} };
  }
  const query = Object.fromEntries(new URLSearchParams(search));
  // The Code quality tab of Health is now a lens of Codebase.
  if (view === 'health' && arg === 'quality') {
    return { view: 'codebase', arg: null, query: { ...query, lens: 'quality' } };
  }
  return { view, arg: arg || null, query };
}
