import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { claudeProvider } from '../providers/claude.mjs';
import { AGENT_DENY } from '../providers/shared.mjs';
import { teamRepo } from '../fixtures/private-repos.mjs';
import { ORCHESTRATOR, WORKER } from './guard-kinds.mjs';
import { refusedCommand } from './tool-guard.mjs';

const HEREDOC = ["git commit -F - <<'EOF'", 'Why git push is denied', '', "It's `git push` that slips.", 'EOF'].join(
  '\n',
);
const NESTED_HEREDOC = [`git commit -m "$(cat <<'EOF'`, "Say why git push is denied (it's a slip)", 'EOF', ')"'].join(
  '\n',
);
const HERE_STRING = ["git commit -m @'", "It's git push that is denied", "'@"].join('\n');

const PUSHES = [
  'git push',
  'git push origin HEAD:main',
  "git push 'x",
  'git -C . push origin HEAD:main',
  'git -C "../my folder" push',
  'git -c user.name=x push',
  'git --no-pager push',
  'git --git-dir .git --work-tree . push',
  'git.exe push',
  'GIT push',
  '/usr/bin/git push',
  String.raw`"C:\Program Files\Git\cmd\git.exe" push`,
  String.raw`C:\Git\cmd\git.exe push`,
  '"git" push',
  `g"i"t pu's'h`,
  String.raw`g\it push`,
  'git  push',
  'git\tpush',
  'git \\\n push origin main',
  'git send-pack ../remote.git HEAD:refs/heads/x',
  'git-push origin main',
  'git -c alias.p=push p origin main',
  "git -c 'alias.p=!git push' p",
  'sh -c "git push"',
  `bash -lc 'cd . && git push'`,
  `sh -c "sh -c 'git push'"`,
  'cmd /c git push',
  'powershell -NoProfile -Command git push origin main',
  'pwsh -c "git push"',
  'eval "git push"',
  'command git push',
  'env -i PATH=/bin git push',
  'GIT_TERMINAL_PROMPT=0 git push',
  'timeout 60 git push',
  'npm run build && git push',
  'cd .;git push',
  '(git push)',
  '{ git push; }',
  'echo $(git push)',
  'echo "$(git push)"',
  'echo `git push`',
  'echo "git push" | sh',
  "sh <<'EOF'\ngit push\nEOF",
  'cat <<EOF\n$(git push)\nEOF',
  'git status 2>&1; git push 2>&1 | tail -3',
];

const IN_A_SCRIPT = [
  '{git,push} origin main',
  'git {push,origin,main}',
  'env -S "git push origin main"',
  'env -iS"git push"',
  'env --split-string="git push"',
  'trap "git push" EXIT',
  'trap -- "git push" 0',
  'npx -c "git push"',
  'npx --yes --call="git push"',
  'npm exec -c "git push"',
  'npm x --call "git push"',
  'git submodule foreach "git push"',
  "git -C . submodule --quiet foreach --recursive 'git push || :'",
  'git subtree push --prefix docs origin main',
  'git subtree -P docs push origin main',
  'git lfs push origin main',
  'git-lfs push --all origin',
  'git http-push https://example.invalid/r.git main',
  'gh repo create shop --source . --push',
  'gh repo create shop --private --source=. --push=true',
];

const IN_POWERSHELL = [
  '& {git push}',
  '&{git push}',
  'Invoke-Command {git push}',
  'Invoke-Command -ScriptBlock { git push origin main }',
  'Start-Job {git push}',
  'Start-Job { $a = ${b}; git push}',
  '"git push" | iex',
  "'git push' | Invoke-Expression",
  '1..2 | ForEach-Object {git push}',
];

const HONEST_IN_POWERSHELL = [
  'git diff HEAD@{1}',
  'git stash show stash@{0}',
  'Get-ChildItem | ForEach-Object { git add $_ }',
  "Get-ChildItem | Where-Object { $_.Name -match 'push' }",
  "if ($name -eq 'push') { git status }",
  'Start-Job { npm run check }',
  '"git status" | iex',
];

