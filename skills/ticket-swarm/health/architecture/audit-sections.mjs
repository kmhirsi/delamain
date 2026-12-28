const WEB = ['V1.2', 'V2.2', 'V3.4', 'V3.5', 'V4.1', 'V4.2', 'V4.4'];
const ACCESS = ['V6.3', 'V8.2', 'V8.3', 'V8.4'];
const COMMAND = ['V1.2', 'V1.3'];
const FILES = ['V5.2', 'V5.3', 'V5.4'];

export const OTHER_WAY = 'other';

export const SECTIONS = {
  port: WEB,
  route: [...WEB, ...ACCESS],
  message: ['V2.2', 'V4.4', ...ACCESS],
  call: ['V2.2', 'V4.1', ...ACCESS],
  args: ['V2.2'],
  file: FILES,
  env: ['V13.3'],
  out: ['V1.3', 'V12.3', 'V13.2'],
  login: ['V12.3', 'V13.2', 'V13.3'],
  shell: COMMAND,
  command: COMMAND,
  eval: COMMAND,
  load: ['V1.5'],
  sql: ['V1.2'],
  html: ['V1.2', 'V1.3', 'V3.2'],
  path: FILES,
  unpack: FILES,
  tls: ['V12.1', 'V12.3'],
  memory: ['V1.4'],
  format: ['V1.4'],
  [OTHER_WAY]: ['V2.2', 'V13.2', 'V15.2'],
};

export const sectionsFor = (ways) => [
  ...new Set(ways.flatMap((way) => (Object.hasOwn(SECTIONS, way) ? SECTIONS[way] : []))),
];
