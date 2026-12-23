import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { inRoot, PetError } from './pet-prompt.mjs';
import { changedFiles, clip } from './pet-steps.mjs';

export const UPLOADS_MAX = 10;
export const UPLOAD_MAX = 8 * 1024 * 1024;
export const UPLOADS_TOTAL = 24 * 1024 * 1024;
export const BODY_MAX = 36 * 1024 * 1024;
const TEXT_MAX = 200_000;
const PASTES_MAX = 6;
const MENTIONS_MAX = 20;
const HANDOVER_MAX = 6000;
const IMAGES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
const IMAGE_EXT = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };
const PDF = 'application/pdf';

const extOf = (name) => /\.(?<ext>[\w-]+)$/u.exec(name)?.groups.ext.toLowerCase() ?? '';

export function safeName(name) {
  const base = String(name ?? '')
    .split(/[\\/]/u)
    .at(-1)
    .replaceAll(/[^\w.\- ]/gu, '_')
    .trim()
    .slice(-80);
  return base || 'file';
}

function kindOf(name, type) {
  const mime = IMAGES.has(type) ? type : IMAGE_EXT[extOf(name)];
  if (mime) {
    return { kind: 'image', type: mime };
  }
  if (type === PDF || extOf(name) === 'pdf') {
    return { kind: 'pdf', type: PDF };
  }
  return { kind: 'text', type: 'text/plain' };
}

function uploadOf(given) {
  const name = safeName(given?.name);
  if (typeof given?.data !== 'string' || !given.data) {
    throw new PetError(400, `${name} is empty.`);
  }
  const bytes = Buffer.from(given.data, 'base64');
  if (bytes.length > UPLOAD_MAX) {
    throw new PetError(413, `${name} is over 8 MB, which is more than the agent takes.`);
  }
  const { kind, type } = kindOf(name, String(given.type ?? ''));
  if (kind !== 'text') {
    return { name, kind, type, bytes };
  }
  const text = bytes.toString('utf8');
  if (text.includes('\0') || text.includes('\uFFFD')) {
    throw new PetError(415, `${name} is not a kind of file the agent can read. It takes pictures, PDF and text.`);
  }
  return { name, kind, type, bytes, text: text.slice(0, TEXT_MAX), cut: text.length > TEXT_MAX };
}

export function checkUploads(given) {
  const list = Array.isArray(given) ? given : [];
  if (list.length > UPLOADS_MAX) {
    throw new PetError(413, `Attach ${UPLOADS_MAX} files at most.`);
  }
  const uploads = list.map(uploadOf);
  if (uploads.reduce((sum, upload) => sum + upload.bytes.length, 0) > UPLOADS_TOTAL) {
    throw new PetError(413, 'The files are over 24 MB together. Send fewer of them.');
  }
  return uploads;
}

export function previewUploads(given) {
  return (Array.isArray(given) ? given : []).slice(0, UPLOADS_MAX).map((upload) => {
    if (typeof upload?.data === 'string' && upload.data) {
      return uploadOf(upload);
    }
    const name = safeName(upload?.name);
    const { kind, type } = kindOf(name, String(upload?.type ?? ''));
    const empty = { name, kind, type, bytes: Buffer.alloc(0) };
    return kind === 'text' ? Object.assign(empty, { text: '(the file)', cut: false }) : empty;
  });
}

export function checkPastes(given) {
  return (Array.isArray(given) ? given : [])
    .filter((paste) => typeof paste?.text === 'string' && paste.text.trim())
    .slice(0, PASTES_MAX)
    .map((paste, at) => ({
      name: safeName(paste.name || `Pasted text ${at + 1}`),
      text: paste.text.slice(0, TEXT_MAX),
      cut: paste.text.length > TEXT_MAX,
    }));
}

export function checkMentions(root, given) {
  const files = (Array.isArray(given) ? given : []).map((file) => inRoot(root, file)?.rel).filter(Boolean);
  return [...new Set(files)].slice(0, MENTIONS_MAX);
}

export function checkSkill(given) {
  return typeof given === 'string' && /^[\w:.-]{1,80}$/u.test(given) ? given : null;
}

