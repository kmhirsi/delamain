import '../../../update-gh-board/path-only.mjs';
import { homedir } from 'node:os';
import { runRetro } from './webui-retro.mjs';

export function retroReport(retro) {
  const fresh = retro.lessons.filter((lesson) => lesson.status === 'new');
  const { rounds, findings } = retro.read;
  return [
    `Retro of ${retro.range}: read ${rounds} rounds and ${findings} findings, for $${retro.costUsd.toFixed(2)}.`,
    fresh.length > 0 ? `New lessons: ${fresh.length}.` : 'No new lesson.',
    ...fresh.map((lesson) => `- ${lesson.title}: ${lesson.evidence}`),
  ].join('\n');
}

if (import.meta.main) {
  const [range = '30d'] = process.argv.slice(2);
  try {
    console.log(retroReport(await runRetro({ root: process.cwd(), home: homedir(), range })));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
