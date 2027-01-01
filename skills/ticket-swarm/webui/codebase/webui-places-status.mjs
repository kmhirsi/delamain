import { execBeside } from '../../health/index.mjs';
import { STATUS, STATUS_TTL_MS, statusFiles } from './webui-places.mjs';

export function placesStatus({ changed, exec = execBeside, now = Date.now, ttl = STATUS_TTL_MS }) {
  const held = new Map();
  let line = Promise.resolve();
  let closed = false;

  const read = async (dir, entry) => {
    if (closed) {
      return;
    }
    let text = '';
    try {
      text = await exec('git', STATUS, { cwd: dir });
    } catch {}
    const files = statusFiles(text);
    const same = files.join('\n') === entry.files.join('\n');
    Object.assign(entry, { files, at: now(), waits: false });
    if (!same && !closed) {
      changed();
    }
  };

  const filesIn = (dir) => {
    const entry = held.get(dir) ?? { files: [], at: null, waits: false };
    held.set(dir, entry);
    if (!closed && !entry.waits && (entry.at === null || now() - entry.at >= ttl)) {
      entry.waits = true;
      line = line.then(() => read(dir, entry));
    }
    return entry.files;
  };

  const close = async () => {
    closed = true;
    await line;
  };

  return { filesIn, close };
}
