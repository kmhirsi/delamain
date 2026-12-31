import path from 'node:path';
import { pathToFileURL } from 'node:url';

const loaded = new Map();

const load = (entry) => {
  if (!loaded.has(entry)) {
    loaded.set(entry, import(pathToFileURL(entry).href));
  }
  return loaded.get(entry);
};

async function prettier({ entry, full, text }) {
  const found = await load(entry);
  const tool = found.default ?? found;
  await tool.clearConfigCache?.();
  const root = process.cwd();
  const info = await tool.getFileInfo(full, {
    ignorePath: [path.join(root, '.gitignore'), path.join(root, '.prettierignore')],
    resolveConfig: true,
  });
  if (info.ignored || !info.inferredParser) {
    return { skipped: info.ignored ? 'ignored' : 'unknown' };
  }
  const options = await tool.resolveConfig(full, { editorconfig: true });
  return { text: await tool.format(text, { ...options, endOfLine: 'lf', filepath: full }) };
}

const engines = new Map();

async function engineOf(entry, fix) {
  const key = `${entry}\n${fix}`;
  if (!engines.has(key)) {
    const found = await load(entry);
    const Engine = found.ESLint ?? found.default.ESLint;
    engines.set(key, new Engine({ cwd: process.cwd(), fix }));
  }
  return engines.get(key);
}

async function eslint({ entry, full, text, fix }) {
  const engine = await engineOf(entry, fix === true);
  if (await engine.isPathIgnored(full)) {
    return { skipped: 'ignored' };
  }
  const [result] = await engine.lintText(text, { filePath: full });
  return { messages: result?.messages ?? [], text: result?.output ?? null };
}

const ACTS = { prettier, eslint };

process.on('message', async ({ id, act, ...given }) => {
  try {
    process.send({ id, value: await ACTS[act](given) });
  } catch (error) {
    process.send({ id, error: String(error?.message ?? error).slice(0, 2000) });
  }
});

process.on('disconnect', () => process.exit(0));
