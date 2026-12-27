import { test } from 'node:test';
import assert from 'node:assert/strict';
import { antigravityProvider } from './antigravity.mjs';
import { AGENT_DENY, ORCH_DENY, SELF } from './claude.mjs';

const WORKER_ROLES = ['swarm-coder', 'swarm-reviewer'];

const SAMPLE = {
  'Bash(git push:*)': 'git push origin HEAD',
  'Bash(git rebase:*)': 'git rebase main',
  'Bash(git branch -D:*)': 'git branch -D feature',
  'Bash(git worktree:*)': 'git worktree remove ../other',
  'Bash(gh issue close:*)': 'gh issue close 7',
  'Bash(gh issue edit:*)': 'gh issue edit 7 --add-label done',
  'Bash(gh issue comment:*)': 'gh issue comment 7 --body hi',
  'Bash(gh project:*)': 'gh project item-edit --id I1',
  'Bash(gh pr:*)': 'gh pr merge 3',
  'Bash(npm test:*)': 'npm test -- x.test.mjs',
  'Bash(npm run test:*)': 'npm run test',
  'Bash(npm run test:unit:*)': 'npm run test:unit -- x.test.mjs',
  [`Bash(node "${SELF}" automerge:*)`]: `node "${SELF}" automerge 7`,
  'Bash(node *swarm.mjs* automerge*)': 'node ./skills/ticket-swarm/swarm.mjs automerge 7',
  'Bash(node *swarm.mjs* publish*)': 'node ./skills/ticket-swarm/swarm.mjs publish 7',
  'Bash(node *swarm.mjs* publish*--approve*)': 'node ./skills/ticket-swarm/swarm.mjs publish 7 --approve abc',
  'Bash(node *cli.mjs* swarm* automerge*)': 'node ./bin/cli.mjs swarm automerge 7',
  'Bash(delamain* swarm* automerge*)': 'delamain swarm automerge 7',
  'Bash(*/delamain* swarm* automerge*)': '/usr/local/bin/delamain swarm automerge 7',
  'Bash(npx *delamain* swarm* automerge*)': 'npx @kmhirsi/delamain swarm automerge 7',
  'Bash(node *cli.mjs* swarm* publish*)': 'node ./bin/cli.mjs swarm publish 7',
  'Bash(delamain* swarm* publish*)': 'delamain swarm publish 7',
  'Bash(*/delamain* swarm* publish*)': '/usr/local/bin/delamain swarm publish 7',
  'Bash(npx *delamain* swarm* publish*)': 'npx @kmhirsi/delamain swarm publish 7',
  'Bash(node *cli.mjs* swarm* publish*--approve*)': 'node ./bin/cli.mjs swarm publish 7 --approve abc',
  'Bash(delamain* swarm* publish*--approve*)': 'delamain swarm publish 7 --approve abc',
  'Bash(*/delamain* swarm* publish*--approve*)': '/usr/local/bin/delamain swarm publish 7 --approve abc',
  'Bash(npx *delamain* swarm* publish*--approve*)': 'npx @kmhirsi/delamain swarm publish 7 --approve abc',
  'Bash(git reset --hard:*)': 'git reset --hard HEAD',
  'Bash(git clean:*)': 'git clean -fd',
  'Bash(gh issue delete:*)': 'gh issue delete 7',
  'Bash(gh repo delete:*)': 'gh repo delete acme/scratch',
};

const ALLOWED = [
  'git status',
  'git diff HEAD',
  'git add -- a.txt',
  'git commit -m "add a"',
  `node "${SELF}" lock npm test`,
];

const commandOf = (entry) => entry.replace(/^Bash\(/u, '').replace(/(?::\*)?\)$/u, '');

function refuses(rules, line) {
  return rules.some((rule) => {
    const m = /^command\(regex:(?<re>[\s\S]*)\)$/u.exec(rule);
    return Boolean(m) && new RegExp(`^(?:${m.groups.re})$`).test(line);
  });
}

