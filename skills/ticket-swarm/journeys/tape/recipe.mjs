import { execFileSync } from 'node:child_process';

const HALTED = new Set(['blocked', 'stopped']);

const atWork = (model) =>
  model?.status?.lead === 'blue' &&
  !model.run?.pause &&
  !model.health?.blocking &&
  !model.run?.tickets?.some(({ phase }) => HALTED.has(phase)) &&
  model.hive?.agents?.length > 0;

const looks = (model) =>
  JSON.stringify([
    model.features?.map(({ n, done }) => [n, done]),
    model.run?.tickets?.map(({ n, step, round }) => [n, step, round]),
    model.hive.agents.map(({ ticket, role, tool }) => [ticket, role, tool]),
  ]);

const spread = (list, count) =>
  list.length <= count
    ? list
    : Array.from({ length: count }, (_, i) => list[Math.round((i * (list.length - 1)) / (count - 1))]);

export function lapseOf(lines, body, { name, from, to, count }) {
  let last = '';
  const moments = lines
    .filter((line) => line.kind === 'event' && line.event === 'message' && line.t >= from && line.t <= to)
    .filter((line) => {
      const model = JSON.parse(body(line.body).toString('utf8'));
      const look = atWork(model) ? looks(model) : last;
      const fresh = look !== last;
      last = look;
      return fresh;
    });
  return spread(moments, count).map(({ t }, i) => ({
    kind: 'mark',
    lapse: true,
    t,
    name: `${name}-${String(i + 1).padStart(3, '0')}`,
  }));
}

export function followed(raw, { at = {}, lapse = null }) {
  const marks = Object.entries(at).map(([name, t]) => ({ kind: 'mark', t, name }));
  const moments = lapse ? lapseOf(raw.lines, raw.body, lapse) : [];
  const own = marks.length + moments.length > 0;
  const kept = own ? raw.lines.filter((line) => line.kind !== 'mark') : raw.lines;
  return { ...raw, lines: [...kept, ...marks, ...moments].toSorted((a, b) => a.t - b.t) };
}

export function smaller(bytes, width) {
  const scale = `scale='min(${width},iw)':-2:flags=lanczos`;
  const webp = ['-frames:v', '1', '-c:v', 'libwebp', '-quality', '72', '-f', 'webp', 'pipe:1'];
  return execFileSync('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-vf', scale, ...webp], {
    input: bytes,
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
  });
}
