import { spawnSync } from 'node:child_process';

const NOWHERE = 'delamain-refuses-push://';
const NETWORK = ['https://', 'http://', 'ssh://', 'git+ssh://', 'ssh+git://', 'git://', 'git@'];
const REMOTE = /^remote\.(?<name>.+)\.(?<kind>url|pushurl)\n(?<address>[\s\S]*)$/u;

function isNetwork(address) {
  if (/^[a-z][a-z\d+.-]*:\/\//iu.test(address)) {
    return !/^file:/iu.test(address);
  }
  return /^[^/\\]{2,}:/u.test(address);
}

function remotesOf(cwd) {
  const { stdout } = spawnSync('git', ['config', '-z', '--get-regexp', String.raw`^remote\..*\.(url|pushurl)$`], {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
  });
  const remotes = new Map();
  for (const line of (stdout ?? '').split('\0')) {
    const { name, kind, address } = REMOTE.exec(line)?.groups ?? {};
    if (name) {
      const one = remotes.get(name) ?? { url: [], pushurl: [] };
      one[kind].push(address);
      remotes.set(name, one);
    }
  }
  return remotes;
}

function refusing(name, { pushurl }) {
  const key = `remote.${name}.pushurl`;
  const refuse = [key, `${NOWHERE}${name}`];
  return pushurl.length > 0 ? [[key, ''], refuse] : [refuse];
}

function settingsOf(cwd) {
  const remotes = [...remotesOf(cwd)].filter(([, { url, pushurl }]) => [...url, ...pushurl].some(isNetwork));
  const own = remotes
    .flatMap(([, { url, pushurl }]) => [...url, ...pushurl])
    .filter(isNetwork)
    .map((address) => address.replace(/[^/:]*\/?$/u, ''));
  return [
    ...Array.from(new Set([...NETWORK, ...own]), (start) => [`url.${NOWHERE}.pushInsteadOf`, start]),
    ...remotes.flatMap(([name, remote]) => refusing(name, remote)),
  ];
}

export function pushNowhere(cwd, env) {
  const given = /^\d+$/u.test(env.GIT_CONFIG_COUNT ?? '') ? Number(env.GIT_CONFIG_COUNT) : 0;
  const settings = settingsOf(cwd);
  return {
    ...env,
    GIT_CONFIG_COUNT: String(given + settings.length),
    ...Object.fromEntries(
      settings.flatMap(([key, value], at) => [
        [`GIT_CONFIG_KEY_${given + at}`, key],
        [`GIT_CONFIG_VALUE_${given + at}`, value],
      ]),
    ),
  };
}
