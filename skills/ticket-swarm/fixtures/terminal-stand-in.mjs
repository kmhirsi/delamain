export function standInPty() {
  const made = [];
  const spawn = (file, args, options) => {
    const heard = { data: null, exit: null };
    const child = {
      file,
      args,
      options,
      pid: 1000 + made.length,
      written: [],
      sizes: [],
      write: (data) => child.written.push(data),
      resize: (cols, rows) => child.sizes.push([cols, rows]),
      kill: () => child.exit(0),
      exit: (exitCode) => heard.exit?.({ exitCode }),
      pause: () => child.written.push('<pause>'),
      resume: () => child.written.push('<resume>'),
      onData: (act) => {
        heard.data = act;
      },
      onExit: (act) => {
        heard.exit = act;
      },
      say: (data) => heard.data(data),
      mark: (body) => heard.data(`\u001B]6973;${options.env.DELAMAIN_TERM_MARK};${body}\u0007`),
    };
    made.push(child);
    return child;
  };
  return { spawn, made };
}

export function promptingPty() {
  const { spawn, made } = standInPty();
  const prompting = (...given) => {
    const child = spawn(...given);
    setImmediate(() => {
      child.mark('A');
      child.say('> ');
      child.mark('B');
    });
    return child;
  };
  return { spawn: prompting, made };
}

export const SHELL = {
  id: 'cmd',
  name: 'Command Prompt',
  icon: 'cmd',
  kind: 'cmd',
  paths: 'native',
  file: 'cmd.exe',
  detail: 'cmd.exe',
  args: [],
  env: {},
};
