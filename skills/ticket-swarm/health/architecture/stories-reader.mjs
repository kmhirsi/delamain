// The reader of the stories doc (`docs/STORIES.md`, SPEC 5.10): a `##` heading is a surface, a `###` heading a
// story with its text, and a numbered list its steps, each with the file in backticks and an optional frame.

const STEP = /^\s*(?<n>\d+)[.)]\s+(?<text>.*)$/u;
const PART = /^Part:\s*(?<part>.+?)\.?$/u;

/** The id of a story: its name in lower case, with dashes. */
export const storyId = (name) =>
  name
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-|-$/gu, '');

/** A step of a numbered line: its text, the file in backticks and the caption after `Frame:`. */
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

/** The part a surface heading names: a `Part:` line, or the text in brackets at the end of the heading. */
function headingOf(line) {
  const name = line.replace(/^##\s+/u, '').trim();
  const bracket = /^(?<name>.+?)\s*\((?<part>[^)]+)\)$/u.exec(name);
  return bracket ? { name: bracket.groups.name, part: bracket.groups.part.trim() } : { name, part: null };
}

/**
 * The surfaces of the stories doc `text`, each with the part it belongs to and its stories in order. A story with
 * no steps is valid.
 * @param {string} text
 * @returns {{ surfaces: Array<{ name: string, part: string | null, stories: Array<{ id: string, name: string,
 *   text: string, steps: Array<{ n: number, text: string, file: string | null, frame: string | null }> }> }> }}
 */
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
