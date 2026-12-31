#!/usr/bin/env node
import '../../update-gh-board/path-only.mjs';
import path from 'node:path';
import { homedir } from 'node:os';
import { CHANGE, DRAW, PLAN, READ_VIEW, specsOf } from './contract-tools.mjs';
import { serveLines, toolServer } from './stdio-server.mjs';
import { drawingFor, readChange, viewText } from '../webui/plan/webui-contract-change.mjs';
import { planText, readPlanChange } from '../webui/plan/webui-plan-offer.mjs';
import { loadSession } from '../webui/plan/webui-plan.mjs';

const TOLD =
  'The owner sees this change in the chat, with a button to accept it. Nothing is written until they do. Say in one or ' +
  'two sentences what it changes, then stop. A change to it is a new call with the whole change: it replaces this one.';
const DRAWS =
  'The designer draws it now, and the owner sees the new version on the page when it is done. Say so in one sentence, ' +
  'then stop: do not wait for it.';

const good = (text) => ({ isError: false, text });
const bad = (text) => ({ isError: true, text });

export function answerTool({ root, home, id, lens }, tool, args) {
  const session = loadSession({ home, id });
  if (!session) {
    return bad('This plan is gone.');
  }
  if (tool === READ_VIEW) {
    const text = args?.view === PLAN ? planText(session) : viewText({ home, session }, args?.view);
    return text === null ? bad('Give "view" as ui, story, code or plan.') : good(text);
  }
  if (tool === CHANGE) {
    const { error } = lens === PLAN ? readPlanChange(session, args) : readChange({ root, session, lens }, args);
    return error ? bad(error) : good(TOLD);
  }
  if (tool === DRAW && lens === 'ui') {
    const { error } = drawingFor(session, args);
    return error ? bad(error) : good(DRAWS);
  }
  return bad(`No tool ${tool}.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  const [root, id, lens, home = homedir()] = process.argv.slice(2);
  const place = { root: path.resolve(root), home, id, lens };
  serveLines(
    toolServer({ name: 'swarm-home', tools: specsOf(lens), check: (args, tool) => answerTool(place, tool, args) }),
  );
}
