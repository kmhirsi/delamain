// The story checks of the architecture record (SPEC 5.10): each story of the stories doc is found in the code. A
// step names a file, and each step must reach the next one by an import, an interface name or a declared contract.
// Each step records how it was reached, so the Stories lens can colour it. A surface of the map doc that no story
// starts on is a finding too.
import { ALL_NAMES } from './architecture-uses.mjs';

const STORIES_DOC = 'docs/STORIES.md';
const MAP_DOC = 'docs/MAP.md';

const keyOf = (from, to) => `${from}\n${to}`;

/** The import names of each edge `file -> target`, merged when a file imports a target more than once. */
function edgesOf(imports) {
  const edges = new Map();
  for (const one of imports) {
    const key = keyOf(one.file, one.target);
    edges.set(key, [...(edges.get(key) ?? []), ...one.names]);
  }
  return edges;
}

/** The interface name that a list of imported names takes: the first name, not all of them; null with none. */
const nameOf = (taken) => taken?.find((name) => name !== ALL_NAMES) ?? null;

/** Whether a declared contract `where` names `file`: the file itself, or a folder written with a slash. */
const contractNames = (where, file) => {
  const clean = where.replace(/^\.\//u, '');
  return clean !== '' && (file === clean || (clean.endsWith('/') && file.startsWith(clean)));
};

/** The lookups of a snapshot: the part of each file, the parts by name, the edges and the parts that use a part. */
function contextOf(snapshot) {
  return {
    parts: new Map((snapshot.parts ?? []).map((part) => [part.name, part])),
    partOf: new Map((snapshot.files ?? []).map((file) => [file.path, file.part ?? null])),
    edges: edgesOf(snapshot.imports ?? []),
    usesPart: new Set((snapshot.uses ?? []).map((use) => keyOf(use.user, use.part))),
  };
}

/**
 * How the step in `from` reaches the step in `to`: `{ reach, name }`, or null when it cannot. A part with no
 * interface is reached with no contract; a use around the interface, a cycle between the two parts, and a use
 * through an interface name are the other ways.
 */
function linkOf(ctx, from, to) {
  const pa = ctx.partOf.get(from);
  const pb = ctx.partOf.get(to);
  if (pa === pb) {
    return ctx.edges.has(keyOf(from, to)) ? { reach: 'interface', name: null } : null;
  }
  const part = ctx.parts.get(pb);
  if ((part?.contracts ?? []).some((contract) => contract.for === pa && contractNames(contract.where, to))) {
    return { reach: 'declared', name: null };
  }
  const ifaces = part?.interfaceFiles ?? [];
  let through = null;
  if (ifaces.includes(to) && ctx.edges.has(keyOf(from, to))) {
    through = { name: nameOf(ctx.edges.get(keyOf(from, to))) };
  }
  for (const file of ifaces) {
    if (!through && ctx.edges.has(keyOf(from, file)) && ctx.edges.has(keyOf(file, to))) {
      through = { name: nameOf(ctx.edges.get(keyOf(from, file))) };
    }
  }
  if (!through && !ctx.edges.has(keyOf(from, to))) {
    return null;
  }
  const name = through?.name ?? null;
  if (ctx.usesPart.has(keyOf(pb, pa))) {
    return { reach: 'cycle', name };
  }
  if (through) {
    return { reach: 'interface', name };
  }
  return { reach: ifaces.length > 0 ? 'around' : 'none', name: null };
}

/** A finding with its `brief` for a list: a short `title` and its `measure` in a few words. */
const finding = (kind, text, places, brief = {}) => ({ kind, severity: 'warning', ...brief, text, places });

/** The steps of one story, each checked for its file and for reaching the next; the findings of the story. */
function checkStory(ctx, story, findings) {
  const label = `Story "${story.name}"`;
  const known = (file) => ctx.partOf.has(file);
  const steps = story.steps.map((step) => ({
    n: step.n,
    file: step.file,
    part: ctx.partOf.get(step.file) ?? null,
    name: null,
    reach: 'first',
    broken: false,
  }));
  for (const step of steps) {
    if (!known(step.file)) {
      step.broken = true;
      findings.push(
        finding(
          'story-step-broken',
          `${label}, step ${step.n} names ${step.file ?? 'no file'}, which is not in the repo.`,
          step.file ? [step.file] : [STORIES_DOC],
          { title: story.name, measure: `step ${step.n}: no such file` },
        ),
      );
    }
  }
  for (let at = 1; at < steps.length; at += 1) {
    const [before, after] = [steps[at - 1], steps[at]];
    const link = known(before.file) && known(after.file) ? linkOf(ctx, before.file, after.file) : null;
    if (link) {
      after.reach = link.reach;
      after.name = link.name;
    } else {
      after.reach = 'none';
      if (known(before.file) && known(after.file)) {
        before.broken = true;
        findings.push(
          finding(
            'story-step-broken',
            `${label}, step ${before.n} (${before.file}) cannot reach step ${after.n} (${after.file}) by an import, an interface name or a declared contract.`,
            [before.file],
            { title: story.name, measure: `step ${before.n} cannot reach ${after.n}` },
          ),
        );
      }
    }
  }
  if (steps.length === 0) {
    findings.push(
      finding('story-no-path', `${label} has no path in the code: it has no steps.`, [STORIES_DOC], {
        title: story.name,
        measure: 'no steps',
      }),
    );
  }
  return { id: story.id, hasPath: steps.length > 0, steps };
}

/**
 * The story checks of a snapshot: each story of `snapshot.stories` with its path (`hasPath`, and each step with its
 * part, file, interface name, how it is reached and whether it is broken), and the findings. The findings name the
 * story, the step and the file; a surface (of a part or an area of the map) that no story starts on is a finding.
 * @param {{ parts?: object[], files?: object[], areas?: object[], uses?: object[], imports?: Array<{ file: string,
 *   target: string, names: string[] }>, stories?: Array<{ id: string, name: string, part?: string | null,
 *   steps: Array<{ n: number, file: string | null }> }> }} snapshot
 * @returns {{ stories: Array<{ id: string, hasPath: boolean, steps: Array<{ n: number, file: string | null,
 *   part: string | null, name: string | null, reach: string, broken: boolean }> }>,
 *   findings: Array<{ kind: string, severity: string, text: string, places: string[] }> }}
 */
export function checkStories(snapshot) {
  const ctx = contextOf(snapshot);
  const findings = [];
  const stories = (snapshot.stories ?? []).map((story) => checkStory(ctx, story, findings));
  const starts = (snapshot.stories ?? [])
    .filter((story) => story.steps.length > 0)
    .map((story) => ({
      part: story.part ?? null,
      file: story.steps[0]?.file ?? null,
    }));
  for (const part of ctx.parts.values()) {
    const started = starts.some(
      (start) => start.part === part.name || (start.file !== null && ctx.partOf.get(start.file) === part.name),
    );
    if (part.surface && !started) {
      findings.push(
        finding(
          'surface-no-story',
          `"${part.surface}" is a surface of ${part.name}, and no story starts on it.`,
          [MAP_DOC],
          { title: part.name, measure: part.surface },
        ),
      );
    }
  }
  for (const area of snapshot.areas ?? []) {
    const started = starts.some((start) => start.file !== null && (area.files ?? []).includes(start.file));
    if (area.surface && !started) {
      findings.push(
        finding(
          'surface-no-story',
          `"${area.surface}" is a surface of ${area.name} (${area.part}), and no story starts on it.`,
          [MAP_DOC],
          { title: `${area.name} (${area.part})`, measure: area.surface },
        ),
      );
    }
  }
  return { stories, findings };
}
