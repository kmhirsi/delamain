// The names of the owner's ask server, which a Provider gives its agent CLI and the Runner listens on.
import path from 'node:path';

/** The MCP server of the owner's decisions (`mcp/ask-mcp.mjs`): its name, and how a Provider starts it. */
export const ASK_SERVER = 'swarm-ask';
export const ASK_SERVER_LAUNCH = {
  command: process.execPath,
  args: [path.join(import.meta.dirname, '..', '..', 'mcp', 'ask-mcp.mjs')],
};
/** Its permission prompt tool, and its question tool: the Orchestrator and the chats ask the owner through it. */
export const APPROVE_TOOL = 'approve';
export const ASK_TOOL = 'ask';
export const PROMPT_TOOL = `mcp__${ASK_SERVER}__${APPROVE_TOOL}`;
export const QUESTION_TOOL = `mcp__${ASK_SERVER}__${ASK_TOOL}`;
