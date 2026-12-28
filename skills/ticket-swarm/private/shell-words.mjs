import path from 'node:path';

const BLANK = /[ \t\r]/u;
const BREAK = /[;|&()\n]/u;
const BASH_LITERAL = /[\s"'`$\\;|&()<>#]/u;
const HEREDOC = /^<<(?<tab>-?)[ \t]*(?:'(?<single>[^'\n]+)'|"(?<double>[^"\n]+)"|\\?(?<plain>[\w.-]+))/u;
const REDIRECT = /^(?:<<<|&>>?|>>|>\||>&|<&|<>|[<>])/u;
const HERE_STRING = /^@(?<quote>['"])[ \t]*\r?\n/u;
const CHOICE = /^\{(?<words>[\w./:-]+(?:,[\w./:-]+)+)\}(?=[\s;|&)]|$)/u;
const EXTENSION = /\.(?:exe|cmd|bat|com|ps1)$/u;
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish']);
const POWERSHELLS = new Set(['powershell', 'pwsh']);
const EVALS = new Set(['eval', 'iex', 'invoke-expression']);
const DEEPEST = 12;
const HIDDEN = '$()';
const ASSIGNED = /^\$?(?:env:)?(?<name>[A-Za-z_]\w*)=(?<value>[\s\S]*)$/u;
const VARIABLE = /\$(?:env:)?(?:\{(?:env:)?(?<braced>\w+)\}|(?<bare>[A-Za-z_]\w*))/giu;
const DECLARES = new Set(['export', 'declare', 'local', 'readonly', 'typeset', 'env', 'set']);
const WRAPPERS = new Set(
  '& command builtin exec env sudo nohup time timeout nice setsid xargs then do else if while until ! {'.split(' '),
);
const PASSED = /^(?:-.*|\{\}|\d+(?:\.\d+)?[smhd]?)$/u;

export const POWERSHELL = 'PowerShell';

const named = (text) => path.posix.basename(text).toLowerCase().replace(EXTENSION, '');

export function namesOf(word) {
  return [named(word.replaceAll('\\', '/')), named(word.replaceAll(/[\\^`]/gu, ''))];
}

export const isProgram = (word, name) => namesOf(word).includes(name);

const inSet = (word, set) => namesOf(word).some((name) => set.has(name));

class Reader {
  constructor(text, shell) {
    this.text = text;
    this.bash = shell !== POWERSHELL;
    this.at = 0;
    this.commands = [];
    this.waiting = [];
    this.start();
  }

  start(piped = false) {
    this.command = { words: [], input: [], piped };
    this.word = null;
    this.next = null;
  }

  add(text) {
    this.word = (this.word ?? '') + text;
  }

  endWord() {
    if (this.word === null) {
      return;
    }
    if (this.next === null) {
      this.command.words.push(this.word);
    } else if (this.next === 'input') {
      this.command.input.push(this.word);
    }
    this.word = null;
    this.next = null;
  }

  endCommand(piped = false) {
    this.endWord();
    if (this.command.words.length > 0) {
      this.commands.push(this.command);
    }
    this.start(piped);
  }

  inner(stop) {
    const { command, word, next } = this;
    this.start();
    this.read(stop);
    this.endCommand();
    Object.assign(this, { command, word, next });
  }

  apart(text) {
    const reader = new Reader(text, this.bash ? 'Bash' : POWERSHELL);
    reader.quoted('');
    this.commands.push(...reader.commands);
  }

  escaped() {
    const next = this.text[this.at + 1] ?? '';
    this.at += 2;
    if (next === '\n') {
      return;
    }
    this.add(this.bash && !BASH_LITERAL.test(next) ? `\\${next}` : next);
  }

  single() {
    this.at++;
    this.add('');
    while (this.at < this.text.length) {
      const char = this.text[this.at];
      if (char === "'" && !this.bash && this.text[this.at + 1] === "'") {
        this.at++;
      } else if (char === "'") {
        this.at++;
        return;
      }
      this.add(char);
      this.at++;
    }
  }

  substituted() {
    if (this.text.startsWith('$(', this.at)) {
      this.at += 2;
      this.inner(')');
      this.add(HIDDEN);
      return true;
    }
    if (this.bash && this.text[this.at] === '`') {
      this.at++;
      this.inner('`');
      this.add(HIDDEN);
      return true;
    }
    return false;
  }

  quoted(end = '"') {
    this.add('');
    const escape = this.bash ? '\\' : '`';
    while (this.at < this.text.length) {
      const char = this.text[this.at];
      if (char === end) {
        this.at++;
        return;
      }
      if (char === escape) {
        this.escaped();
      } else if (!this.substituted()) {
        this.add(char);
        this.at++;
      }
    }
  }

  hereString() {
    const open = HERE_STRING.exec(this.text.slice(this.at));
    if (!open || this.word !== null) {
      return false;
    }
    const from = this.at + open[0].length;
    const close = this.text.indexOf(`\n${open.groups.quote}@`, from - 1);
    const body = this.text.slice(from, close < 0 ? undefined : close);
    this.add(body);
    if (open.groups.quote === '"') {
      this.apart(body);
    }
    this.at = close < 0 ? this.text.length : close + 3;
    return true;
  }

  heredoc() {
    const open = this.bash ? HEREDOC.exec(this.text.slice(this.at)) : null;
    if (!open) {
      return false;
    }
    const { tab, single, double, plain } = open.groups;
    this.endWord();
    this.waiting.push({ command: this.command, end: single ?? double ?? plain, tab, live: Boolean(plain) });
    this.at += open[0].length;
    return true;
  }

  bodies() {
    for (const { command, end, tab, live } of this.waiting.splice(0)) {
      const lines = this.text.slice(this.at).split('\n');
      const last = lines.findIndex((line) => (tab ? line.trimStart() : line).trimEnd() === end);
      const body = lines.slice(0, last < 0 ? undefined : last).join('\n');
      command.input.push(body);
      if (live) {
        this.apart(body);
      }
      this.at = last < 0 ? this.text.length : this.at + lines.slice(0, last + 1).join('\n').length + 1;
    }
  }

  redirect() {
    const open = REDIRECT.exec(this.text.slice(this.at, this.at + 3));
    if (!open) {
      return false;
    }
    if (/^[\d*]+$/u.test(this.word ?? '')) {
      this.word = null;
    }
    this.endWord();
    this.next = open[0] === '<<<' ? 'input' : 'skip';
    this.at += open[0].length;
    return true;
  }

  process() {
    if (!/^[<>]\(/u.test(this.text.slice(this.at, this.at + 2))) {
      return false;
    }
    this.at += 2;
    this.add('');
    this.inner(')');
    return true;
  }

  braces(char) {
    if (this.bash) {
      const { words } = CHOICE.exec(this.word === null && char === '{' ? this.text.slice(this.at) : '')?.groups ?? {};
      this.command.words.push(...(words?.split(',') ?? []));
      this.at += words ? words.length + 2 : 0;
      return Boolean(words);
    }
    if (char !== '{') {
      return false;
    }
    if (/[$@]$/u.test(this.word ?? '')) {
      const end = this.text.indexOf('}', this.at);
      this.add(this.text.slice(this.at, end < 0 ? undefined : end + 1));
      this.at = end < 0 ? this.text.length : end + 1;
      return true;
    }
    this.endCommand();
    this.at++;
    this.inner('}');
    return true;
  }

  operator(char) {
    this.at++;
    const piped = char === '|' && this.text[this.at] !== '|';
    this.endCommand(piped);
    if (char === '\n') {
      this.bodies();
    } else if (char === '(') {
      this.inner(')');
    }
  }

  step() {
    const char = this.text[this.at];
    if (char === "'") {
      this.single();
    } else if (char === '"') {
      this.at++;
      this.quoted();
    } else if (char === (this.bash ? '\\' : '`')) {
      this.escaped();
    } else if (char === '#' && this.word === null) {
      const end = this.text.indexOf('\n', this.at);
      this.at = end < 0 ? this.text.length : end;
    } else if (BLANK.test(char)) {
      this.endWord();
      this.at++;
    } else if (this.heredoc() || this.process() || this.redirect() || this.braces(char)) {
      return;
    } else if (BREAK.test(char)) {
      this.operator(char);
    } else if (!this.hereString() && !this.substituted()) {
      this.add(char);
      this.at++;
    }
  }

  read(stop) {
    while (this.at < this.text.length) {
      if (this.text[this.at] === stop) {
        this.at++;
        return;
      }
      this.step();
    }
  }
}

function givenTo(rest, flag) {
  const at = rest.findIndex((word) => flag.test(word));
  return at < 0 ? '' : [flag.exec(rest[at]).groups.own, ...rest.slice(at + 1)].filter(Boolean).join(' ');
}

const GIVEN = {
  env: (rest) => givenTo(rest, /^(?:-[a-z]*S|--split-string=?)(?<own>[\s\S]*)$/u),
  npx: (rest) => givenTo(rest, /^(?:-c|--call=?)(?<own>[\s\S]*)$/u),
  npm: (rest) => givenTo(rest, /^(?:-c|--call=?)(?<own>[\s\S]*)$/u),
  trap: (rest) => rest.find((word) => !word.startsWith('-')) ?? '',
  git: (rest) => {
    const each = rest.indexOf('submodule') < 0 ? -1 : rest.indexOf('foreach');
    return each < 0
      ? ''
      : rest
          .slice(each + 1)
          .filter((word) => word !== '--recursive')
          .join(' ');
  },
};

function scriptAfter(words, at) {
  const rest = words.slice(at + 1);
  const taker = namesOf(words[at]).find((name) => Object.hasOwn(GIVEN, name));
  if (taker) {
    return { text: GIVEN[taker](rest) };
  }
  if (inSet(words[at], EVALS)) {
    return { text: rest.join(' '), reads: rest.length === 0 };
  }
  if (inSet(words[at], SHELLS)) {
    const flag = rest.findIndex((word) => /^-[a-z]*c$/iu.test(word));
    return flag >= 0 ? { text: rest[flag + 1] ?? '' } : { reads: rest.every((word) => word.startsWith('-')) };
  }
  if (inSet(words[at], POWERSHELLS)) {
    const flag = rest.findIndex((word) => /^-c(?:o(?:m(?:m(?:a(?:nd?)?)?)?)?)?$/iu.test(word));
    return { text: rest.slice(flag + 1).join(' '), shell: POWERSHELL, reads: rest.at(-1) === '-' || rest.length === 0 };
  }
  if (isProgram(words[at], 'cmd')) {
    const flag = rest.findIndex((word) => /^\/{1,2}[ck]$/iu.test(word));
    return flag >= 0 ? { text: rest.slice(flag + 1).join(' ') } : { reads: rest.length === 0 };
  }
  return null;
}

function scriptsOf(command, before) {
  return command.words.flatMap((_, at) => {
    const found = scriptAfter(command.words, at);
    if (!found) {
      return [];
    }
    const { text, reads, shell } = found;
    const fed =
      command.piped && before
        ? [...before.words, before.words.join(' '), before.words.slice(1).join(' '), ...before.input]
        : [];
    return [text, ...(reads ? [...command.input, ...fed] : [])].filter(Boolean).map((script) => ({ script, shell }));
  });
}

export const isHidden = (word) => word.includes('$');

export function programAt(words) {
  const at = words.findIndex(
    (word) => !ASSIGNED.test(word) && !PASSED.test(word) && !namesOf(word).some((name) => WRAPPERS.has(name)),
  );
  return at < 0 ? words.length : at;
}

function assignedIn(words) {
  if (words[1] === '=' && /^\$\w/u.test(words[0])) {
    return [{ name: words[0].replace(/^\$(?:env:)?/iu, ''), value: words[2] ?? '' }];
  }
  const own = DECLARES.has(words[0]) ? words : words.slice(0, programAt(words));
  return own.flatMap((word) => ASSIGNED.exec(word)?.groups ?? []);
}

function expanded(commands, given) {
  const known = new Map(given);
  const read = (word) =>
    word.replaceAll(VARIABLE, (all, braced, bare) => known.get((braced ?? bare).toLowerCase()) ?? all);
  const full = commands.map((command) => {
    const first = programAt(command.words);
    const words = command.words.flatMap((word, at) => {
      const text = read(word);
      return at === first && text !== word ? text.split(/\s+/u).filter(Boolean) : [text];
    });
    for (const { name, value } of assignedIn(words)) {
      const key = name.toLowerCase();
      known.set(key, known.has(key) && known.get(key) !== value ? null : value);
    }
    return { ...command, words };
  });
  return { full, known };
}

export function commandsOf(text, shell = 'Bash', depth = 0, given = []) {
  if (depth > DEEPEST) {
    throw new Error('The command is nested too deeply to be read.');
  }
  const reader = new Reader(String(text), shell);
  reader.read(null);
  reader.endCommand();
  const { full: commands, known } = expanded(reader.commands, given);
  const nested = commands
    .flatMap((command, at) => scriptsOf(command, commands[at - 1]))
    .filter(({ script }) => script !== text)
    .flatMap(({ script, shell: own }) => commandsOf(script, own ?? 'Bash', depth + 1, known));
  return [...commands.map(({ words }) => words), ...nested];
}
