import { languageBy, languageOf, logoOf } from '../codebase/codebase-language.mjs';

export function logoIn(path) {
  const id = languageOf(path);
  return id ? { src: logoOf(id), name: languageBy(id).name } : null;
}
