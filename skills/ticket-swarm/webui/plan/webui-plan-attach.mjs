import path from 'node:path';
import { checkMentions, checkPastes, checkUploads, extraLabels, extraParts, saveUploads } from '../pet/pet-input.mjs';

const BY_PATH = ['image', 'pdf'];

export async function attachedOf({ root, home, id }, body) {
  const uploads = checkUploads(body?.uploads);
  const pastes = checkPastes(body?.pastes);
  const mentions = checkMentions(root, body?.mentions);
  const dir = path.join(home, '.claude', 'swarm-plan');
  const stored = await saveUploads(dir, id, uploads, Date.now());
  const lines = extraParts({ uploads: stored, pastes, mentions, byPath: BY_PATH })
    .flatMap((part) => part.lines)
    .filter(Boolean);
  const attach = extraLabels({ thread: id, uploads, pastes, mentions });
  return { extra: lines.length > 0 ? `\n${lines.join('\n')}\n` : '', attach };
}
