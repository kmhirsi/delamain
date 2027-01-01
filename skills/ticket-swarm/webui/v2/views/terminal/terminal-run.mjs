import { h, icon } from '../../shell/dom.mjs';
import { runDot } from '../../shell/run-app.mjs';
import { isLive, whyPrompt } from '../../shell/run-app-model.mjs';

export const runTabDot = (run) => runDot(run, run.name);

const worded = (tool, words) => {
  tool.append(words);
  return tool;
};

export function runTools({ run, runs, tool }) {
  if (!run) {
    return [];
  }
  const props = { class: 'ghost tm-tool tm-run-tool' };
  const again = () => runs.again(run.key);
  if (!isLive(run)) {
    return [worded(tool('play', `Start ${run.name} again`, again, props), 'Start again')];
  }
  const off = { ...props, disabled: run.state === 'stopping' };
  return [
    worded(tool('restart', `Restart ${run.name}`, again, off), 'Restart'),
    worded(
      tool('stop', `Stop ${run.name}`, () => runs.stop(run.key), { ...off, 'data-tone': 'red' }),
      'Stop',
    ),
  ];
}

export function runCrash({ run, panes, draft }) {
  if (run?.state !== 'bad') {
    return [];
  }
  const ask = h('button', { type: 'button' }, icon('spark'), 'Ask Delamain why');
  ask.addEventListener('click', () => {
    const bad = panes.find((pane) => pane.brief().ended) ?? panes[0];
    draft(whyPrompt({ run, command: bad.brief().run?.command, output: bad.text() }));
  });
  return [icon('died'), h('span', {}, h('b', {}, run.name), ' stopped by itself.'), ask];
}
