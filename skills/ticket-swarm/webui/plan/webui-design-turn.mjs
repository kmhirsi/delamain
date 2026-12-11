// One turn of the designer (SPEC 5.12): the message, the run through the provider adapters like a plan turn, and the
// HTML of the answer. The designer writes no file; the server saves what it answers.
import { runTurn } from './webui-plan-turn.mjs';

const HTML_FENCE = /```html\s*\n([\s\S]*?)```/iu;
const HTML_DOC = /<!doctype html[\s\S]*<\/html>/iu;
const json = (value) => JSON.stringify(value, null, 2);

/** The HTML document in the text of an answer: the first html fence, else a bare document; null with none. */
export function htmlOf(text) {
  const s = String(text ?? '');
  return (s.match(HTML_FENCE)?.[1] ?? s.match(HTML_DOC)?.[0] ?? '').trim() || null;
}

/** The message of a designer turn. */
export function designMessage({ screen, ask, spec, decisions, shot, css, errors }) {
  const s = screen ?? {};
  const parts = [
    'Draw one mockup of this screen, as one HTML file with inline CSS and scripts only.',
    `SCREEN:\n${json({ title: s.title, view: s.view, width: s.width, theme: s.theme, fixture: s.fixture, exists: s.exists })}`,
  ];
  if (ask) {
    parts.push(`THE OWNER'S ASK:\n${ask}`);
  }
  if (errors?.length) {
    parts.push(`YOUR LAST HTML WAS REFUSED. Redraw it once without these:\n${errors.map((e) => `- ${e}`).join('\n')}`);
  }
  if (spec) {
    parts.push(`SPEC OUTLINE:\n${typeof spec === 'string' ? spec : json(spec)}`);
  }
  if (decisions?.length) {
    parts.push(`SETTLED DECISIONS:\n${json(decisions)}`);
  }
  if (shot) {
    parts.push(`SCREENSHOT OF THE VIEW TODAY (read this image): ${shot}`);
  }
  parts.push(css ? `CSS OF THE VIEW:\n${css}` : 'CSS OF THE APP: use the look of the app.');
  return parts.join('\n\n');
}

/**
 * Run one designer turn. `sessionId` is the provider session to resume (null for a new one).
 * @returns {Promise<{ html: string | null, answer: string, cost: number, sessionId: string | null }>}
 */
export async function designTurn({ root, spawn, cfg, provider }, sessionId, input) {
  const turn = await runTurn({ root, spawn, cfg, provider }, sessionId ?? null, designMessage(input ?? {}));
  const answer = typeof turn.result?.result === 'string' ? turn.result.result : '';
  return {
    html: htmlOf(answer),
    answer,
    cost: Number(turn.result?.total_cost_usd) || 0,
    sessionId: turn.sessionId ?? null,
  };
}
