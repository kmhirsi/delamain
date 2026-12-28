import { ALL_NAMES } from './architecture-uses.mjs';

const STORIES_DOC = 'docs/STORIES.md';
const MAP_DOC = 'docs/MAP.md';

const REACH_MOST = 4;

const keyOf = (from, to) => `${from}\n${to}`;

function edgesOf(imports) {
  const edges = new Map();
  for (const one of imports) {
    const key = keyOf(one.file, one.target);
    edges.set(key, [...(edges.get(key) ?? []), ...one.names]);
  }
  return edges;
}

function nextOf(imports) {
  const next = new Map();
  for (const { file, target } of imports) {
    next.set(file, (next.get(file) ?? new Set()).add(target));
  }
  return next;
}

function reachedFrom(ctx, start) {
  if (!ctx.reached.has(start)) {
    const seen = new Set([start]);
    let edge = [start];
    for (let hop = 0; hop < REACH_MOST; hop += 1) {
      const targets = new Set(edge.flatMap((file) => Array.from(ctx.next.get(file) ?? [])));
      edge = [...targets].filter((file) => !seen.has(file));
      for (const file of edge) {
        seen.add(file);
      }
    }
    ctx.reached.set(start, seen);
  }
  return ctx.reached.get(start);
}

const nameOf = (taken) => taken?.find((name) => name !== ALL_NAMES) ?? null;

const contractNames = (where, file) => {
  const clean = where.replace(/^\.\//u, '');
  return clean !== '' && (file === clean || (clean.endsWith('/') && file.startsWith(clean)));
};

function contextOf(snapshot) {
  return {
    parts: new Map((snapshot.parts ?? []).map((part) => [part.name, part])),
    partOf: new Map((snapshot.files ?? []).map((file) => [file.path, file.part ?? null])),
    edges: edgesOf(snapshot.imports ?? []),
    next: nextOf(snapshot.imports ?? []),
    reached: new Map(),
    usesPart: new Set((snapshot.uses ?? []).map((use) => keyOf(use.user, use.part))),
  };
}

function linkOf(ctx, from, to) {
  const pa = ctx.partOf.get(from);
  const pb = ctx.partOf.get(to);
  if (pa === pb) {
    return from === to || ctx.edges.has(keyOf(from, to)) ? { reach: 'interface', name: null } : null;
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

function linkBack(ctx, earlier, to) {
  const [before, ...rest] = earlier.toReversed();
  const own = before === undefined ? null : linkOf(ctx, before, to);
  if (own) {
    return own;
  }
  const near = before === undefined ? [] : [before, ...rest];
  const links = near.flatMap((from) => [linkOf(ctx, from, to), linkOf(ctx, to, from)]).filter(Boolean);
  if (links.length > 0) {
    return { reach: links.some((link) => link.reach === 'declared') ? 'declared' : 'through', name: null };
  }
  const far = near.some((from) => reachedFrom(ctx, from).has(to) || reachedFrom(ctx, to).has(from));
  return far ? { reach: 'through', name: null } : null;
}

const finding = (kind, text, places, brief = {}) => ({ kind, severity: 'warning', ...brief, text, places });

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
    const earlier = steps
      .slice(0, at)
      .map((step) => step.file)
      .filter(known);
    const link = known(after.file) ? linkBack(ctx, earlier, after.file) : null;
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
            `${label}, step ${before.n} (${before.file}) cannot reach step ${after.n} (${after.file}), and no step before it can: no import up to ${REACH_MOST} files away, no interface name and no declared contract.`,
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
