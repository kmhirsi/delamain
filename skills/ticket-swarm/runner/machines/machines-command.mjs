import { writeFileSync } from 'node:fs';
import { opt } from '../commands/options.mjs';
import { dryRun } from './dry-run.mjs';
import { SETUP_FILE, setupCommand, setupScript } from './setup-script.mjs';
import {
  addMachine,
  downOf,
  findMachine,
  isReady,
  listMachines,
  PORT,
  removeMachine,
  repoKey,
  trialOf,
} from './store.mjs';

const minutes = (ms) => `${Math.floor(ms / 60e3)} min ${Math.round((ms % 60e3) / 1000)} s`;

function need(id) {
  if (!findMachine(id)) {
    throw new Error(`There is no machine ${id ?? ''}. See: machines list`);
  }
  return id;
}

function wordsOf(machine, repo) {
  const here = machine.repos[repo];
  if (downOf(machine.id)) {
    return `no answer: ${downOf(machine.id).why}`;
  }
  if (isReady(machine, repo)) {
    return `ready, ${here.gates} gate(s) at once, a gate in ${minutes(here.gateMs)}`;
  }
  return `not used in this repo yet${trialOf(machine.id)?.why ? `: ${trialOf(machine.id).why}` : ''}`;
}

const ACTIONS = {
  list(cfg) {
    const all = listMachines();
    const lines = all.map((m) => `${m.id}  ${m.host}:${m.port}  ${wordsOf(m, repoKey(cfg.root))}`);
    console.log(lines.length > 0 ? lines.join('\n') : 'No machines. Add one: machines add <name> <address>');
  },
  setup(_cfg, [file = SETUP_FILE]) {
    writeFileSync(file, setupScript());
    console.log(`${file} written. Copy it to the machine and run there: ${setupCommand()}`);
  },
  add(_cfg, [name, host = name, ...rest]) {
    const machine = addMachine({ name, host, port: Number(opt(rest, '--port', String(PORT))) });
    console.log(`${machine.id} added. Next: machines dry-run ${machine.id}`);
  },
  async 'dry-run'(cfg, [id]) {
    const result = await dryRun({ id: need(id), cwd: cfg.root });
    if (!result) {
      const { why, detail, files = [] } = trialOf(id);
      throw new Error([`${id} cannot join: ${why}`, detail, ...files].filter(Boolean).join('\n'));
    }
    console.log(`${id} joined: ${result.gates} gate(s) at once, a gate in ${minutes(result.gateMs)}`);
  },
  remove(_cfg, [id]) {
    removeMachine(need(id));
    console.log(`${id} removed. To clean the machine itself, run there: bash ${SETUP_FILE} remove`);
  },
};

export async function machinesCommand(cfg, [action = 'list', ...rest]) {
  if (!Object.hasOwn(ACTIONS, action)) {
    throw new Error(`machines takes one of: ${Object.keys(ACTIONS).join(', ')}`);
  }
  await ACTIONS[action](cfg, rest);
}