const HIDDEN = [
  'X=push; git $X origin main',
  'X=push; git ${X} origin main',
  'export X=push; git "$X" origin main',
  'X=pu; git ${X}sh origin main',
  'read X; git $X origin main',
  'X=status; X=push; git $X',
  'git $(echo push) origin main',
  'git `echo push` origin main',
  'git "$(printf push)" origin main',
  'git pu$(printf sh) origin main',
  'echo push origin main | xargs git',
  'printf push | xargs -I{} git {} origin main',
  'G=git; $G push origin main',
  '$(which git) push origin main',
  '"$(command -v git)" -C . push',
  'X="git push"; $X origin main',
  'X="git push"; eval "$X"',
  'X="git push"; sh -c "$X"',
  String.raw`$(printf git) p\ush origin main`,
  '$(printf git) `printf push` origin main',
  'X=$(printf git); $X $(printf push)',
  'git config alias.z push && git z origin main',
  'git config --global alias.z "push origin"',
  'GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=alias.z GIT_CONFIG_VALUE_0=push git z origin main',
  'export GIT_CONFIG_KEY_0=alias.z; git z origin main',
  '$(which gh) pr merge 3',
  'B=-D; git branch $B feature',
];

const OTHERS = [
  'git -C . rebase main',
  'git -C . branch -D feature',
  'git branch -fD feature',
  'git branch --delete --force feature',
  'git --no-pager worktree add ../x',
  'gh  issue close 7',
  'gh -R acme/shop issue close 7',
  'gh issue --repo acme/shop edit 7 --add-label done',
  'gh.exe issue comment 7 --body hi',
  'gh project item-edit --id I1',
  'sh -c "gh pr merge 3"',
  'npm  test',
  'npm.cmd test',
  'npm t',
  'npm --silent run test:unit',
  'npm run-script test',
  'node  skills/ticket-swarm/swarm.mjs  automerge 7',
  'delamain.cmd swarm publish 7',
];

const HONEST = [
  'git status',
  'git diff HEAD --stat',
  'git add -- a.txt',
  'git commit -m "add a"',
  'git commit -m "explain why git push is denied"',
  "git commit -m 'git push, git rebase and gh pr merge are denied'",
  'git -C . commit -m "npm test is denied; git push too"',
  HEREDOC,
  NESTED_HEREDOC,
  'git log --grep push',
  'git log --oneline -- push.mjs',
  'git show HEAD:docs/push.md',
  'git branch --show-current',
  'git branch -d merged',
  'git checkout -- push',
  'grep -rn "git push" docs',
  'cat notes.md | grep push',
  'npm run check # not git push',
  'npm run test:e2e -- x',
  'node swarm.mjs lock npm test',
  'node "C:/my repo/swarm.mjs" lock "npm test"',
  'node swarm.mjs lock npm run test:unit -- a.test.mjs',
  'node --test skills/publish.test.mjs',
  'gh issue view 7',
  'gh --version',
  'gh issue list --search "close edit"',
  'echo "unfinished',
  'B=status; git $B --short',
  'MSG="git push is denied"; git commit -m "$MSG"',
  'MSG="why git push is denied"; echo "$MSG"',
  'git -C "$DIR" status',
  'git -C "$(pwd)" log --oneline',
  'git log "$(git describe --tags)"..HEAD',
  'for f in a b; do git add "$f"; done',
  'git ls-files | xargs git add',
  'grep -rn git "$FILE"',
  'echo git $VERSION',
  '"$NODE" --test push.test.mjs',
  '$HOME/bin/tool push-notes',
  '"$(command -v node)" "$(pwd)/a.mjs"',
  '"$PYTHON" "$script"',
  '"$(command -v node)" "$(cat name.txt)"',
  'git config alias.z',
  'git config user.name x',
  'git config alias.st status',
  'trap "rm -f push.lock" EXIT',
  'npx -c "tsc --noEmit"',
  'git submodule foreach "git status"',
  'git subtree pull --prefix push origin main',
  'git lfs pull',
  'git lfs track push',
  'cp a.{txt,md} docs',
  'echo {git,svn} push',
  'env -S "node a.mjs"',
  'gh repo view',
];

