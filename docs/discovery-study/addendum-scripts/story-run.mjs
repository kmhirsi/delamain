import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { heldRepos, S, spent } from './heldset.mjs';

const CAP = Number(process.env.STORY_CAP ?? 5);
const N = Number(process.env.STORY_N ?? 4);
const REPS = [1, 2, 3];
const isStory = (f) => f.includes('story@') || f.includes('tier1@low');
const cost = () => spent(['ux'], (f) => f.includes('tier1@low')) + spent(['passport', 'ui', 'ux'], (f) => f.includes('story@'));
const mapReady = (r, rep) => existsSync(path.join(r.data, 'runs', 'arch', `${r.repo}--tier1@high+compact--${((rep - 1) % 2) + 1}.json`));
const archDone = () => existsSync(`${S}/arch-run.log`) && /arch done|cut at job/u.test(readFileSync(`${S}/arch-run.log`, 'utf8'));

const run = (r, args, file) =>
  new Promise((resolve) => {
    if (existsSync(file)) return resolve(false);
    execFile(process.execPath, args, { env: { ...process.env, DISCOVERY_DATA: r.data }, maxBuffer: 1 << 26, timeout: 20 * 60 * 1000 }, (err, stdout) => {
      const last = String(stdout).trim().split('\n').pop() ?? '';
      console.log(`${r.set} ${r.repo} ${args.slice(2).join(' ')}: ${err ? `error ${String(err.message).slice(0, 160)}` : last} (story $${cost().toFixed(2)})`);
      resolve(true);
    });
  });
const storyFile = (r, axis, rep) => path.join(r.data, 'runs', axis, `${r.repo}--story@low--${rep}.json`);
const job = async (r, rep) => {
  await run(r, [`${S}/effort-arm.mjs`, 'ux', 'tier1', 'low', r.repo, String(rep)], path.join(r.data, 'runs', 'ux', `${r.repo}--tier1@low--${rep}.json`));
  if (!mapReady(r, rep)) return;
  await run(r, [`${S}/story-arm.mjs`, 'passport', r.repo, String(rep)], storyFile(r, 'passport', rep));
  if (!existsSync(storyFile(r, 'passport', rep))) return;
  await Promise.all(['ui', 'ux'].map((axis) => run(r, [`${S}/story-arm.mjs`, axis, r.repo, String(rep)], storyFile(r, axis, rep))));
};
const complete = (r, rep) => ['passport', 'ui', 'ux'].every((axis) => existsSync(storyFile(r, axis, rep)));

const repos = heldRepos();
console.log(`start story $${cost().toFixed(2)}, ${repos.length} repos x ${REPS.length} reps`);
for (;;) {
  const finalPass = archDone();
  const todo = repos.flatMap((r) => REPS.filter((rep) => !complete(r, rep) && (mapReady(r, rep) || finalPass)).map((rep) => [r, rep]));
  let next = 0;
  await Promise.all(
    Array.from({ length: N }, async () => {
      while (next < todo.length) {
        if (cost() > CAP) {
          console.log(`cut, story $${cost().toFixed(2)}`);
          next = todo.length;
          return;
        }
        const [r, rep] = todo[next++];
        await job(r, rep);
      }
    }),
  );
  if (finalPass || cost() > CAP) break;
  await new Promise((resolve) => setTimeout(resolve, 120000));
}
console.log(`story done, story $${cost().toFixed(2)}`);
