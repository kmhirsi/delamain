export function standInClaude() {
  const saved = process.env.CLAUDE_BIN;
  process.env.CLAUDE_BIN = process.execPath;
  return () => {
    if (saved === undefined) {
      Reflect.deleteProperty(process.env, 'CLAUDE_BIN');
    } else {
      process.env.CLAUDE_BIN = saved;
    }
  };
}
