function table(spec) {
  const flags = new Map();
  for (const [kind, names] of Object.entries(spec)) {
    for (const [name, short] of names.split(' ').map((one) => one.split(','))) {
      flags.set(`--${name}`, { kind, name });
      if (short) {
        flags.set(`-${short}`, { kind, name });
      }
    }
  }
  return flags;
}

const LINKS = 'blocked-by blocking parent';
const EDITS =
  'add-assignee add-blocked-by add-blocking add-label add-project add-sub-issue ' +
  'remove-assignee remove-blocked-by remove-blocking remove-label remove-project remove-sub-issue';
const PRINTS = 'format jq,q template,t';

const WRITES = {
  'issue create': table({
    repo: 'repo,R',
    text: `title,t body,b assignee,a label,l milestone,m project,p template,T type ${LINKS}`,
    file: 'body-file,F',
  }),
  'issue edit': table({
    repo: 'repo,R',
    text: `title,t body,b milestone,m parent type ${EDITS}`,
    file: 'body-file,F',
    bool: 'remove-milestone remove-parent remove-type',
  }),
  'issue comment': table({
    repo: 'repo,R',
    text: 'body,b',
    file: 'body-file,F',
    bool: 'edit-last delete-last create-if-none yes',
  }),
  'issue close': table({ repo: 'repo,R', text: 'comment,c reason,r duplicate-of' }),
  'issue reopen': table({ repo: 'repo,R', text: 'comment,c' }),
  'label create': table({ repo: 'repo,R', text: 'color,c description,d', bool: 'force,f' }),
  'label edit': table({ repo: 'repo,R', text: 'color,c description,d name,n' }),
  'label delete': table({ repo: 'repo,R', bool: 'yes' }),
  'project item-add': table({ owner: 'owner', text: `url ${PRINTS}` }),
  'project item-create': table({ owner: 'owner', text: `title body ${PRINTS}` }),
  'project item-edit': table({
    owner: 'owner',
    text: `id project-id field field-id text title body number date value url iteration-id single-select-option-id ${PRINTS}`,
    bool: 'clear',
  }),
  'project item-delete': table({ owner: 'owner', text: `id ${PRINTS}` }),
  'project create': table({ owner: 'owner', text: `title ${PRINTS}` }),
  'project link': table({ owner: 'owner', repo: 'repo,R' }),
  'project field-create': table({ owner: 'owner', text: `name data-type single-select-options ${PRINTS}` }),
  'pr create': table({ repo: 'repo,R', text: 'title,t body,b base,B head,H', bool: 'draft,d' }),
  'pr edit': table({ repo: 'repo,R', text: 'title,t body,b' }),
  api: table({
    raw: 'raw-field,f',
    typed: 'field,F',
    file: 'input',
    text: 'method,X header,H hostname cache preview,p jq,q template,t',
    bool: 'paginate slurp include,i silent verbose allow-escape-sequences',
  }),
};

const READS = {
  issue: 'list view status',
  pr: 'list view checks diff status checkout',
  repo: 'list view clone',
  run: 'list view watch download',
  workflow: 'list view',
  release: 'list view download verify verify-asset',
  label: 'list',
  project: 'list view item-list field-list',
  gist: 'list view clone',
  search: 'code commits issues prs repos',
  cache: 'list',
  secret: 'list',
  variable: 'list get',
  ruleset: 'list view check',
  org: 'list',
  config: 'list get',
  extension: 'list search',
  attestation: 'verify',
  auth: 'status',
};
const ALONE = new Set(['status', 'version', 'help', 'completion', 'licenses', '--version', '--help', '-h']);
const GROUPS = new Set([
  ...Object.keys(READS),
  ...'api alias co codespace cs browse ssh-key gpg-key agent-task skill preview ext extensions at copilot'.split(' '),
]);
const ALIASES = { new: 'create', ls: 'list' };

function pathOf(args) {
  const found = [];
  for (let at = 0; at < args.length && found.length < 2; at++) {
    const arg = args[at];
    if (arg === '--') {
      break;
    }
    if (!arg.startsWith('-') || arg === '-') {
      found.push(at);
      if (args[at] === 'api') {
        break;
      }
    } else if (!arg.includes('=') && (arg.startsWith('--') || arg.length === 2)) {
      at++;
    }
  }
  return found;
}

