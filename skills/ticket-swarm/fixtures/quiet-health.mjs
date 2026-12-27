import { ASK_SERVER, serveChecks } from '../health/coverage-record.mjs';
import { execFile } from '../health/index.mjs';

const [, , root, ...flags] = process.argv;

const exec = (command, args, options) => (command === 'git' ? execFile(command, args, options) : '');

serveChecks({ root, exec, asks: flags.includes(ASK_SERVER) });
