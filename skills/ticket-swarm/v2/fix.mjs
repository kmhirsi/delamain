// The fix of a health check, as the server runs it and the Health view shows it. No DOM.

/** The `claude` arguments of a skill fix. The turn has no terminal, so it may edit files without a prompt. */
export const skillArgs = (skill) => ['-p', skill, '--permission-mode', 'acceptEdits'];

/** The command line of a fix that runs something; null for a fix that only opens a file. */
export function fixLine(fix) {
  if (fix?.command) {
    return fix.command;
  }
  return fix?.skill ? ['claude', ...skillArgs(fix.skill)].join(' ') : null;
}

/** A command with a `<value>` that the owner must fill in: it cannot run as it is. */
export const needsValue = (command) => /<[a-z][\w/-]*>/iu.test(command);
