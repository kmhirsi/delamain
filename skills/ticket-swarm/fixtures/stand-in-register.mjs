// Preloaded with `--import`, so that a child process of a test knows the stand-in too.
import { registerStandInProvider } from './stand-in-provider.mjs';

registerStandInProvider();
