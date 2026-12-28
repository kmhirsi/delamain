const NAME = 'NoDefaultCurrentDirectoryInExePath';

process.env[NAME] ??= '1';

export const ownCommandEnv = (env) =>
  Object.fromEntries(Object.entries(env).filter(([name]) => name.toLowerCase() !== NAME.toLowerCase()));
