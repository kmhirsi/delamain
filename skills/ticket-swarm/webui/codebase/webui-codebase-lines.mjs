import path from 'node:path';

export const LINES_MAX = 4000;
export const LOOSE_MAX = 40;

export const isFolderLine = (name) => name.endsWith('/') || name.endsWith('/*');

function treeOf(files) {
  const root = { name: '', kids: new Map(), files: [], count: 0 };
  for (const file of files) {
    let node = root;
    node.count += 1;
    let from = 0;
    for (let slash = file.indexOf('/'); slash >= 0; slash = file.indexOf('/', from)) {
      const name = file.slice(0, slash + 1);
      if (!node.kids.has(name)) {
        node.kids.set(name, { name, kids: new Map(), files: [], count: 0 });
      }
      node = node.kids.get(name);
      node.count += 1;
      from = slash + 1;
    }
    node.files.push(file);
  }
  return root;
}

const under = (node) => [...node.files, ...[...node.kids.values()].flatMap(under)];

function split(node) {
  if (node.loose) {
    return node.count > 1 && node.count <= LOOSE_MAX
      ? node.files.map((file) => ({ name: file, kids: new Map(), files: [file], count: 1 }))
      : null;
  }
  const right =
    node.files.length === 0
      ? []
      : [{ name: `${node.name}*`, kids: new Map(), files: node.files, count: node.files.length, loose: true }];
  if (node.kids.size === 0) {
    return node.name && node.files.length > 1 ? split(right[0]) : null;
  }
  return [...node.kids.values(), ...right];
}

export function linesOf(files, limit = LINES_MAX) {
  if (files.length <= limit) {
    return new Map(files.map((file) => [file, [file]]));
  }
  const byCount = [];
  const push = (node) => {
    byCount[node.count] = [...(byCount[node.count] ?? []), node];
  };
  const kept = [];
  let total = 0;
  const rest = treeOf(files);
  const tops = split(rest).flatMap((node) =>
    node.name === '*' ? node.files.map((file) => ({ name: file, kids: new Map(), files: [file], count: 1 })) : [node],
  );
  for (const node of tops) {
    push(node);
    total += 1;
  }
  for (let count = byCount.length - 1; count > 0; count--) {
    for (let at = 0; at < (byCount[count]?.length ?? 0); at++) {
      const node = byCount[count][at];
      const pieces = split(node);
      if (pieces === null || total + pieces.length - 1 > limit) {
        kept.push(node);
        continue;
      }
      total += pieces.length - 1;
      for (const piece of pieces) {
        push(piece);
      }
    }
  }
  return new Map(kept.map((node) => [node.name, under(node)]));
}

const stem = (file) => path.posix.basename(file, path.posix.extname(file)).toLowerCase();
const LEAD = /^(?:readme|index|main|mod|lib|core|init|__init__|package)$/u;

export function leadOf(name, files) {
  const own = path.posix.basename(name.replace(/\/\*?$/u, '')).toLowerCase();
  const rank = (file) => (stem(file) === own ? 0 : LEAD.test(stem(file)) ? 1 : 2) * 100 + file.split('/').length;
  return files.reduce((best, file) => (rank(file) < rank(best) ? file : best));
}
