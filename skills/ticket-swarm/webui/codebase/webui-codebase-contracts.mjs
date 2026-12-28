import { readMap } from '../../health/index.mjs';

export const CONTRACTS_SCHEMA = {
  type: 'array',
  items: {
    type: 'object',
    properties: {
      part: { type: 'string' },
      kind: { type: 'string', enum: ['HTTP routes', 'commands', 'messages', 'files on disk'] },
      where: { type: 'string' },
      for: { type: 'string' },
    },
    required: ['part', 'kind', 'where', 'for'],
  },
};

export const CONTRACTS_ASK =
  'Answer in `contracts` with each link between two steps of a story that is no import: a message, an HTTP route, a command, or a file one side writes and the other reads. Give `part` (the part of the map that offers it), `kind`, `where` (the file that offers it) and `for` (the part that uses it). Give only links you saw in the code, and none that the map names already.';

const lineOf = ({ kind, where, for: user }) => `Contract: ${kind}, ${where}, for ${user}`;

export function newContracts(map, contracts, isFile) {
  const parts = new Map(readMap(map ?? '', []).parts.map((part) => [part.name, part]));
  const seen = new Set();
  return (Array.isArray(contracts) ? contracts : []).filter((one) => {
    const part = parts.get(one?.part);
    const key = `${one?.part}\n${one?.where}\n${one?.for}`;
    const known = part?.contracts.some((had) => had.where === one.where && had.for === one.for);
    if (!part || !parts.has(one.for) || one.for === one.part || known || seen.has(key) || !isFile(one.where)) {
      return false;
    }
    seen.add(key);
    return CONTRACTS_SCHEMA.items.properties.kind.enum.includes(one.kind);
  });
}

export function withContracts(map, contracts) {
  const end = map.includes('\r\n') ? '\r\n' : '\n';
  const lines = map.split(/\r?\n/u);
  for (const one of contracts) {
    const heading = lines.findIndex((line) => /^##\s/u.test(line) && line.replace(/^##\s+/u, '').trim() === one.part);
    const start = lines.findIndex((line, at) => at > heading && line.trim() !== '');
    const stop = lines.findIndex((line, at) => at >= start && (line.trim() === '' || /^(?:[-*+]|#)/u.test(line)));
    if (heading >= 0) {
      lines.splice(stop < 0 ? lines.length : stop, 0, lineOf(one));
    }
  }
  return lines.join(end);
}
