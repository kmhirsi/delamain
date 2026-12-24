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
  if (typeof shot !== 'string' || shot === '') {
    const names = PLACEHOLDERS.join(' ');
    return result('skip', `no shot command in board.json: only a repo with a web UI needs one, with ${names}`, {
      open: OPEN,
    });
  }
  const detail = `the shot command lacks ${missing.join(' ')}: the UI check needs every placeholder`;
  return result('warn', detail, { open: OPEN });
}
