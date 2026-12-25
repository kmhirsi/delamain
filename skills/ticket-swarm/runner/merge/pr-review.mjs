import { codeRepo } from '../../../update-gh-board/board.mjs';
import { demonstratorOn } from '../demo/demo-setting.mjs';
import { acceptedHead, loopsLeft, readState } from '../demo/demo-gaps.mjs';
import { loopWhile } from '../loop/loop-while.mjs';

export const POLL_MS = 30e3;

const DEMO_STARTS = 2;

const short = (sha) => String(sha).slice(0, 8);

export async function waitForChecks(d, cfg, n, { timeoutMs, graceMs, seen }) {
  const start = d.now();
  for await (const _ of loopWhile()) {
    const r = d.gh(['pr', 'checks', String(n), '--repo', codeRepo(cfg), '--json', 'name,state,bucket,link']);
    let checks = [];
    try {
      checks = JSON.parse(r.out || '[]') ?? [];
    } catch {
      checks = [];
    }
    seen(checks.map(({ name, bucket, link }) => ({ name, bucket, ...(link && { link }) })));
    const elapsed = d.now() - start;
    const pending = checks.some((c) => !['pass', 'skipping', 'fail', 'cancel'].includes(c.bucket));
    if (checks.length > 0 && !pending) {
      const failed = checks.filter((c) => c.bucket === 'fail' || c.bucket === 'cancel');
      return failed.length > 0 ? { ci: 'failed', failed } : { ci: 'green' };
    }
    if (checks.length === 0 && elapsed >= graceMs) {
      return { ci: 'missing' };
    }
    if (elapsed >= timeoutMs) {
      return { ci: 'timeout' };
    }
    await d.sleep(POLL_MS);
  }
}

export async function waitForProof(d, { cfg, parent, head, again = false }, { timeoutMs, seen }) {
  const { root } = cfg;
  if (!demonstratorOn(cfg)) {
    return { demo: 'off' };
  }
  if (!again && acceptedHead(readState(root, parent), parent, 'pr') === head) {
    seen({ state: 'done', verdict: 'ACCEPTED' });
    return { demo: 'accepted' };
  }
  const proofOf = () => d.latestProof(root, parent, 'pr', { head });
  const old = again ? (proofOf()?.attempt ?? 0) : 0;
  const start = d.now();
  let starts = 0;
  for await (const _ of loopWhile()) {
    const running = d.demoRuns(cfg, parent);
    const proof = running ? null : proofOf();
    if (proof && proof.attempt > old) {
      seen({ state: 'done', verdict: proof.verdict, attempt: proof.attempt });
      return { demo: proof.verdict, proof };
    }
    if (d.now() - start >= timeoutMs) {
      return { demo: 'timeout' };
    }
    if (running) {
      seen({ state: 'run', attempt: running.attempt ?? null, since: running.startedAt ?? null });
    } else if (starts >= DEMO_STARTS) {
      return { demo: 'missing' };
    } else {
      starts += 1;
      seen({ state: 'run', attempt: null, since: null });
      d.log(`#${parent} automerge: no proof of ${short(head)} yet, a demo starts`);
      if ((await d.startDemo(cfg, parent)) === 'failed') {
        d.log(`#${parent} automerge: the demo of ${short(head)} did not start`);
      }
    }
    await d.sleep(POLL_MS);
  }
}

const CI_WHY = { missing: 'no CI checks', timeout: 'CI did not finish' };

const DEMO_WHY = {
  missing: 'the demo ended twice with no proof',
  timeout: 'the demo did not finish',
};

const names = (list) => list.map((c) => c.name).join(', ');

async function settleChecks(d, { cfg, parent, head, ci }) {
  if (ci.ci === 'green') {
    return {};
  }
  const why = CI_WHY[ci.ci] ?? `CI failed (${names(ci.failed)})`;
  const ticket = ci.ci === 'failed' ? await d.fixCi({ cfg, parent, head, failed: ci.failed }) : null;
  return ticket ? { tickets: [ticket] } : { hold: why };
}

async function settleProof(d, { cfg, head, demo }) {
  if (['off', 'accepted'].includes(demo.demo)) {
    return {};
  }
  if (!demo.proof) {
    return { hold: DEMO_WHY[demo.demo] };
  }
  const { action, children = [] } = await d.onProof(demo.proof, cfg);
  if (children.length > 0) {
    return { tickets: children };
  }
  const reason = `the proof of ${short(head)} reads ${demo.demo}, not PASS`;
  return action === 'done' ? {} : { hold: reason, asked: true };
}

export async function settleReview(d, { cfg, parent, head, ci, demo }) {
  const checks = await settleChecks(d, { cfg, parent, head, ci });
  if (checks.hold) {
    return checks;
  }
  if (!checks.tickets) {
    return settleProof(d, { cfg, head, demo });
  }
  const gaps = demo.demo === 'GAPS' && loopsLeft(readState(cfg.root, parent), demo.proof);
  const more = gaps ? await settleProof(d, { cfg, head, demo }) : {};
  return { tickets: [...checks.tickets, ...(more.tickets ?? [])] };
}
