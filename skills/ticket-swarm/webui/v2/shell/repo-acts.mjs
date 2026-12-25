import { h, icon } from './dom.mjs';
import { answerOf, failureOf } from './failure.mjs';

async function ask(path, body = null) {
  try {
    const sent = body
      ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
      : { cache: 'no-store' };
    return await answerOf(await fetch(path, sent));
  } catch (error) {
    return { error: failureOf(error) };
  }
}

export const checkoutBranch = (branch) => ask('/repo/checkout', { branch });

const branchWords = (branch) => (branch ? `on ${branch}` : 'on a detached HEAD');

function committed(done) {
  return [
    h(
      'p',
      { class: 'commit-done', role: 'status' },
      icon('pass'),
      h('span', {}, `Committed: ${done.message} `, h('code', {}, done.sha), ` ${branchWords(done.branch)}`),
    ),
  ];
}

function offered(el, offer, onDone) {
  const field = h('input', {
    type: 'text',
    class: 'mono commit-message',
    maxlength: 200,
    value: offer.message,
    'aria-label': 'Commit message',
  });
  const button = h(
    'button',
    { type: 'button', class: 'primary', 'data-act': 'commit', title: `Commit ${offer.files.join(' and ')} only` },
    'Commit now',
  );
  const failed = h('pre', { class: 'commit-error', role: 'alert', hidden: true });
  const send = async () => {
    if (button.disabled) {
      return;
    }
    button.disabled = true;
    field.disabled = true;
    button.replaceChildren(h('span', { class: 'spinner' }), 'Committing…');
    const done = await ask('/repo/commit', { files: offer.files, message: field.value.trim() || offer.message });
    if (done.error) {
      failed.textContent = done.error;
      failed.hidden = false;
      button.disabled = false;
      field.disabled = false;
      button.replaceChildren('Commit now');
      return;
    }
    el.replaceChildren(...committed(done));
    onDone(done);
  };
  button.addEventListener('click', () => void send());
  field.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      void send();
    }
  });
  return [
    h(
      'div',
      { class: 'commit-row' },
      field,
      button,
      h('span', { class: 'commit-branch' }, icon('branch'), branchWords(offer.branch)),
    ),
    failed,
  ];
}

export function commitOffer(files, { onDone = () => {}, onShown = () => {} } = {}) {
  const el = h('div', { class: 'commit-offer', hidden: true });
  const query = files.map((file) => `file=${encodeURIComponent(file)}`).join('&');
  void ask(`/repo/commit?${query}`).then((offer) => {
    if (!offer.error && offer.files?.length > 0) {
      el.replaceChildren(...offered(el, offer, onDone));
      el.hidden = false;
      onShown(offer);
    }
  });
  return el;
}

export function checkoutOffer(branch, { onDone = () => {}, checkout = checkoutBranch, cls = 'ghost' } = {}) {
  const button = h(
    'button',
    { type: 'button', class: cls, 'data-act': 'checkout', title: `Run git checkout ${branch} in this repo` },
    `Check out ${branch}`,
  );
  const failed = h('pre', { class: 'commit-error', role: 'alert', hidden: true });
  button.addEventListener('click', async () => {
    button.disabled = true;
    button.replaceChildren(h('span', { class: 'spinner' }), 'Checking out…');
    const done = await checkout(branch);
    if (done.error) {
      failed.textContent = `git did not check ${branch} out:\n${done.error}`;
      failed.hidden = false;
      button.disabled = false;
      button.replaceChildren(`Check out ${branch}`);
      return;
    }
    onDone(done);
  });
  return [button, failed];
}
