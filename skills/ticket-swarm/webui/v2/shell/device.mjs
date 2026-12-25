const AT_THE_PC = new Set(['', 'localhost', '127.0.0.1', '::1', '[::1]']);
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
