export const skillArgs = (skill) => ['-p', skill, '--permission-mode', 'acceptEdits'];

export function fixLine(fix) {
  if (fix?.command) {
    return fix.command;
  }
  return fix?.skill ? ['claude', ...skillArgs(fix.skill)].join(' ') : null;
}

export const needsValue = (command) => /<[a-z][\w/-]*>/iu.test(command);
