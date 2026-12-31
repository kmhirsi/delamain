const ROWS_MAX = 200;
const WAIT_MS = 200;
const FENCE = /```\w*\n(?<code>[\s\S]*?)```/u;

const saidBy = ({ detail, documentation }) =>
  detail?.split('\n')[0] ?? FENCE.exec(documentation?.value ?? documentation ?? '')?.groups.code ?? '';

export function typeOf(label, item) {
  const line = saidBy(item).replace(/\s+/gu, ' ').replaceAll('( ', '(').replaceAll(' )', ')').trim();
  if (line === 'undefined') {
    return '';
  }
  const name = label.replace(/\?$/u, '');
  const at = line.indexOf(name);
  return (at === -1 ? line : line.slice(at + name.length)).replace(/^\??:\s*/u, '').trim();
}

const orderOf = ({ sortText, label }) => sortText ?? label;

export async function withTypes(items, resolve) {
  const bare = items
    .filter((one) => !one.detail && !one.labelDetails?.description)
    .toSorted((a, b) => (orderOf(a) < orderOf(b) ? -1 : 1))
    .slice(0, ROWS_MAX);
  if (bare.length === 0) {
    return items;
  }
  const types = new Map();
  let timer = 0;
  const late = new Promise((done) => {
    timer = setTimeout(done, WAIT_MS);
  });
  const all = bare.map(async (one) => {
    const full = await resolve(one).catch(() => null);
    const type = full ? typeOf(one.label, full) : '';
    if (type) {
      types.set(one, type);
    }
  });
  await Promise.race([Promise.all(all), late]);
  clearTimeout(timer);
  return items.map((one) => (types.has(one) ? { ...one, type: types.get(one) } : one));
}
