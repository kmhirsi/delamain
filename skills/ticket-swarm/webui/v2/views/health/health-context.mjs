const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const LISTED = 14;

const WORD = { pass: 'passes', warn: 'warns', fail: 'fails', skip: 'is skipped', pending: 'is pending' };
const checkLine = (c) =>
  `The check ${c.title ?? c.id} ${WORD[c.status] ?? c.status}${c.detail ? `: ${c.detail}` : ''}${c.blocking && c.status === 'fail' ? ' It blocks Start.' : ''}`;

export function healthContext({ health, branch, warnings = [] }) {
  const checks = health?.checks ?? [];
  const failing = checks.filter((c) => c.status === 'fail');
  const warning = checks.filter((c) => c.status === 'warn');
  const blocking = failing.filter((c) => c.blocking).length;
  return {
    title: 'Health',
    items: [
      {
        id: 'ready',
        icon: 'gauge',
        label: 'Is the repo ready',
        detail: health
          ? blocking === 0
            ? 'Ready'
            : plural(blocking, 'blocking check', 'blocking checks')
          : 'Not read',
        lines: health
          ? [
              blocking === 0
                ? 'The repo is ready for agents.'
                : `The repo is not ready for agents: ${plural(blocking, 'blocking check fails', 'blocking checks fail')}.`,
              `${health.done ?? 0} of ${health.total ?? 0} set up. ${plural(checks.length, 'check', 'checks')}, ${failing.length} fail, ${warning.length} warn.`,
              branch ? `The checks are of the branch ${branch}.` : null,
            ].filter(Boolean)
          : ['The checks have no result yet.'],
      },
      {
        id: 'failing',
        icon: 'died',
        label: 'The failing checks',
        detail: plural(failing.length, 'check', 'checks'),
        lines: [
          ...failing.slice(0, LISTED).map(checkLine),
          failing.length > LISTED ? `${failing.length - LISTED} more failing checks.` : null,
        ].filter(Boolean),
      },
      {
        id: 'warnings',
        icon: 'need',
        label: 'The warnings',
        detail: plural(warning.length + warnings.length, 'warning', 'warnings'),
        lines: [
          ...warning.slice(0, LISTED).map(checkLine),
          ...warnings
            .slice(0, 4)
            .map((w) => `Warning: ${w.text ?? w.title ?? w.id}${w.blocking ? ' It blocks Start.' : ''}`),
        ],
      },
      {
        id: 'passing',
        icon: 'pass',
        label: 'The passing checks',
        detail: plural(checks.filter((c) => c.status === 'pass').length, 'check', 'checks'),
        lines: checks
          .filter((c) => c.status === 'pass')
          .slice(0, LISTED)
          .map((c) => `The check ${c.title ?? c.id} passes.`),
        off: true,
      },
    ],
  };
}

export function healthDocsContext(path) {
  const page = path.filter(Boolean).join('/');
  return {
    title: 'Health: the docs',
    items: [
      {
        id: 'docs',
        icon: 'report',
        label: 'The docs of this repo',
        detail: page || 'The index',
        lines: [
          page
            ? `The owner reads the docs page ${page} of the repo.`
            : 'The owner reads the index of the docs of the repo.',
        ],
      },
    ],
  };
}
