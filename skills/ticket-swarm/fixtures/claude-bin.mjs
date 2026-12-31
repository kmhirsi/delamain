function standIn(name) {
  const saved = process.env[name];
  process.env[name] = process.execPath;
  return () => {
    if (saved === undefined) {
      Reflect.deleteProperty(process.env, name);
    } else {
      process.env[name] = saved;
    }
  };
}

export const standInClaude = () => standIn('CLAUDE_BIN');

export const standInAgy = () => standIn('AGY_BIN');
