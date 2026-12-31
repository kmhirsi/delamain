import { h } from '../../shell/dom.mjs';

const SHELLS = {
  powershell: '\uebc7',
  cmd: '\uebc4',
  git: '\ue702',
  bash: '\uebca',
  zsh: '\uea85',
  fish: '\uee41',
  nu: '\uea85',
  ubuntu: '\uf31b',
  debian: '\uf306',
  arch: '\uf303',
  alpine: '\uf300',
  fedora: '\uf30a',
  suse: '\uf314',
  kali: '\uf327',
  linux: '\uf31a',
};
const KINDS = {
  folder: '\uea83',
  file: '\uea7b',
  branch: '\uea68',
  script: '\ueb2c',
  command: '\uea85',
  builtin: '\ueb62',
  git: '\ue702',
  option: '\uea8c',
  variable: '\uea88',
  value: '\ueb5b',
  history: '\uea82',
};
const FILES = {
  js: '\ue74e',
  mjs: '\ue74e',
  cjs: '\ue74e',
  ts: '\ue628',
  tsx: '\ue628',
  json: '\ueb0f',
  jsonl: '\ueb0f',
  md: '\ue73e',
  css: '\ue749',
  html: '\ue736',
  py: '\ue73c',
  rs: '\ue7a8',
  go: '\ue627',
  png: '\uf1c5',
  jpg: '\uf1c5',
  svg: '\uf1c5',
  yml: '\ue615',
  yaml: '\ue615',
  toml: '\ue615',
  sh: '\uebca',
  ps1: '\uebc7',
};

const glyph = (kind, name, text) =>
  h('span', { class: 'tm-glyph', 'data-kind': kind, 'data-name': name, 'aria-hidden': 'true' }, text);

export const shellGlyph = (name) => glyph('shell', name, SHELLS[name] ?? SHELLS.zsh);

export function itemGlyph({ kind, text }) {
  const type = kind === 'file' ? /\.(?<type>\w+)"?$/u.exec(text)?.groups.type.toLowerCase() : null;
  return glyph('item', kind, (type && FILES[type]) ?? KINDS[kind] ?? KINDS.value);
}
