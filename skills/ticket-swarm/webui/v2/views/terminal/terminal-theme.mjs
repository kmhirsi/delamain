const NAMES = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white'];
const BRIGHT = NAMES.map((name) => `bright${name[0].toUpperCase()}${name.slice(1)}`);

function reader(host) {
  const probe = document.createElement('span');
  probe.hidden = true;
  host.append(probe);
  const read = (name) => {
    probe.style.color = `var(${name})`;
    return getComputedStyle(probe).color;
  };
  return { read, done: () => probe.remove() };
}

const faded = (colour, share) => colour.replace(/^rgb\((?<parts>[^)]+)\)$/u, `rgba($<parts>, ${share})`);

export function themeOf(host) {
  const { read, done } = reader(host);
  const theme = {
    background: read('--tm-back'),
    foreground: read('--text'),
    cursor: read('--tm-cursor'),
    cursorAccent: read('--tm-back'),
    selectionBackground: faded(read('--blue'), 0.35),
    selectionInactiveBackground: faded(read('--grey'), 0.3),
    scrollbarSliderBackground: faded(read('--grey'), 0.25),
    scrollbarSliderHoverBackground: faded(read('--grey'), 0.45),
    scrollbarSliderActiveBackground: faded(read('--grey'), 0.6),
    overviewRulerBorder: 'rgba(0, 0, 0, 0)',
    ...Object.fromEntries(NAMES.map((name) => [name, read(`--ansi-${name}`)])),
    ...Object.fromEntries(NAMES.map((name, at) => [BRIGHT[at], read(`--ansi-bright-${name}`)])),
  };
  const marks = { good: read('--green'), bad: read('--red'), found: read('--amber'), at: read('--blue') };
  done();
  return { theme, marks };
}

export function onThemeChange(changed) {
  const watcher = new MutationObserver(changed);
  watcher.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', changed);
}
