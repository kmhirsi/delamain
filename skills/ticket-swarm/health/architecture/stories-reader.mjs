const STEP = /^\s*(?<n>\d+)[.)]\s+(?<text>.*)$/u;
const PART = /^Part:\s*(?<part>.+?)\.?$/u;

export const storyId = (name) =>
  name
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-|-$/gu, '');

function stepOf(n, line) {
  let text = line;
  let frame = null;
  const at = text.search(/(?:^|\s)Frame:\s/u);
  if (at >= 0) {
    frame = text
      .slice(at)
      .replace(/^\s*Frame:\s*/u, '')
      .trim();
    text = text.slice(0, at);
  }
  const file = /`(?<file>[^`]+)`/u.exec(text)?.groups.file.trim().replace(/^\.\//u, '') ?? null;
  const prose = text
    .replace(/`[^`]*`/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
  return { n, text: prose, file, frame };
}

function headingOf(line) {
  const name = line.replace(/^##\s+/u, '').trim();
  const bracket = /^(?<name>.+?)\s*\((?<part>[^)]+)\)$/u.exec(name);
  return bracket ? { name: bracket.groups.name, part: bracket.groups.part.trim() } : { name, part: null };
}

export function readStories(text) {
  const surfaces = [];
  let story = null;
  let surface = null;
  for (const raw of String(text ?? '').split(/\r?\n/u)) {
    const line = raw.trimEnd();
    if (/^##\s/u.test(line)) {
      surface = { ...headingOf(line), stories: [] };
      surfaces.push(surface);
      story = null;
      continue;
    }
    if (/^###\s/u.test(line) && surface) {
      const name = line.replace(/^###\s+/u, '').trim();
      story = { id: storyId(name), name, text: '', steps: [] };
      surface.stories.push(story);
      continue;
    }
    const step = STEP.exec(line);
    if (step && story) {
      story.steps.push(stepOf(story.steps.length + 1, step.groups.text));
      continue;
    }
    const part = PART.exec(line.trim());
    if (part && surface && !story) {
      surface.part = part.groups.part.trim();
      continue;
    }
    if (story && story.steps.length === 0 && line.trim() !== '') {
      story.text = `${story.text} ${line.trim()}`.trim();
    }
  }
  return { surfaces };
}
