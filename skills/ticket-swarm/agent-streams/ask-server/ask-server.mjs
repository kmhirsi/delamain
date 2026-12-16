import path from 'node:path';

export const ASK_SERVER = 'swarm-ask';
export const ASK_SERVER_LAUNCH = {
  command: process.execPath,
  args: [path.join(import.meta.dirname, '..', '..', 'mcp', 'ask-mcp.mjs')],
};
export const APPROVE_TOOL = 'approve';
export const ASK_TOOL = 'ask';
export const PROMPT_TOOL = `mcp__${ASK_SERVER}__${APPROVE_TOOL}`;
export const QUESTION_TOOL = `mcp__${ASK_SERVER}__${ASK_TOOL}`;
