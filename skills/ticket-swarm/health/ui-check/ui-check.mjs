// The UI check readiness of the repo: its `swarm.shot` command has every placeholder of the UI check (SPEC 5.13).
// The row does not block; the runner fills only `{out}` until the UI check is built.
import { configOf, result } from '../registry/shared.mjs';

/** The placeholders of the `swarm.shot` command, in order. */
export const PLACEHOLDERS = ['{out}', '{view}', '{width}', '{theme}', '{fixture}', '{probe}'];

/** The config file that holds `swarm.shot`. */
const OPEN = 'docs/agents/board.json';

/**
 * Whether the `swarm.shot` command `shot` has every placeholder: `ready`, and `missing` the absent ones in order.
 * A missing or empty command lacks all of them.
 * @param {string | undefined} shot
 * @returns {{ ready: boolean, missing: string[] }}
 */
export function shotPlaceholders(shot) {
  const text = typeof shot === 'string' ? shot : '';
  const missing = PLACEHOLDERS.filter((placeholder) => !text.includes(placeholder));
  return { ready: missing.length === 0, missing };
}

/** The `ui-check` row of the repo `root`: pass with every placeholder, else warn and name the missing ones. */
export function uiCheckRow(root) {
  const shot = configOf(root)?.swarm?.shot;
  const { ready, missing } = shotPlaceholders(shot);
  if (ready) {
    return result('pass', 'the shot command has every placeholder of the UI check', { open: OPEN });
  }
  const names = missing.join(' ');
  const detail =
    typeof shot === 'string' && shot !== ''
      ? `the shot command lacks ${names}: the UI check needs every placeholder`
      : `board.json has no shot command: the UI check needs ${names}`;
  return result('warn', detail, { open: OPEN });
}
