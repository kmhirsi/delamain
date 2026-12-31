const feed = { rows: [], options: null };
const listeners = new Set();

function tell(change) {
  Object.assign(feed, change);
  for (const listener of listeners) {
    listener();
  }
}

export const setChatRows = (rows) => tell({ rows });

export const setChatOptions = (options) => tell({ options });

export const chatRows = () => feed.rows;

export const chatRowOf = (id) => feed.rows.find((row) => row.id === id) ?? null;

export const chatOptions = () => feed.options;

export function onChatFeed(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
