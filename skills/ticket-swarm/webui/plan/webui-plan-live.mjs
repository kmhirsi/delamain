import { homedir } from 'node:os';
import { PLAN_TOOL } from '../../mcp/plan-mcp.mjs';

const chats = new Map();
const PASSED = new Set(['assistant', 'user']);

export function onPlannerTurns(home, take) {
  const place = home ?? homedir();
  const all = chats.get(place) ?? new Set();
  chats.set(place, all.add(take));
  return () => all.delete(take);
}

const forChat = (block) => {
  if (block?.type === 'text') {
    return !/```json/u.test(block.text ?? '');
  }
  return block?.type !== 'tool_use' || block.name !== PLAN_TOOL;
};

function shownEvent(event) {
  if (!PASSED.has(event?.type) || !Array.isArray(event.message?.content)) {
    return null;
  }
  const content = event.message.content.filter(forChat);
  return content.length > 0 ? { ...event, message: { ...event.message, content } } : null;
}

export function plannerTurn({ home, id, lens = 'plan', what }) {
  const controller = new AbortController();
  const tell = (event) => {
    for (const take of chats.get(home ?? homedir()) ?? []) {
      take({ plan: id, lens }, event, controller);
    }
  };
  tell({ type: 'pet/begun', what });
  return {
    signal: controller.signal,
    onEvent(event) {
      const shown = shownEvent(event);
      if (shown) {
        tell(shown);
      }
    },
    end: () => tell({ type: 'pet/rest' }),
  };
}
