import { draftOf } from '../codebase/webui-codebase-draft.mjs';
import { mapDraft } from '../codebase/webui-codebase-map.mjs';
import { codebaseOf } from '../codebase/webui-codebase.mjs';
import { MAP_DOC } from '../../health/architecture-record.mjs';

const drawn = new Map();

export function keepPicture(root, after, picture) {
  drawn.set(root, { after, picture });
}

export async function pictureOf(root, { mode = 'first', draw = draftOf, today = codebaseOf } = {}) {
  const draft = mapDraft(root, mode);
  if (!draft) {
    drawn.delete(root);
    return today(root);
  }
  const { before, after } = draft;
  if (drawn.get(root)?.after !== after) {
    const picture = draw(root, { file: MAP_DOC, before, after });
    keepPicture(root, after, picture);
    picture.catch(() => drawn.delete(root));
  }
  return drawn.get(root).picture;
}
