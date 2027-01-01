import { existsSync } from 'node:fs';
import path from 'node:path';

const RULES = { claude: 'CLAUDE.md', antigravity: 'AGENTS.md' };

export const PLAIN = { args: null, tools: [], deny: [], dirs: [], system: null };

export const rulesOf = (root, provider) => (existsSync(path.join(root, RULES[provider])) ? RULES[provider] : null);

export const plainParts = ({ text, before = '', extra = [] }) => [
  { label: 'The chat before', lines: before ? [before] : [] },
  ...extra,
  { label: 'Your message', lines: [text], own: true },
];
