const GH = String.raw`(?:^|[\s;&|("'\x60/\\])[Gg][Hh](?:\.[Ee][Xx][Ee])?["']?(?:\s+(?:-R|--repo|--hostname)\s+\S+)*\s+`;
const GIT = String.raw`(?:^|[\s;&|("'\x60/\\])[Gg][Ii][Tt](?:\.[Ee][Xx][Ee])?["']?\s[^;&|]*`;
const SAME = String.raw`[^;&|]*\s["']?`;
const SETTING = String.raw`GIT_(?:CONFIG_)?(?:COUNT|PARAMETERS|KEY_|VALUE_|\*)`;
const NO_CASE = (text) => text.replaceAll(/[a-z]/gu, (letter) => `[${letter.toUpperCase()}${letter}]`);
const PUSH_KEY = String.raw`(?:remote|url)\.[^\s=]+\.(?:${NO_CASE('pushurl')}|${NO_CASE('pushinsteadof')}|${NO_CASE('insteadof')})`;
const CHANGES = 'set|import|install|edit|delete|remove|rename|archive|unarchive|sync|upload|enable|disable|run|rerun';
const CLEARS = `unset|export|${NO_CASE('setenvironmentvariable')}|${NO_CASE('remove-item')}|${NO_CASE('clear-item')}|ri`;

const BODIES = [
  String.raw`${GH}api${SAME}(?:-[XfF]|--method|--field|--raw-field|--input)`,
  String.raw`${GH}(?:repo|release|workflow|secret|variable|run|alias|extension)\s+(?:${CHANGES}|create|fork)\b`,
  String.raw`${GH}issue\s+(?:delete|transfer|lock|unlock|develop)\b`,
  String.raw`${GH}auth\s+(?:token|login|logout|refresh|setup-git|switch)\b`,
  String.raw`${GH}auth\s+status${SAME}(?:-a?t|--show-token)`,
  String.raw`\b(?:${CLEARS})\b[^;&|]*${SETTING}`,
  String.raw`\benv\s[^;&|]*-u\s*${SETTING}`,
  String.raw`(?:^|[\s;&|(])(?:\$env:)?GIT_CONFIG_\w+\s*=`,
  String.raw`(?:^|[\s;&|(])env\s+(?:-\s|-[0v]*i|--ignore-environment)`,
  String.raw`${GIT}remote\s+set-url\s(?:[^;&|]*\s)?--push\b`,
  String.raw`${GIT}config\s(?:[^;&|]*\s)?["']?${PUSH_KEY}["']?\s+[^\s;&|]`,
  String.raw`${GIT}-c\s+["']?${PUSH_KEY}=`,
];

export const remoteRules = (start) => BODIES.map((body) => String.raw`command(regex:${start}[\s\S]*${body}[\s\S]*)`);
