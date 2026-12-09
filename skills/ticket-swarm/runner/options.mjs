// Command line options and the names of the request files in `.claude/swarm/`.

/** The request files that a command or a `debug` run leaves for a runner, and the landing records: no run state. */
export const REQUEST_FILE =
  /(?:\.(?:retry-\d+|undo-\d+|jobs-\d+|slots|drain|pause|provider|debug-\d+|cost-\d+-[\w-]+)|^p\d+-landing)\.json$/u;

/** The value after option `name`, or `def` when the option is missing. */
export function opt(a, name, def) {
  const i = a.indexOf(name);
  return i === -1 ? def : a[i + 1];
}
