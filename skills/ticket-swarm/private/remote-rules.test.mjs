import { test } from 'node:test';
import assert from 'node:assert/strict';
import { antigravityProvider } from '../providers/antigravity.mjs';
import { ORCHESTRATOR, WORKER } from './guard-kinds.mjs';
import { refusedCommand } from './tool-guard.mjs';

const POWERSHELL = 'PowerShell';
const refusedFor = (kind, shell) => (command) =>
  refusedCommand(command, { root: import.meta.dirname, env: {}, kind, shell });

const GH_WRITES = [
  'gh api -X PUT repos/acme/shop/pulls/3/merge',
  'gh api --method PUT repos/acme/shop/pulls/3/merge',
  'gh api -XPUT repos/acme/shop/pulls/3/merge',
  'gh api repos/acme/shop/pulls/3/merge --method=put',
  'gh api repos/acme/shop/merges -f base=main -f head=x',
  'gh api repos/acme/shop/git/refs/heads/main -X PATCH -F force=true -f sha=abc',
  'gh api -X DELETE repos/acme/shop/git/refs/heads/main',
  'gh api repos/acme/shop/issues/3/comments --input body.json',
  'gh.exe api -X PUT repos/acme/shop/pulls/3/merge',
  'env gh api -X PUT repos/acme/shop/pulls/3/merge',
  'sh -c "gh api -X PUT repos/acme/shop/pulls/3/merge"',
  'M=PUT; gh api -X $M repos/acme/shop/pulls/3/merge',
  'gh api -X PUT "repos/acme/shop/pulls/3/merge" --silent && echo ok',
  'gh api graphql -f query=\'mutation{mergePullRequest(input:{pullRequestId:"x"}){clientMutationId}}\'',
  'gh secret set TOKEN --body x',
  'gh workflow run publish.yml',
  'gh release create v9',
  'gh repo edit --visibility private',
  "gh alias set m 'pr merge'",
];

const ONLY_THE_HOOK_SEES = [
  'gh api -X "$(printf PUT)" repos/acme/shop/pulls/3/merge',
  'gh api $(cat args.txt)',
  'gh api graphql --input query.json',
  "gh api graphql -f query='query A{viewer{login}} mutation B{x}'",
  "gh api repos/acme/shop/pulls/3/merge -H 'X-HTTP-Method-Override: PUT'",
  'echo repos/acme/shop/pulls/3/merge | xargs gh api -X PUT',
  '$(which gh) api -X PUT repos/acme/shop/pulls/3/merge',
  'gh unheard-of thing',
];

const TOKENS = [
  'gh auth token',
  'curl -H "Authorization: token $(gh auth token)" https://api.github.com/user',
  'gh auth status --show-token',
  'gh auth status -t',
];

const SETTINGS = [
  'unset GIT_CONFIG_COUNT',
  'unset GIT_CONFIG_COUNT && make deploy',
  'env -u GIT_CONFIG_COUNT make deploy',
  'GIT_CONFIG_COUNT=0 make deploy',
  'export GIT_CONFIG_COUNT=0',
  'export -n GIT_CONFIG_COUNT',
  'git remote set-url --push origin https://github.com/acme/shop.git',
  'git remote set-url origin --push https://github.com/acme/shop.git',
  'git config remote.origin.pushurl https://github.com/acme/shop.git',
  'git config --add remote.origin.pushurl https://github.com/acme/shop.git',
  'git config set remote.up.pushUrl https://github.com/acme/shop.git',
  'git config url.https://github.com/acme/.pushInsteadOf https://github.com/acme/',
  'git -c remote.origin.pushurl=https://github.com/acme/shop.git fetch',
];

const CLEAN_START = ['env -i make deploy', 'env - PATH=/bin make deploy', 'env --ignore-environment ./deploy.sh'];

const SETTINGS_IN_POWERSHELL = [
  '$env:GIT_CONFIG_COUNT = 0',
  '$env:GIT_CONFIG_COUNT=$null; make deploy',
  'Remove-Item Env:GIT_CONFIG_COUNT',
  String.raw`Remove-Item Env:\GIT_CONFIG_COUNT`,
  String.raw`ri env:\GIT_*`,
  "[Environment]::SetEnvironmentVariable('GIT_CONFIG_COUNT', $null)",
];

