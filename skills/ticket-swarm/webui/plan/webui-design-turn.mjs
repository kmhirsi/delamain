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

/** The words of an answer without the HTML it draws: what the thread and a take's card show. */
export function proseOf(text) {
  return String(text ?? '')
    .replace(/```html\s*\n[\s\S]*?(```|$)/giu, '')
    .replace(HTML_DOC, '')
    .replace(/\n{3,}/gu, '\n\n')
    .trim();
}

/**
 * The message of a designer turn. A screen with `component` is a component of the UI rules: drawn alone, in each of
 * its states and variants, like a component of the UI view, not inside a screen. With `parent` (`{ version, html }`)
 * the turn continues that version: it edits its HTML rather than drawing anew. With `hint` the turn draws one take
 * of several: a direction of its own, which the hint names.
 */
export function designMessage({ screen, ask, spec, decisions, shot, css, errors, parent, hint }) {
  const s = screen ?? {};
  const parts = s.component
    ? [
        `Draw one mockup of the ${s.component} component alone, as one HTML file with inline CSS and scripts only. ` +
          'Lay it out like a component of the UI view: a sheet with each of its states and variants side by side, each ' +
          'named under it, on the look of the app. Draw it on a tight sheet: one element marked `data-sheet`, as wide ' +
          'and as tall as what it holds (`width: max-content`), with no page, header or app frame around it; the ' +
          `picture is cropped to that sheet.${s.exists ? ' It is extended: draw it as it is today, then the new states and variants, marked new.' : ' It is new.'}`,
        `COMPONENT:\n${json({ name: s.component, change: s.exists ? 'extend' : 'new', note: s.note || undefined, width: s.width, theme: s.theme })}`,
      ]
    : [
        'Draw one mockup of this screen, as one HTML file with inline CSS and scripts only.',
        `SCREEN:\n${json({ title: s.title, view: s.view, width: s.width, theme: s.theme, fixture: s.fixture, exists: s.exists })}`,
      ];
  if (ask) {
    parts.push(`THE OWNER'S ASK:\n${ask}`);
  }
  if (hint) {
    parts.push(
      `THIS TAKE: the owner asked for several takes of this mockup, each drawn apart. Draw this one in a direction of ` +
        `its own, as this line says, and do not hedge toward the others:\n${hint}`,
    );
  }
  if (parent?.html) {
    parts.push(
      `THE MOCKUP TO CHANGE (v${parent.version}): edit this HTML into the next version, and keep what the ask does not ` +
        `change.\n\`\`\`html\n${parent.html}\n\`\`\``,
    );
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
 * Run one designer turn. `sessionId` is the provider session to resume (null for a new one). When `signal` aborts,
 * the turn stops: `stopped` is true and `cost` is what its stream reported so far.
 * @returns {Promise<{ html: string | null, answer: string, cost: number, sessionId: string | null, stopped: boolean }>}
 */
export async function designTurn({ root, spawn, cfg, provider, signal }, sessionId, input) {
  const turn = await runTurn({ root, spawn, cfg, provider, signal }, sessionId ?? null, designMessage(input ?? {}));
  const answer = typeof turn.result?.result === 'string' ? turn.result.result : '';
  return {
    html: htmlOf(answer),
    answer,
    cost: Number(turn.result?.total_cost_usd) || 0,
    sessionId: turn.sessionId ?? null,
    stopped: Boolean(turn.stopped),
  };
}
