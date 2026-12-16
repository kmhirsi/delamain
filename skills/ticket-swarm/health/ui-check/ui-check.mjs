import { configOf, result } from '../registry/shared.mjs';

export const PLACEHOLDERS = ['{out}', '{view}', '{width}', '{theme}', '{fixture}', '{probe}'];

const OPEN = 'docs/agents/board.json';

export function shotPlaceholders(shot) {
  const text = typeof shot === 'string' ? shot : '';
  const missing = PLACEHOLDERS.filter((placeholder) => !text.includes(placeholder));
  return { ready: missing.length === 0, missing };
}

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
