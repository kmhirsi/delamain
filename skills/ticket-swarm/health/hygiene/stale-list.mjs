// Print the stale and kept items of the repo in the working folder as JSON. It only reads, so a health check
// can run it without a call of the `gc` command.
import { loadConfig, repoRoot } from '../../../update-gh-board/board.mjs';
import { staleList } from '../../runner/interface-files.mjs';

const cfg = loadConfig(repoRoot());
const items = staleList(cfg);
process.stdout.write(JSON.stringify(items));
