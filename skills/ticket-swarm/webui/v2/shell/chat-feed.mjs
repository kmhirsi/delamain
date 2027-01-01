const feed = { rows: [], known: false, options: null };
const listeners = new Set();

function tell(change) {
  Object.assign(feed, change);
  for (const listener of listeners) {
    listener();
  }
}

export const setChatRows = (rows) => tell({ rows, known: true });

export const setChatOptions = (options) => tell({ options });

export const chatRows = () => feed.rows;

export const chatsKnown = () => feed.known;

export const chatRowOf = (id) => feed.rows.find((row) => row.id === id) ?? null;

export const chatOptions = () => feed.options;

export function onChatFeed(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
