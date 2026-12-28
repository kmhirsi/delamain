import { marksAsk } from './webui-drawing-marks.mjs';
import { formsLine } from './webui-forms.mjs';
import { runTurn } from './webui-plan-turn.mjs';

const HTML_FENCE = /```html\s*\n([\s\S]*?)```/iu;
const HTML_DOC = /<!doctype html[\s\S]*<\/html>/iu;
const json = (value) => JSON.stringify(value, null, 2);

export function htmlOf(text) {
  const s = String(text ?? '');
  return (s.match(HTML_FENCE)?.[1] ?? s.match(HTML_DOC)?.[0] ?? '').trim() || null;
}

export function proseOf(text) {
  return String(text ?? '')
    .replace(/```html\s*\n[\s\S]*?(```|$)/giu, '')
    .replace(HTML_DOC, '')
    .replace(/\n{3,}/gu, '\n\n')
    .trim();
}

const STATES =
  'Draw each state as its own `<figure>` holding one picture of that state, with a `<figcaption>` under it: a short ' +
  'title in `<b>` that names the state, then one plain line on what it shows. No two figures on the sheet share a ' +
  'title: name the variant too ("Primary, hover", not "Hover"). One state per figure, never two side by side in one.';

export function designMessage({
  screen,
  ask,
  spec,
  decisions,
  shot,
  css,
  errors,
  parent,
  hint,
  look,
  forms,
  components,
  rules,
}) {
  const s = screen ?? {};
  const parts = s.component
    ? [
        `Draw one mockup of the ${s.component} component alone, as one HTML file with inline CSS and scripts only. ` +
          'Lay it out like a component of the UI view: a sheet with each of its states and variants side by side, each ' +
          'named under it, on the look of the app. Draw it on a tight sheet: one element marked `data-sheet`, as wide ' +
          'and as tall as what it holds (`width: max-content`), with no page, header or app frame around it; the ' +
          `picture is cropped to that sheet.${s.exists ? ' It is extended: draw it as it is today, then the new states and variants, marked new.' : ' It is new.'}`,
        STATES,
        `COMPONENT:\n${json({ name: s.component, change: s.exists ? 'extend' : 'new', note: s.note || undefined, width: s.width, theme: s.theme })}`,
      ]
    : [
        'Draw one mockup of this screen, as one HTML file with inline CSS and scripts only. If you show more than one ' +
          `state of it on the page, ${STATES[0].toLowerCase()}${STATES.slice(1)}`,
        `SCREEN:\n${json({ title: s.title, view: s.view, width: s.width, theme: s.theme, fixture: s.fixture, exists: s.exists })}`,
      ];
  parts.push(marksAsk({ component: s.component, components }));
  const targets = forms ? formsLine(forms) : '';
  if (targets) {
    parts.push(targets);
  }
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
  if (look?.length) {
    parts.push(
      `LOOK CHOICES OF THE OWNER: draw each one as chosen. They win over the mockup to change and over the spec.\n` +
        look.map((c) => `- ${c.question} ${c.chosen}`).join('\n'),
    );
  }
  if (shot) {
    parts.push(`SCREENSHOT OF THE VIEW TODAY (read this image): ${shot}`);
  }
  if (rules) {
    parts.push(
      `DESIGN RULES OF THE APP, read from its code just now (read this file before you draw, and use its colours, type, ` +
        `spacing and components): ${rules}`,
    );
  }
  parts.push(css ? `CSS OF THE VIEW:\n${css}` : 'CSS OF THE APP: use the look of the app.');
  return parts.join('\n\n');
}

export async function designTurn({ root, spawn, cfg, provider, planned, extra, signal }, sessionId, input) {
  const turn = await runTurn(
    { root, spawn, cfg, provider, planned, extra, signal, role: 'designer' },
    sessionId ?? null,
    designMessage(input ?? {}),
  );
  const answer = typeof turn.result?.result === 'string' ? turn.result.result : '';
  return {
    html: htmlOf(answer),
    answer,
    cost: Number(turn.result?.total_cost_usd) || 0,
    sessionId: turn.sessionId ?? null,
    stopped: Boolean(turn.stopped),
  };
}
