const KEY = 'webui.editor.settings';

export const SWITCHES = [
  ['formatOnSave', 'Format on save'],
  ['fixOnSave', 'Fix lint on save'],
  ['wrap', 'Wrap long lines'],
  ['minimap', 'Minimap'],
  ['blame', 'Who wrote this line'],
];
const FIRST = { formatOnSave: true, fixOnSave: false, wrap: false, minimap: false, blame: false };
const heard = new Set();

const read = () => {
  try {
    return { ...FIRST, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
  } catch {
    return FIRST;
  }
};
let now = read();

export const settings = () => now;

export function setSetting(name, on) {
  now = { ...now, [name]: on };
  localStorage.setItem(KEY, JSON.stringify(now));
  for (const listener of heard) {
    listener(now);
  }
}

export const onSettings = (listener) => heard.add(listener);
