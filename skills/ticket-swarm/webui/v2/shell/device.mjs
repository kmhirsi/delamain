const TOUCH_PHONE = [
  '(pointer: coarse) and (max-device-width: 599px)',
  '(pointer: coarse) and (max-device-height: 599px)',
];
export const PHONE = ['(width < 600px)', '(width < 900px) and (not (pointer: coarse))', ...TOUCH_PHONE].join(', ');
const AT_THE_PC = new Set(['', 'localhost', '127.0.0.1', '::1', '[::1]']);
const COVERED_PX = 120;
const FIELD = 'input, textarea, select, [contenteditable]';
const COMPOSER = '.ck-box, .talk-compose-box, .answer-box';
const ON_IPHONE = 'On an iPhone: in Safari, tap Share, then Add to Home Screen. It then opens like an app.';
const ON_ANDROID = 'On Android: in Chrome, open the ⋮ menu, then tap Add to Home screen. It then opens like an app.';

export function isRemotePage(location, model) {
  const state = model?.webui?.remote ?? model;
  return state?.here === true || !AT_THE_PC.has(location?.hostname ?? '');
}

export const terminalWords = () =>
  isRemotePage(globalThis.location) ? 'Open in terminal on your PC' : 'Open in terminal';

export const isStandalone = (page = globalThis) =>
  page.navigator?.standalone === true || page.matchMedia?.('(display-mode: standalone)').matches === true;

export function addWords({ userAgent, standalone, remote }) {
  if (standalone) {
    return [];
  }
  if (remote && /iPhone|iPad|iPod/u.test(userAgent)) {
    return [ON_IPHONE];
  }
  if (remote && /Android/u.test(userAgent)) {
    return [ON_ANDROID];
  }
  return [ON_IPHONE, ON_ANDROID];
}

export function keepAboveKeyboard(root, viewport) {
  const fit = () => {
    const covered = root.clientHeight - viewport.height;
    const up = covered > COVERED_PX && (viewport.scale ?? 1) <= 1;
    root.toggleAttribute('data-keyboard', up);
    const sizes = {
      '--seen': viewport.height,
      '--seen-top': viewport.offsetTop,
      '--under': covered - viewport.offsetTop,
    };
    for (const [name, px] of Object.entries(sizes)) {
      if (up) {
        root.style.setProperty(name, `${Math.max(0, Math.round(px))}px`);
      } else {
        root.style.removeProperty(name);
      }
    }
    if (up) {
      const field = root.ownerDocument.activeElement;
      if (field?.matches?.(FIELD)) {
        (field.closest(COMPOSER) ?? field).scrollIntoView({ block: 'nearest' });
      }
    }
  };
  viewport.addEventListener('resize', fit);
  viewport.addEventListener('scroll', fit);
  fit();
  return () => {
    viewport.removeEventListener('resize', fit);
    viewport.removeEventListener('scroll', fit);
  };
}
