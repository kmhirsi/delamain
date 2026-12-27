import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const PIECE = /(?<open>[^;{}]*)\{|(?<shut>\})|(?<![\w-])--(?<name>[\w-]+)\s*:\s*(?<value>[^;{}]+);/gu;
const COMMENT = /\/\*[\s\S]*?\*\//gu;
const squeeze = (text) => text.trim().replaceAll(/\s+/gu, ' ');

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function tokensIn(text) {
  const found = new Map();
  const inside = [];
  for (const { groups } of String(text ?? '')
    .replaceAll(COMMENT, '')
    .matchAll(PIECE)) {
    if (groups.open !== undefined) {
      inside.push(squeeze(groups.open));
    } else if (groups.shut) {
      inside.pop();
    } else {
      const where = inside.join(' ');
      const key = `${where}\n${groups.name}`;
      if (!found.has(key)) {
        found.set(key, { name: groups.name, where, value: squeeze(groups.value) });
      }
    }
  }
  return found;
}

export function tokenChanges(before, after) {
  const was = tokensIn(before);
  const now = tokensIn(after);
  const changed = [...now]
    .filter(([key, token]) => was.get(key)?.value !== token.value)
    .map(([key, { name, where, value }]) => ({ name, where, before: was.get(key)?.value ?? null, after: value }));
  const gone = [...was]
    .filter(([key]) => !now.has(key))
    .map(([, { name, where, value }]) => ({ name, where, before: value, after: null }));
  return [...changed, ...gone];
}

function wordOf(node) {
  if (node?.type === 'Literal' && typeof node.value === 'string') {
    return node.value;
  }
  if (node?.type === 'TemplateLiteral') {
    return node.quasis.map((quasi) => quasi.value.cooked ?? '').join('…');
  }
  return null;
}

const keyOf = (property) => property.key?.name ?? property.key?.value ?? null;

function fieldsOf(node) {
  const fields = {};
  for (const property of node.properties ?? []) {
    if (property.type === 'Property' && keyOf(property)) {
      fields[keyOf(property)] = property.value;
    }
  }
  return fields;
}

const OUTSIDE = 'Defined outside this list.';

function callStep(node) {
  const words = node.arguments.map(wordOf).filter((word) => word !== null);
  const fields = Object.assign({}, ...node.arguments.filter((one) => one.type === 'ObjectExpression').map(fieldsOf));
  const name = node.callee?.name ?? node.callee?.property?.name ?? '';
  const [id, action] = words;
  return {
    id: wordOf(fields.id) ?? id ?? (name || null),
    action: wordOf(fields.action) ?? action ?? [name, id].filter(Boolean).join(': '),
    caption: wordOf(fields.caption) ?? (words.length > 2 ? words.at(-1) : ''),
  };
}

function stepOf(node, named) {
  if (node?.type === 'ObjectExpression') {
    const spread = node.properties.findLast((one) => one.type === 'SpreadElement');
    const base = spread ? stepOf(spread.argument, named) : { id: null, action: '', caption: '' };
    const fields = fieldsOf(node);
    return {
      id: wordOf(fields.id) ?? base.id,
      action: wordOf(fields.action) ?? base.action,
      caption: wordOf(fields.caption) ?? (base.caption === OUTSIDE && fields.action ? '' : base.caption),
    };
  }
  if (node?.type === 'CallExpression') {
    return callStep(node);
  }
  if (node?.type === 'Identifier') {
    const known = named.get(node.name);
    return known ? stepOf(known, new Map()) : { id: node.name, action: node.name, caption: OUTSIDE };
  }
  if (node?.type === 'SpreadElement' && node.argument?.type === 'Identifier') {
    return { id: node.argument.name, action: node.argument.name, caption: OUTSIDE };
  }
  return { id: null, action: '', caption: '' };
}

const namedIn = (program) =>
  new Map(
    program.body
      .filter((node) => node.type === 'VariableDeclaration')
      .flatMap((node) => node.declarations)
      .filter((one) => one.id?.type === 'Identifier' && ['ObjectExpression', 'CallExpression'].includes(one.init?.type))
      .map((one) => [one.id.name, one.init]),
  );