function denyOf(args) {
  const i = args.indexOf('--settings');
  assert.notEqual(i, -1, `no --settings in ${args.join(' ')}`);
  return JSON.parse(args[i + 1]).permissions.deny;
}

const workerDeny = (role) =>
  denyOf(antigravityProvider.prepareRun({ role, model: 'sonnet', prompt: 'go', cfg: {} }).args);

const orchDeny = () => denyOf(antigravityProvider.orchArgs({ prompt: 'go', model: 'opus', cfg: {} }));

function formsOf(entry) {
  const cmd = commandOf(entry);
  const line = SAMPLE[entry];
  const forms = [];
  if (cmd.startsWith('git ')) {
    const verb = cmd.slice(4);
    forms.push(`git -C . ${verb}`, `git -c x=y ${verb}`, `git --no-pager ${verb}`);
  }
  forms.push(`sh -c "${line}"`, `bash -c "${line}"`, `bash -lc "${line}"`);
  return forms;
}

function legacyRule(entry) {
  const re = commandOf(entry)
    .split('*')
    .map((p) => p.replaceAll(/[.*+?^${}()|[\]\\]/gu, '\\$&'))
    .join('.*');
  const exempt = commandOf(entry).startsWith('npm ') ? String.raw`(?!node\s[^;&|]*swarm\.mjs"?\slock\s[^;&|]*$)` : '';
  return `command(regex:${exempt}.*${re}.*)`;
}

for (const [label, deny] of [
  ['worker', () => workerDeny('swarm-coder')],
  ['Orchestrator', orchDeny],
]) {
  const entries = label === 'worker' ? AGENT_DENY : ORCH_DENY;

  void test(`${label} deny list: every entry has a sample line here`, () => {
    for (const entry of entries) {
      assert.ok(SAMPLE[entry], entry);
    }
  });

  void test(`${label} deny list: reworded git and shell forms of each command are refused`, () => {
    const rules = deny();
    for (const entry of entries) {
      for (const form of formsOf(entry)) {
        assert.ok(refuses(rules, form), `${label} ${entry}: ${form}`);
      }
    }
  });

  void test(`${label} deny list: every rule held before #106 is still there`, () => {
    const rules = deny();
    for (const entry of entries) {
      assert.ok(rules.includes(legacyRule(entry)), `${label} ${entry}: ${legacyRule(entry)}`);
    }
  });

  void test(`${label} deny list: no added rule has a space inside a group or a character class`, () => {
    for (const rule of deny()) {
      const m = /^command\(regex:(?<re>[\s\S]*)\)$/u.exec(rule);
      if (!m) {
        continue;
      }
      const re = m.groups.re;
      assert.doesNotMatch(re, /\[[^\]]* [^\]]*\]/u, `${label}: ${rule}`);
      assert.doesNotMatch(re, /\([^)]* [^)]*\)/u, `${label}: ${rule}`);
    }
  });
}

void test('git push has the option and shell rules of the ticket, in both lists', () => {
  const exact = [
    'command(regex:.*git -C .* push.*)',
    'command(regex:.*git -c .* push.*)',
    'command(regex:.*git --.* push.*)',
    'command(regex:.*sh -c .*git.+push.*)',
    'command(regex:.*bash -c .*git.+push.*)',
    'command(regex:.*bash -lc .*git.+push.*)',
    'command(regex:.*sh -c .*gh.+issue.+close.*)',
  ];
  for (const rule of exact) {
    assert.ok(workerDeny('swarm-coder').includes(rule), `worker: ${rule}`);
    assert.ok(orchDeny().includes(rule), `Orchestrator: ${rule}`);
  }
});

void test('the reworded rules leave the commands an agent needs alone', () => {
  for (const role of WORKER_ROLES) {
    const rules = workerDeny(role);
    for (const line of ALLOWED) {
      assert.equal(refuses(rules, line), false, `${role}: ${line}`);
    }
  }
});