function takeLong(arg, rest, flags) {
  const [name] = arg.split('=', 1);
  const flag = flags.get(name);
  const joined = arg.length > name.length;
  if (!flag || flag.kind === 'bool') {
    return { flag, name, value: joined ? arg.slice(name.length + 1) : 'true', used: 0 };
  }
  return { flag, name, value: joined ? arg.slice(name.length + 1) : rest[0], used: joined ? 0 : 1 };
}

function takeShort(arg, rest, flags) {
  const name = arg.slice(0, 2);
  const tail = arg.slice(2);
  const flag = flags.get(name);
  if (flag && flag.kind !== 'bool' && tail) {
    return { flag, name, value: tail.replace(/^=/u, ''), used: 0 };
  }
  if (flag?.kind === 'bool' && tail) {
    return { flag, name, value: 'true', used: 0, more: tail.startsWith('=') ? null : `-${tail}` };
  }
  return takeLong(arg, rest, flags);
}

function readFlags(args, flags) {
  const words = [];
  const values = [];
  const queue = [...args];
  while (queue.length > 0) {
    const arg = queue.shift();
    if (arg === '--') {
      return { words: [...words, ...queue], values };
    }
    if (!arg.startsWith('-') || arg === '-') {
      words.push(arg);
      continue;
    }
    const { flag, name, value, used, more } = (arg.startsWith('--') ? takeLong : takeShort)(arg, queue, flags);
    if (!flag || value === undefined) {
      return { words, values, unknown: name };
    }
    queue.splice(0, used, ...(more ? [more] : []));
    values.push({ ...flag, value });
  }
  return { words, values };
}

export function readGh(given) {
  const args = given.map(String);
  const at = pathOf(args);
  const path = at.map((one) => args[one]);
  if (path.length === 0) {
    return { name: args.join(' '), read: args.every((arg) => ALONE.has(arg)) };
  }
  const [group, verb] = [path[0], ALIASES[path[1]] ?? path[1]];
  const name = verb === undefined ? group : `${group} ${verb}`;
  const helped = args.length === path.length + 1 && ['--help', '-h'].includes(args.at(-1));
  const read = ALONE.has(group) || READS[group]?.split(' ').includes(verb);
  if (helped || read || !Object.hasOwn(WRITES, name)) {
    return { name, read: Boolean(helped || read) };
  }
  const rest = args.filter((_, one) => !at.includes(one));
  return { name, read: false, known: true, ...readFlags(rest, WRITES[name]) };
}

export const namesGroup = (args) => GROUPS.has(args[pathOf(args)[0]]);

export const lastOf = (call, name) => call.values.findLast((one) => one.name === name)?.value ?? null;

export function repoName(text) {
  const plain = String(text)
    .trim()
    .toLowerCase()
    .replace(/^[a-z+]+:\/\//u, '')
    .replace(/^[^@/]*@/u, '')
    .replace(/^([^/:]+):(?:\d+\/)?/u, '$1/')
    .replace(/\/+$/u, '')
    .replace(/\.git$/u, '');
  const parts = plain.split('/');
  return parts.length === 3 && ['github.com', 'www.github.com'].includes(parts[0]) ? parts.slice(1).join('/') : plain;
}

export function rootFields(query) {
  const plain = query.replace(/"""[\s\S]*?"""|"(?:\\.|[^"\\\n])*"/gu, '""').replace(/#[^\n]*/gu, '');
  const fields = [];
  let braces = 0;
  let round = 0;
  for (const [token] of plain.matchAll(/[{}()]|\.{3}|[A-Za-z_]\w*(?:\s*:\s*[A-Za-z_]\w*)?/gu)) {
    if (token === '(' || token === ')') {
      round += token === '(' ? 1 : -1;
    } else if (round === 0 && (token === '{' || token === '}')) {
      braces += token === '{' ? 1 : -1;
    } else if (round === 0 && braces === 1) {
      fields.push(token.split(':').at(-1).trim());
    }
  }
  return { writes: /(?:^|[}\s])(?:mutation|subscription)\b/u.test(plain), fields };
}