export function storyOf(text) {
  if (typeof text !== 'string') {
    return null;
  }
  try {
    const { program, errors } = require('oxc-parser').parseSync('story.mjs', text);
    const told = program.body.find((node) => node.type === 'ExportDefaultDeclaration')?.declaration;
    if (errors.length > 0 || told?.type !== 'ObjectExpression') {
      return null;
    }
    const fields = fieldsOf(told);
    const named = namedIn(program);
    const steps =
      fields.steps?.type === 'ArrayExpression' ? fields.steps.elements.map((one) => stepOf(one, named)) : [];
    return { id: wordOf(fields.id), story: wordOf(fields.story) ?? '', about: wordOf(fields.about) ?? '', steps };
  } catch {
    return null;
  }
}

const sameStep = (a, b) => a.action === b.action && a.caption === b.caption;

export function stepChanges(before, after) {
  const now = storyOf(after);
  if (!now) {
    return null;
  }
  const was = storyOf(before)?.steps ?? [];
  const old = new Map(was.filter((step) => step.id).map((step) => [step.id, step]));
  const steps = now.steps.map((step) => {
    const prior = step.id ? old.get(step.id) : null;
    return { ...step, mark: prior ? (sameStep(prior, step) ? 'same' : 'changed') : 'new' };
  });
  const kept = new Set(now.steps.map((step) => step.id));
  return { ...now, fresh: before === null, steps, removed: was.filter((step) => step.id && !kept.has(step.id)) };
}

const marked = (marks, mark) => Object.values(marks ?? {}).filter((one) => (one.mark ?? one) === mark).length;

function fact(n, tone, words) {
  return n > 0 ? [{ tone, text: words(n) }] : [];
}

export function mapFacts(changes) {
  return [
    ...fact(marked(changes.parts, 'new'), 'green', (n) => plural(n, 'new part')),
    ...fact(marked(changes.parts, 'changed'), 'blue', (n) => plural(n, 'part changes', 'parts change')),
    ...fact(marked(changes.parts, 'renamed'), 'blue', (n) => plural(n, 'part renamed', 'parts renamed')),
    ...fact(marked(changes.areas, 'new'), 'green', (n) => plural(n, 'new area')),
    ...fact(marked(changes.areas, 'renamed'), 'blue', (n) => plural(n, 'area renamed', 'areas renamed')),
    ...fact(changes.removed?.length ?? 0, 'red', (n) => plural(n, 'part removed', 'parts removed')),
  ];
}

export function threatFacts(changes) {
  return [
    ...fact(marked(changes.threats, 'new'), 'green', (n) => plural(n, 'new threat')),
    ...fact(marked(changes.threats, 'changed'), 'blue', (n) => plural(n, 'threat changes', 'threats change')),
    ...fact(changes.removed?.length ?? 0, 'red', (n) => plural(n, 'threat removed', 'threats removed')),
  ];
}

export function storyFacts(changes) {
  return [
    ...fact(marked(changes.stories, 'new'), 'green', (n) => plural(n, 'new story', 'new stories')),
    ...fact(marked(changes.stories, 'changed'), 'blue', (n) => plural(n, 'story changes', 'stories change')),
    ...fact(changes.removed?.length ?? 0, 'red', (n) => plural(n, 'story removed', 'stories removed')),
  ];
}

export function tokenFacts(tokens) {
  const fresh = tokens.filter((token) => token.before === null).length;
  const gone = tokens.filter((token) => token.after === null).length;
  return [
    ...fact(tokens.length - fresh - gone, 'blue', (n) => plural(n, 'token changes', 'tokens change')),
    ...fact(fresh, 'green', (n) => plural(n, 'new token')),
    ...fact(gone, 'red', (n) => plural(n, 'token removed', 'tokens removed')),
  ];
}

export function stepFacts(story) {
  if (!story) {
    return [];
  }
  const count = (mark) => story.steps.filter((step) => step.mark === mark).length;
  return [
    ...(story.fresh ? [{ tone: 'green', text: `New story, ${plural(story.steps.length, 'step')}` }] : []),
    ...fact(story.fresh ? 0 : count('new'), 'green', (n) => plural(n, 'new step')),
    ...fact(count('changed'), 'blue', (n) => plural(n, 'step changes', 'steps change')),
    ...fact(story.removed.length, 'red', (n) => plural(n, 'step removed', 'steps removed')),
  ];
}
