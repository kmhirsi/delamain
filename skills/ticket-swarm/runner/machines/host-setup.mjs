import { userInfo } from 'node:os';
import { lineSplitter } from '../merge/gate-progress.mjs';
import { sshLogin, whyNot } from './host-login.mjs';
import { setupScript } from './setup-script.mjs';
import { findMachine, patchMachine } from './store.mjs';

export const HOST_STEPS = ['Sign in', 'Docker', 'Build', 'Start'];
const KEEP_LINES = 200;
const SSH_FAILED = 255;
const NEEDS_SUDO = 77;
const END = 'DELAMAIN_SETUP_EOF';
const MARKS = [
  [/^==> Installing Docker/u, { step: 1, what: 'Installing Docker', pct: 0 }],
  [/^==> The worker gets/u, { step: 2, what: 'Building the worker', pct: 0 }],
  [/^==> Starting it/u, { step: 3, what: 'Starting it', pct: 0, end: '' }],
];
const BUILD = /(?:\[(?:[\w-]+ )?|^Step )(?<at>\d+)\/(?<of>\d+)/u;
const STOPPED = /^STOPPED: (?<why>.+)$/mu;
const NO_WSL =
  /wsl(?:\.exe)?['"]? is not recognized|no installed distributions|WSL_E_DEFAULT_DISTRO_NOT_FOUND|is not installed/iu;

const quoted = (text) => `'${text.replaceAll("'", String.raw`'\''`)}'`;

export const bootstrap = (script, password) => `D=$(mktemp -d)
trap 'rm -rf "$D"' EXIT
cat > "$D/setup.sh" <<'${END}'
${script.trimEnd()}
${END}
DELAMAIN_SSH=1 DELAMAIN_PASSWORD=${quoted(password)} bash "$D/setup.sh" always < /dev/null 2>&1
exit $?
`;

export function goodUser(user) {
  return typeof user === 'string' && /^[^\s\-\p{Cc}][^\p{Cc}]{0,63}$/u.test(user);
}

function reader(change) {
  const lines = [];
  return lineSplitter((raw) => {
    const line = raw.trimEnd();
    if (!line) {
      return;
    }
    lines.push(line);
    const mark = MARKS.find(([is]) => is.test(line))?.[1];
    const { at, of } = BUILD.exec(line)?.groups ?? {};
    change((now) => ({
      ...mark,
      ...(!mark &&
        now.step === 2 &&
        of && { pct: Math.max(now.pct, Math.round((100 * (at - 1)) / of)), end: `step ${at} of ${of}` }),
      lines: lines.slice(-KEEP_LINES),
    }));
  });
}

function whyFailed({ out, err }) {
  const said = STOPPED.exec(out)?.groups.why;
  if (said) {
    return said;
  }
  return NO_WSL.test(`${out}\n${err}`)
    ? 'WSL with Ubuntu is not there. Run this on it first: wsl --install -d Ubuntu'
    : 'The setup stopped before the end.';
}

export function hostSetups({ home, connect = sshLogin, onDone = () => {} }) {
  const jobs = new Map();
  const change = (job, next) => {
    if (jobs.get(job.id) === job) {
      Object.assign(job.view, typeof next === 'function' ? next(job.view) : next);
    }
  };

  async function go(job) {
    const { host, id } = findMachine(job.id, home);
    const { user, port, secrets } = job;
    job.line = connect({ host, port, user, password: secrets.login });
    const probe = await job.line.run('uname -s || ver');
    if (probe.code === SSH_FAILED || probe.code === -1) {
      change(job, whyNot(probe.err, { password: secrets.login }));
      return;
    }
    const unix = /Linux|Darwin/u.test(probe.out);
    patchMachine(id, () => ({ user }), home);
    change(job, { step: 1, what: 'Looking for Docker', pct: 0 });
    const sudo = secrets.sudo ?? (unix ? secrets.login : '') ?? '';
    const read = reader((next) => change(job, next));
    const done = await job.line.run(unix ? 'bash -s' : 'wsl.exe -e bash -s', {
      input: bootstrap(setupScript(home), sudo),
      onOut: read,
    });
    read('\n');
    if (done.code === NEEDS_SUDO) {
      change(job, { state: 'ask', ask: unix ? 'sudo' : 'wsl', wrong: Boolean(sudo) });
      return;
    }
    job.secrets = {};
    if (done.code === 0) {
      change(job, { state: 'done' });
      onDone(id);
      return;
    }
    const lost = done.code === SSH_FAILED ? 'The connection was lost during the setup.' : whyFailed(done);
    change(job, { state: 'fail', why: lost });
  }

  return {
    of: (id) => jobs.get(id)?.view ?? null,
    start(id, { user, password = '', port = 22 }) {
      const old = jobs.get(id);
      if (old?.view.state === 'run') {
        throw new Error('It is being set up already.');
      }
      const forSudo = old?.view.state === 'ask' && old.view.ask !== 'login';
      const secrets = forSudo ? { ...old.secrets, sudo: password } : { login: password };
      const view = { state: 'run', step: 0, what: 'Signing in', pct: 0, user, lines: [], why: null };
      const job = { id, user, port, secrets, view };
      jobs.set(id, job);
      job.ended = go(job).catch((error) => change(job, { state: 'fail', why: error.message }));
      return job.ended;
    },
    stop(id) {
      jobs.get(id)?.line?.stop();
      jobs.delete(id);
    },
  };
}

export const myName = () => userInfo().username;