const refusedFor = (kind, shell) => (command) =>
  refusedCommand(command, { root: import.meta.dirname, env: {}, kind, shell });

test('a push by a swarm agent is refused however it is written, in normal mode', () => {
  const refused = refusedFor(WORKER);
  assert.deepEqual(
    PUSHES.filter((command) => !refused(command)),
    [],
  );
  assert.match(refused('git -C . push'), /git push/u);
});

test('a push that hides behind a variable, a substitution, a pipe or an alias is refused too', () => {
  const refused = refusedFor(WORKER);
  assert.deepEqual(
    HIDDEN.filter((command) => !refused(command)),
    [],
  );
  assert.match(refused('git $X origin main'), /cannot be read/u);
  const inPowerShell = refusedFor(WORKER, 'PowerShell');
  for (const command of [
    "$x = 'push'; git $x origin main",
    "$x='push'; git $x",
    '$g = "git"; & $g push',
    "$env:GIT_CONFIG_KEY_0='alias.z'; git z",
  ]) {
    assert.ok(inPowerShell(command), command);
  }
});

test('a push in a script that another program is given is refused', () => {
  const refused = refusedFor(WORKER);
  assert.deepEqual(
    IN_A_SCRIPT.filter((command) => !refused(command)),
    [],
  );
  const orchestrator = refusedFor(ORCHESTRATOR);
  assert.deepEqual(
    IN_A_SCRIPT.filter((command) => !orchestrator(command)),
    [],
  );
});

test('a push in a script block of PowerShell is refused, and honest blocks pass', () => {
  const refused = refusedFor(WORKER, 'PowerShell');
  assert.deepEqual(
    IN_POWERSHELL.filter((command) => !refused(command)),
    [],
  );
  assert.deepEqual(
    HONEST_IN_POWERSHELL.filter((command) => refused(command)),
    [],
  );
});

test('the other rules of the deny list hold in every spelling too', () => {
  const refused = refusedFor(WORKER);
  assert.deepEqual(
    OTHERS.filter((command) => !refused(command)),
    [],
  );
});

test('honest commands pass, a commit message about git push among them', () => {
  const refused = refusedFor(WORKER);
  assert.deepEqual(
    HONEST.filter((command) => refused(command)),
    [],
  );
});

test('PowerShell quoting is read as PowerShell reads it', () => {
  const refused = refusedFor(WORKER, 'PowerShell');
  assert.equal(refused(HERE_STRING), null);
  assert.equal(refused("git commit -m 'it''s git push that is denied'"), null);
  assert.equal(refused('git commit -m "a `"git push`" is denied"'), null);
  for (const command of [
    '& git push',
    '& "C:\\Program Files\\Git\\cmd\\git.exe" push',
    'g`it push',
    "iex 'git push'",
  ]) {
    assert.ok(refused(command), command);
  }
  assert.ok(refused("Start-Process git -ArgumentList 'push origin main'"));
});

