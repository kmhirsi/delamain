import '../../update-gh-board/path-only.mjs';
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { listExec } from '../runner/interface-processes.mjs';
import { configNotes } from './registry/config-notes.mjs';
import { customChecks } from './registry/custom.mjs';
import { inPrivateMode, privateSetupPrompt } from './registry/private-mode.mjs';
import { hygieneWarnings } from './hygiene/hygiene.mjs';
import { modelsListed } from './runtime/models-listed.mjs';
import { pipelineChecks } from './runtime/pipeline.mjs';
import { CHECKS, STATUSES, summarize } from './registry.mjs';
import { withReviews } from './context/review.mjs';
import { defaultProvider, harnessesOf, providerSet, requiredProviders } from './runtime/runtime.mjs';
import { configOf, execBeside, execFile } from './registry/shared.mjs';
import { cachedModels } from '../providers/index.mjs';

export const FINDINGS_COMMAND = path.join(import.meta.dirname, 'findings.mjs');
export const PROVIDER_CHECKS = ['agent-cli', 'agent-signin', 'webui-skills'];

const cachedList = (adapter, cfg) => cachedModels(adapter, cfg, { exec: listExec }).models;

export { execBeside, execFile };

export { configOf };
export { lensesOf } from './architecture/architecture-findings.mjs';
export { notesOf, takeNotes } from './architecture/design-notes.mjs';
export { STANDARDS } from './standards/cheating.mjs';
export { acceptRules, reopenRule, turnOnRule } from './standards/lint-rules.mjs';
export { counts, renewed, summarize } from './registry.mjs';
export { adrFiles } from './context/context.mjs';
export {
  cacheKey,
  cheapestModel,
  cheapRun,
  ownSkills,
  probeRunner,
  readCache,
  reviewDoc,
  reviewSkills,
  shotPlaceholders,
  skillText,
  writeCache,
} from './review-record.mjs';
export { filesOf, goneOf, readMap } from './architecture/map-reader.mjs';
export { readStories, storyId } from './architecture/stories-reader.mjs';
export { pipelineSteps } from './runtime/pipeline.mjs';
export { lastQualityRecord, recordsAt } from './quality/quality-history.mjs';
export { installCommand, missingSkills } from './runtime/runtime.mjs';

const OWN = new Set(['run', 'perProvider']);

function checked(def, root, tools, extra = {}) {
  const meta = Object.fromEntries(Object.entries(def).filter(([key]) => !OWN.has(key)));
  const runCheck = def.run;
  const named = Boolean(tools.named ?? tools.provider) && PROVIDER_CHECKS.includes(meta.id);
  const head = { ...meta, blocking: meta.blocking || named, ...extra };
  try {
    const outcome = runCheck(root, tools);
    if (outcome.status !== 'skip' && !STATUSES.has(outcome.status)) {
      throw new Error(`unknown status "${outcome.status}"`);
    }
    return { ...head, ...outcome };
  } catch (error) {
    const detail = String(error.stderr || error.message || error).trim();
    return { ...head, status: 'fail', detail };
  }
}

function absentRow({ id, name, bin, install }) {
  return {
    id: 'agent-cli',
    group: 'harness',
    title: 'CLI found',
    blocking: false,
    optional: true,
    absent: true,
    provider: id,
    status: 'skip',
    detail: `${name} is not on this machine: no ${bin} on PATH`,
    ...(install && { fix: { command: install } }),
  };
}

export function runChecks({ root, exec = execFile, now, only, provider, statfs }) {
  const wanted = only && new Set([only].flat());
  const known = new Set(CHECKS.map((c) => c.id));
  const pipeline = pipelineChecks({ root, exec }).filter((c) => !known.has(c.id));
  const listed = modelsListed(root, configOf(root), { models: cachedList });
  const all = [...CHECKS, ...pipeline, ...listed, ...customChecks(root)];
  const asked = all.filter((c) => !wanted || wanted.has(c.id) || wanted.has(c.group));
  let set = null;
  const providers = () => (set ??= providerSet(root, { exec, provider }));
  const lead = provider || defaultProvider(root);
  const required = provider ? [provider] : requiredProviders(root);
  const outcomes = asked.flatMap((c) => {
    if (!c.perProvider) {
      return [checked(c, root, { exec, now, provider })];
    }
    return providers().map((id) => {
      const head = id === lead ? c : { ...c, blocking: false };
      return checked(
        head,
        root,
        { exec, provider: id, named: Boolean(provider) && id === lead },
        {
          provider: id,
          ...(!required.includes(id) && { extra: true }),
        },
      );
    });
  });
  const harnesses = wanted && !wanted.has('harness') ? [] : harnessesOf(root, { provider });
  const absent = harnesses.filter((one) => !one.checked).map(absentRow);
  const health = summarize(inPrivateMode(root, withReviews(root, [...outcomes, ...absent], { provider })));
  return {
    ...health,
    setup: privateSetupPrompt(root, health.setup),
    harnesses,
    warnings: [...hygieneWarnings(root, { exec, statfs, wanted }), ...configNotes(root, { wanted })],
  };
}

function isMain() {
  if (!process.argv[1]) {
    return false;
  }
  try {
    return realpathSync(import.meta.filename) === realpathSync(path.resolve(process.argv[1]));
  } catch {
    return false;
  }
}

if (isMain()) {
  const options = { provider: { type: 'string' }, only: { type: 'string' } };
  const { values, positionals } = parseArgs({ options, allowPositionals: true });
  const root = path.resolve(positionals[0] ?? '.');
  const health = runChecks({ root, provider: values.provider, only: values.only?.split(',') });
  process.stdout.write(JSON.stringify(health));
}
