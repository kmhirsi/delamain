const listeners = new Set();

export const onRead = (fn) => listeners.add(fn);

const DAY = 24 * 3600e3;
const money = (usd) => `$${(usd ?? 0).toFixed(2)}`;
const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

const parentOfKey = (key) => /^p(?<n>\d+)/u.exec(String(key))?.groups.n ?? null;

export function trayNotices(model, { now = Date.now(), readAt = 0 } = {}) {
  const merged = (model?.shipped ?? [])
    .filter((f) => Date.parse(f.closedAt) > Math.max(now - DAY, readAt))
    .map((f) => ({
      id: `shipped-${f.n}`,
      icon: 'pass',
      tone: 'green',
      title: `#${f.n} merged`,
      sub: [f.title, plural(f.total, 'ticket'), plural(f.rounds, 'round'), money(f.costUsd)]
        .filter(Boolean)
        .join(' · '),
      at: f.closedAt,
      href: `#feature/${f.n}`,
    }));
  const optimizers = (model?.hive?.optimizers ?? [])
    .filter((o) => !(Date.parse(o.since) <= readAt))
    .map((o) => {
      const parent = parentOfKey(o.key);
      return {
        id: `optimizer-${o.key}-${o.ticket}`,
        icon: 'star',
        tone: 'purple',
        title: `Optimizer is looking at #${o.ticket}`,
        sub: [o.reason || o.trigger, 'No action needed'].filter(Boolean).join(' · '),
        at: o.since,
        href: parent ? `#feature/${parent}` : '#map',
      };
    });
  return [...merged, ...optimizers].toSorted((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0));
}

const READ_KEY = 'webui.inboxReadAt';

export function storedReadAt() {
  try {
    return Number(globalThis.localStorage?.getItem(READ_KEY)) || 0;
  } catch {
    return 0;
  }
}

export function markRead() {
  try {
    globalThis.localStorage?.setItem(READ_KEY, String(Date.now()));
  } catch {}
  for (const fn of listeners) {
    fn();
  }
}
