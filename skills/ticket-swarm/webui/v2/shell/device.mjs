const AT_THE_PC = new Set(['', 'localhost', '127.0.0.1', '::1', '[::1]']);

export function isRemotePage(location, model) {
  const state = model?.webui?.remote ?? model;
  return state?.here === true || !AT_THE_PC.has(location?.hostname ?? '');
}

export const terminalWords = () =>
  isRemotePage(globalThis.location) ? 'Open in terminal on your PC' : 'Open in terminal';
