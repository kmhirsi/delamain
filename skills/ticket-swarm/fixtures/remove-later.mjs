import { rm } from 'node:fs/promises';

/**
 * Remove the temp folder `dir` of a test without waiting, so the later after hooks of the test, such as the close of a
 * server that watches it, run first; it tries again for up to 10 s while Windows still holds the folder, and never
 * throws.
 */
export function removeLater(dir) {
  rm(dir, { recursive: true, force: true, maxRetries: 40, retryDelay: 250 }).catch(() => null);
}
