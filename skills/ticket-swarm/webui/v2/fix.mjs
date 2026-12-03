// The fix of a health check, as the server runs it and the Health view shows it. No DOM.

/** The CLI arguments of a skill fix. The turn has no terminal, so it may edit files without a prompt. */
export const skillArgs = (skill, providerId = 'claude') =>
  providerId === 'gemini'
    ? ['-p', skill, '--approval-mode', 'auto_edit']
    : ['-p', skill, '--permission-mode', 'acceptEdits'];

/** The command line of a fix that runs something; null for a fix that only opens a file. */
export function fixLine(fix, providerId = 'claude') {
  if (fix?.command) {
    return fix.command;
  }
  const bin = providerId === 'gemini' ? 'gemini' : 'claude';
  return fix?.skill ? [bin, ...skillArgs(fix.skill, providerId)].join(' ') : null;
}

/** A command with a `<value>` that the owner must fill in: it cannot run as it is. */
export const needsValue = (command) => /<[a-z][\w/-]*>/iu.test(command);
