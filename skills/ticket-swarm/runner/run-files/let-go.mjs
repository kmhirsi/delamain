const QUIET_MS = 1000;

export function letGo(child, ms = QUIET_MS) {
  const pipes = [child.stdout, child.stderr].filter(Boolean);
  let timer = null;
  const heard = () => pipes.reduce((sum, pipe) => sum + (pipe.bytesRead ?? 0), 0);
  const wait = () => {
    const before = heard();
    timer = setTimeout(() => {
      setImmediate(() => {
        if (heard() === before) {
          pipes.forEach((pipe) => pipe.destroy());
        } else {
          wait();
        }
      });
    }, ms);
  };
  child.once('exit', wait);
  child.once('close', () => clearTimeout(timer));
  return child;
}

export const letGoHere = (child) => (process.platform === 'win32' ? letGo(child) : child);
