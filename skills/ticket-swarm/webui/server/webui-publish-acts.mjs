import { loadConfig } from '../../../update-gh-board/board.mjs';
import { approvePublish, publishStatus } from '../../private/publish.mjs';

export const approveAt = async (root, parent, code) => approvePublish(loadConfig(root), parent, { code });

export const statusAt = async (root, parent) => publishStatus(loadConfig(root), parent);
