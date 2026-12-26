import { homedir } from 'node:os';
import { screenSigns, SHOWS, staysSame } from './plan-stations.mjs';
import { impactRunning } from './webui-impact.mjs';
import { patchSession, PlanError } from './webui-plan.mjs';
import { nextRev, scopeHash, scopeState } from './webui-revisions.mjs';

const SAID = {
  same: 'Said that nothing changes on screen',
  changes: 'Said that the screens change: UX and UI are open',
};

function refuse(session, shows) {
  if (!SHOWS.includes(shows)) {
    throw new PlanError(400, `Say "shows": ${SHOWS.join(' or ')}.`);
  }
  if (session.published) {
    throw new PlanError(409, 'The tickets of this session are on the board: start a new session.');
  }
  if (!session.draft) {
    throw new PlanError(409, 'The scope is not written yet: answer each question first.');
  }
  if (session.state === 'thinking' || impactRunning(session.id)) {
    throw new PlanError(409, 'The planner still writes: wait for it.');
  }
}

const designed = ({ impact }) => Boolean(impact) && !(impact.waits ?? []).includes('story');

function contractFor(session, shows) {
  if (shows === 'same' && designed(session)) {
    const sure = screenSigns({ draft: session.draft }).map(({ key }) => key);
    return { impact: null, signoff: {}, choices: {}, sure };
  }
  const { code: _code, ...signoff } = session.signoff ?? {};
  return shows === 'same'
    ? { sure: screenSigns(session).map(({ key }) => key) }
    : { sure: [], ...(staysSame(session) ? { signoff } : {}) };
}

export function sayShows({ home = homedir(), id, shows }) {
  return patchSession({
    home,
    id,
    patch: (session) => {
      refuse(session, shows);
      const next = { shows, ...contractFor(session, shows) };
      const kept = session.scope && scopeState(session) === 'approved';
      const scope = kept ? { at: nextRev(session), hash: scopeHash({ ...session, ...next }) } : session.scope;
      return { ...next, scope };
    },
    revision: () => ({ by: 'you', what: SAID[shows], parts: ['interview'] }),
  });
}
