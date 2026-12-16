// board.mjs migrate-tiers: rename the Planned model options of a board from model names (Haiku, Sonnet, Opus)
// to tiers (Tier 1, Tier 2, Tier 3). A dry run by default: it reads the field and says what it would do.
// With `apply` it renames each option in place, keeping its id, so every item keeps its value, then rewrites
// `fields.planned.options` of board.json.
import { readFileSync, writeFileSync } from 'node:fs';
import { configPath, gh } from './github.mjs';
import { tierKey, tierTitle } from './tiers.mjs';

const OPTIONS_Q = `query($id:ID!){node(id:$id){... on ProjectV2SingleSelectField{id name
  options{id name color description}}}}`;

/** The options of the single-select field `fieldId`: `{ id, name, color, description }` each. */
function readOptions(fieldId, exec) {
  const out = exec(['api', 'graphql', '-f', `query=${OPTIONS_Q}`, '-f', `id=${fieldId}`]);
  const options = JSON.parse(out)?.data?.node?.options;
  if (!Array.isArray(options)) {
    throw new Error(`The field ${fieldId} is not a single-select field.`);
  }
  return options;
}

/** The mutation that sets the options of a field to `options`, each kept by its id. */
function renameMutation(options) {
  const entries = options.map(
    (o) =>
      `{id:${JSON.stringify(o.id)},name:${JSON.stringify(o.name)},color:${o.color || 'GRAY'},` +
      `description:${JSON.stringify(o.description ?? '')}}`,
  );
  return (
    `mutation($fieldId:ID!){updateProjectV2Field(input:{fieldId:$fieldId,singleSelectOptions:[${entries.join(',')}]})` +
    `{projectV2Field{... on ProjectV2SingleSelectField{id options{id name}}}}}`
  );
}

/**
 * The plan of the migration of `options`: the renames (`from`, `to`, `id`), and the conflicts, where a tier has
 * an option under its new name and another under an old one.
 */
export function planTiers(options) {
  const renames = options
    .filter((o) => tierKey(o.name) && tierTitle(o.name) !== o.name)
    .map((o) => ({ id: o.id, from: o.name, to: tierTitle(o.name) }));
  const conflicts = renames.filter((r) => options.some((o) => o.name === r.to)).map((r) => `${r.from} -> ${r.to}`);
  return { renames, conflicts };
}

/** `fields.planned.options` of board.json with the option names of `renames`; the ids stay. */
function renamedIds(ids, renames) {
  return Object.fromEntries(
    Object.entries(ids ?? {}).map(([name, id]) => [
      renames.find((r) => r.id === id || r.from === name)?.to ?? name,
      id,
    ]),
  );
}

/**
 * Migrate the Planned model field of the board of `cfg` to tier names. Reads only, unless `apply`.
 * @returns {{ renames: { id: string, from: string, to: string }[], conflicts: string[], applied: boolean,
 *   options: Record<string, string> }} the renames, and `options`, the board.json option ids after the migration
 */
export function migrateTiers(cfg, { apply = false, exec = gh, file = configPath(cfg.root) } = {}) {
  const fieldId = cfg.fields.planned.id;
  const options = readOptions(fieldId, exec);
  const { renames, conflicts } = planTiers(options);
  if (conflicts.length > 0) {
    throw new Error(
      `The board has an option under the old and the new name: ${conflicts.join(', ')}. Merge them by hand.`,
    );
  }
  const ids = renamedIds(cfg.fields.planned.options, renames);
  if (!apply || renames.length === 0) {
    return { renames, conflicts, applied: false, options: ids };
  }
  const next = options.map((o) => Object.assign({}, o, { name: renames.find((r) => r.id === o.id)?.to ?? o.name }));
  exec(['api', 'graphql', '-f', `query=${renameMutation(next)}`, '-f', `fieldId=${fieldId}`]);
  const written = Object.fromEntries(readOptions(fieldId, exec).map((o) => [o.name, o.id]));
  const lost = renames.filter((r) => written[r.to] !== r.id);
  if (lost.length > 0) {
    throw new Error(`The rename did not keep the option ids of: ${lost.map((r) => r.to).join(', ')}.`);
  }
  const json = JSON.parse(readFileSync(file, 'utf8'));
  json.fields.planned.options = ids;
  writeFileSync(file, `${JSON.stringify(json, null, 2)}\n`);
  return { renames, conflicts, applied: true, options: ids };
}