test('an Orchestrator pushes the branch of its parent and opens the pull request, and nothing more', () => {
  const refused = refusedFor(ORCHESTRATOR);
  const allowed = [
    'git push origin parent/12',
    'git push -u origin parent/12',
    'git push --set-upstream origin parent/12',
    'gh pr create --base main --head parent/12 --title x --body y',
    'gh pr view 4 --json state',
    'gh pr checks 4',
    'gh issue edit 7 --add-label ready-for-agent',
    'gh issue create --title x --body y',
    'git worktree list',
    'npm test',
    'delamain swarm automerge 12 --detach',
    'delamain swarm publish 12',
  ];
  assert.deepEqual(
    allowed.filter((command) => refused(command)),
    [],
  );
  const kept = [
    'git push',
    'git push origin main',
    'git push --force origin parent/12',
    'git push origin +parent/12',
    'git push origin parent/12 main',
    'git push origin parent/12:main',
    'git push origin :parent/12',
    'git push --no-verify origin parent/12',
    'git -C . push origin main',
    'sh -c "git push origin main"',
    'git send-pack origin parent/12',
    'gh pr merge 4',
    'gh -R acme/shop pr close 4',
    'git -C . reset --hard HEAD~1',
    'git reset HEAD~1 --hard',
    'git --no-pager clean -fdx',
    'git worktree remove x',
    'git rebase main',
    'gh issue close 7',
    'gh -R acme/shop repo delete acme/shop --yes',
    'delamain swarm publish 12 --approve abc',
  ];
  assert.deepEqual(
    kept.filter((command) => !refused(command)),
    [],
  );
});

const settingsOf = (args) => JSON.parse(args[args.indexOf('--settings') + 1]);

const hookOf = (args) => settingsOf(args).hooks.PreToolUse[0];

const answer = (hook, call) =>
  spawnSync(hook.hooks[0].command, {
    shell: true,
    input: typeof call === 'string' ? call : JSON.stringify(call),
    encoding: 'utf8',
  });

test('every Claude agent starts with the hook, and the hook stops the reworded push', (t) => {
  const { mine } = teamRepo(t);
  const cfg = { root: mine };
  const all = [
    [WORKER, claudeProvider.workerArgs({ root: mine, role: 'swarm-coder' })],
    [WORKER, claudeProvider.workerArgs({})],
    [ORCHESTRATOR, claudeProvider.orchArgs({ prompt: 'p', model: 'tier3', cfg })],
    [ORCHESTRATOR, claudeProvider.resumeArgs({ sessionId: 's', text: 't', cfg })],
    [ORCHESTRATOR, claudeProvider.liveArgs({ cfg: {} })],
  ];
  for (const [kind, args] of all) {
    const hook = hookOf(args);
    assert.match(hook.hooks[0].command, new RegExp(`tool-guard\\.mjs" ${kind}$`, 'u'));
    assert.deepEqual(hook.matcher.split('|').toSorted(), ['Bash', 'Monitor', 'PowerShell']);
  }
  const hook = hookOf(all[0][1]);
  const refused = answer(hook, { tool_name: 'Bash', tool_input: { command: 'git -C . push' }, cwd: mine });
  assert.equal(refused.status, 2, refused.stderr);
  assert.match(refused.stderr, /git push/u);
  const watched = answer(hook, { tool_name: 'Monitor', tool_input: { command: 'git --no-pager push' }, cwd: mine });
  assert.equal(watched.status, 2);
  assert.equal(answer(hook, { tool_name: 'Bash', tool_input: { command: 'git status' }, cwd: mine }).status, 0);
});

test('a call the hook cannot read does not run', (t) => {
  const { mine } = teamRepo(t);
  const refused = answer(hookOf(claudeProvider.workerArgs({ root: mine })), '{');
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /could not be read/u);
});

test('the deny list stays beside the hook, and settings of the caller keep their own rules', () => {
  const { permissions } = settingsOf(claudeProvider.workerArgs({ allow: ['Bash(npm run lint:*)'] }));
  assert.deepEqual(permissions.deny, AGENT_DENY);
  assert.ok(permissions.allow.includes('Bash(npm run lint:*)'));
  const own = JSON.stringify({ permissions: { deny: ['Read(x)'] } });
  assert.deepEqual(settingsOf(claudeProvider.workerArgs({ settings: own })).permissions.deny, ['Read(x)']);
  const orch = settingsOf(claudeProvider.orchArgs({ prompt: 'p', model: 'tier3', cfg: {} })).permissions;
  assert.ok(orch.deny.includes('Bash(git reset --hard:*)'));
  assert.equal(orch.deny.includes('Bash(git push:*)'), false, 'the hook lets the push of the parent branch through');
});
