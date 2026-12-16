import { loadConfig, repoRoot } from '../../../update-gh-board/board.mjs';
import { staleList } from '../../runner/interface-files.mjs';

const cfg = loadConfig(repoRoot());
const items = staleList(cfg);
process.stdout.write(JSON.stringify(items));
