// The board Cost of a delegated parent: its children's Cost plus the spend of its orchestrator.
import path from 'node:path';
import { readLines } from '../../runner/interface-files.mjs';
import { orchestratorSpend } from '../model/webui-usage.mjs';

/** The JSON document in the output of a command; null with none. */
function jsonOf(text) {
  try {
    return JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
  } catch {
    return null;
  }
}

async function write({ root, exec }, parent) {
  let streamed = '';
  const { code, out = '' } = await exec(['board.mjs', 'json', String(parent)], (chunk) => {
    streamed += chunk;
  });
  // `out` keeps only the end of a long output.
  const board = code === 0 ? jsonOf(streamed.length > out.length ? streamed : out) : null;
  // With the children not read, a write would drop their Cost.
  if (!board?.children) {
    throw new Error('the children were not read');
  }
  const children = board.children.reduce((total, c) => total + (c.cost || 0), 0);
  const spend = orchestratorSpend(readLines(path.join(root, '.claude', 'swarm', 'usage.jsonl'))).get(parent);
  const usd = (children + (spend?.costUsd ?? 0)).toFixed(2);
  const written = await exec(['board.mjs', 'cost', String(parent), usd]);
  if (written.code !== 0) {
    throw new Error(String(written.out ?? '').trim() || `exit ${written.code}`);
  }
}

/**
 * Returns the function that sets the board Cost of `parent`. `exec` runs the board script. The writes of one parent
 * run one after the other; a failed one is only logged.
 * @param {{ root: string, exec: import('../server/webui-control.mjs').Exec }} options
 */
export function parentCost(options) {
  const last = new Map();
  const next = async (parent, before) => {
    await before;
    try {
      await write(options, parent);
    } catch (error) {
      console.error(`#${parent}: board Cost not written: ${error.message}`);
    }
  };
  return (parent) => {
    last.set(parent, next(parent, last.get(parent)));
  };
}
