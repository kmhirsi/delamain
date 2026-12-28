const KIND_WORD = {
  permission: 'a permission',
  question: 'a question',
  chat: 'a chat that asks',
  stop: 'a stopped ticket',
  died: 'a crashed runner',
  pr: 'a pull request to review',
  cleanup: 'a clean up',
  flaky: 'flaky tests',
  orch: 'a crashed orchestrator',
  human: 'a ticket for you to check',
  publish: 'a feature to publish',
};

const LISTED = 12;
const CUT = 240;

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const cut = (text) => (text.length > CUT ? `${text.slice(0, CUT)}...` : text);
const where = (item) => [item.key, item.ticket ? `ticket #${item.ticket}` : null].filter(Boolean).join(', ');

export function inboxContext({ items, item }) {
  const listed = items.slice(0, LISTED).map((one) => `${KIND_WORD[one.kind] ?? one.kind}: ${one.title}`);
  const more = items.length - listed.length;
  const answers = (item?.answers ?? []).map((a) => `${a.letter}: ${a.label}`);
  return {
    title: item ? `Inbox: ${item.title}` : 'Inbox',
    items: [
      {
        id: 'waits',
        icon: 'need',
        label: 'What waits for you',
        detail: items.length === 0 ? 'Nothing needs you' : plural(items.length, 'item', 'items'),
        lines:
          items.length === 0
            ? ['Nothing waits for the owner in the Inbox.']
            : [...listed, more > 0 ? `${more} more items.` : null].filter(Boolean),
      },
      {
        id: 'selected',
        icon: 'eye',
        label: 'The open item',
        detail: item ? item.title : 'No item open',
        lines: item
          ? [
              `The owner has open ${KIND_WORD[item.kind] ?? item.kind}: ${item.title}`,
              item.reason ? `Why it waits: ${item.reason}` : null,
              item.detail && item.detail !== item.reason ? `Detail: ${cut(item.detail)}` : null,
              where(item) ? `It belongs to ${where(item)}.` : null,
              answers.length > 0 ? `The owner can answer with: ${answers.join('; ')}` : null,
            ].filter(Boolean)
          : [],
      },
    ],
  };
}