export async function saveUploads(dir, thread, uploads, stamp) {
  if (uploads.length === 0) {
    return [];
  }
  const folder = path.join(dir, 'uploads', thread);
  await mkdir(folder, { recursive: true });
  return Promise.all(
    uploads.map(async (upload, at) => {
      const stored = `${stamp}-${at}-${upload.name}`;
      const full = path.join(folder, stored);
      await writeFile(full, upload.bytes);
      return { ...upload, stored, full };
    }),
  );
}

const lineCount = (text) => text.split('\n').length;
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

const inline = (what, item) => ({
  label: `${what}: ${item.name}`,
  lines: [`${what.toUpperCase()} FROM THE OWNER: ${item.name}${item.cut ? ' (cut)' : ''}`, '```', item.text, '```'],
});

export function extraParts({ uploads = [], pastes = [], mentions = [], byPath = [] }) {
  const texts = uploads.filter((upload) => upload.kind === 'text');
  const binary = uploads.filter((upload) => upload.kind !== 'text');
  const shown = binary.filter((upload) => !byPath.includes(upload.kind));
  const paths = binary.filter((upload) => byPath.includes(upload.kind)).map((upload) => upload.full ?? upload.name);
  return [
    ...texts.map((upload) => inline('File', upload)),
    ...pastes.map((paste) => inline('Pasted text', paste)),
    {
      label: 'Pictures and PDF you attached',
      lines: [
        shown.length > 0 ? `THE OWNER ATTACHED: ${shown.map((upload) => upload.name).join(', ')}` : '',
        paths.length > 0 ? `FILES THE OWNER ATTACHED (open them from the disk): ${paths.join(', ')}` : '',
      ],
    },
    {
      label: 'Files you pointed at',
      lines: mentions.length > 0 ? [`FILES THE OWNER POINTS AT (read them): ${mentions.join(', ')}`] : [],
    },
  ];
}

export function extraLabels({ thread, uploads = [], pastes = [], mentions = [], skill = null }) {
  return [
    skill && { kind: 'skill', label: `/${skill}` },
    ...uploads.map((upload) => ({
      kind: upload.kind === 'image' ? 'image' : 'file',
      label: upload.name,
      ...(upload.stored ? { src: `/pet/upload?id=${thread}&name=${encodeURIComponent(upload.stored)}` } : {}),
    })),
    ...pastes.map((paste) => ({ kind: 'paste', label: plural(lineCount(paste.text), 'pasted line', 'pasted lines') })),
    ...mentions.map((file) => ({ kind: 'mention', label: file, file })),
  ].filter(Boolean);
}

const b64 = (type, media, data) => ({ type, source: { type: 'base64', media_type: media, data } });

export function userLine(message, { shot = null, uploads = [] } = {}) {
  const content = [
    { type: 'text', text: message },
    ...(shot ? [b64('image', 'image/png', shot)] : []),
    ...uploads
      .filter((upload) => upload.kind !== 'text')
      .map((upload) =>
        b64(upload.kind === 'image' ? 'image' : 'document', upload.type, upload.bytes.toString('base64')),
      ),
  ];
  return `${JSON.stringify({ type: 'user', message: { role: 'user', content } })}\n`;
}

export function handover(items, from) {
  const said = items
    .filter((item) => (item.kind === 'you' || item.kind === 'say') && item.text)
    .slice(-14)
    .map((item) => `${item.kind === 'you' ? 'OWNER' : 'AGENT'}: ${clip(item.text, 420)}`);
  const files = changedFiles(items).map((file) => `${file.file} (+${file.added} −${file.removed})`);
  const lines = [
    `The owner talked with ${from} before, in another chat. You do not have that chat, only this summary.`,
    ...(files.length > 0 ? [`Files it changed: ${files.slice(0, 30).join(', ')}`] : []),
    ...(said.length > 0 ? ['The last messages, shortened:', ...said] : []),
  ];
  return lines.join('\n').slice(0, HANDOVER_MAX);
}

export function titleOf({ text, skill, uploads = [] }) {
  const title = clip(text, 80) || (skill ? `/${skill}` : (uploads[0]?.name ?? 'A chat'));
  return title;
}
