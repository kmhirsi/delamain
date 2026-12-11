// The interface of the Web UI pages: the names the server, the Command line and the journeys take from the page.
export { keyAction } from './shell/commands.mjs';
export {
  CHAR_W,
  NAME_SIZE,
  PIN_R,
  PURPOSE_SIZE,
  STATE_SIZE,
  TAG_W,
  layoutWorld,
} from './views/codebase/codebase-layout.mjs';
export { needsValue, skillArgs } from './views/health/fix.mjs';
export { landingView } from './views/map/landing.mjs';
export { actionText, isRead, ticketOfAction } from './views/inspector/orch-feed.mjs';
export { RUBRIC, TICKET_MODELS } from '../../mcp/rubric.mjs';
export { checkStages, stageIndex, stageKindOf, stagesOf, workersOf } from './shell/stages.mjs';