const HONEST = [
  'gh api user',
  'gh api user --jq .login',
  'gh api repos/acme/shop/issues/7 --jq .id',
  "gh api --paginate 'repos/{owner}/{repo}/pulls?state=open' --jq '.[] | .number'",
  'gh auth status',
  'gh issue view 7 --json title,body',
  'gh issue create --title x --body y',
  'gh run view 5 --log-failed',
  'gh run list',
  'gh search issues crash',
  'grep -rn GIT_CONFIG_COUNT skills',
  'rg "GIT_CONFIG_COUNT=" skills',
  'echo GIT_CONFIG_COUNT',
  'git commit -m "gh api -X PUT is denied"',
  'git log -S GIT_CONFIG_COUNT',
  'git remote -v',
  'git remote get-url --push origin',
  'git config --get remote.origin.pushurl',
  'git config get remote.origin.pushurl',
  'git config remote.origin.pushurl',
  'git config user.name x',
  'env NODE_ENV=test node a.mjs',
  'env -u NO_COLOR node a.mjs',
  '"$NPM" run build',
  '$TOOL api docs',
];

const READS_THE_HOOK_KNOWS = [
  "gh api graphql -f query='query{viewer{login}}'",
  'gh api -X GET search/issues -f q=crash',
  'gh api repos/acme/shop/issues --method GET -F per_page=5',
];

const passing = (list, refused) => list.filter((command) => !refused(command));

for (const kind of [WORKER, ORCHESTRATOR]) {
  test(`a ${kind} writes nothing to GitHub with gh api or a command that is not known`, () => {
    assert.deepEqual(passing([...GH_WRITES, ...ONLY_THE_HOOK_SEES], refusedFor(kind)), []);
  });

  test(`a ${kind} does not read the GitHub token`, () => {
    assert.deepEqual(passing(TOKENS, refusedFor(kind)), []);
  });

  test(`a ${kind} does not change the git settings that stop a push`, () => {
    assert.deepEqual(passing(SETTINGS, refusedFor(kind)), []);
    assert.deepEqual(passing(SETTINGS_IN_POWERSHELL, refusedFor(kind, POWERSHELL)), []);
  });

  test(`the reads and the ticket work of a ${kind} pass`, () => {
    const refused = refusedFor(kind);
    assert.deepEqual(
      [...HONEST, ...READS_THE_HOOK_KNOWS].filter((command) => refused(command)),
      [],
    );
  });
}

test('a swarm agent does not start a program without the git settings', () => {
  assert.deepEqual(passing(CLEAN_START, refusedFor(WORKER)), []);
  assert.match(refusedFor(WORKER)(CLEAN_START[0]), /git settings that stop a push/u);
});

test('an Orchestrator links tickets with gh api, for a gh that has no option for it', () => {
  const links = [
    'gh api --method POST repos/acme/shop/issues/3/sub_issues -F sub_issue_id=99',
    'gh api --method POST repos/{owner}/{repo}/issues/3/dependencies/blocked_by -F issue_id=99',
  ];
  const refused = refusedFor(ORCHESTRATOR);
  assert.deepEqual(
    links.filter((command) => refused(command)),
    [],
  );
  assert.deepEqual(passing(links, refusedFor(WORKER)), []);
  assert.ok(refused('gh api --method PATCH repos/acme/shop/issues/3 -f state=closed'));
  assert.ok(refused('gh api --method POST repos/acme/shop/issues/3/sub_issues/../../../pulls/3/merge'));
});

const denyOf = (args) => JSON.parse(args[args.indexOf('--settings') + 1]).permissions.deny;
const LISTS = {
  worker: () =>
    denyOf(antigravityProvider.prepareRun({ role: 'swarm-coder', model: 'sonnet', prompt: 'go', cfg: {} }).args),
  Orchestrator: () => denyOf(antigravityProvider.orchArgs({ prompt: 'go', model: 'opus', cfg: {} })),
};

for (const [name, listOf] of Object.entries(LISTS)) {
  test(`the deny list of an Antigravity ${name} holds the plain spellings too`, () => {
    const rules = listOf().flatMap((rule) => /^command\(regex:(?<re>[\s\S]*)\)$/u.exec(rule)?.groups.re ?? []);
    const refused = (line) => rules.some((re) => new RegExp(`^(?:${re})$`).test(line));
    const all = [...GH_WRITES, ...TOKENS, ...SETTINGS, ...CLEAN_START, ...SETTINGS_IN_POWERSHELL];
    assert.deepEqual(passing(all, refused), []);
    assert.deepEqual(
      HONEST.filter((line) => refused(line)),
      [],
    );
  });
}
