import { architectureOf, recordArchitecture } from '../../health/architecture-record.mjs';
import { execFile } from '../../health/index.mjs';

export const buildCheckout = (root, checkout) => recordArchitecture({ root, exec: execFile, checkout });

export const buildCommit = (root, sha, texts = {}) => architectureOf(root, { exec: execFile, sha, texts });
