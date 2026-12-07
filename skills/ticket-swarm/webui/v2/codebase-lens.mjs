// The lenses of the Codebase view (SPEC 5.10): what the Stories lens lists, counts, lights and fits. Pure: no DOM.
import { fitCamera } from './codebase-camera.mjs';
import { litSet } from './codebase-focus.mjs';

/** The ways to reach a step that have a clear contract. */
const CLEAR_REACH = new Set(['first', 'interface', 'declared']);
const NO_FRAME = 'No frame: this step is in the plumbing, and the user never sees it.';
/** The room around the parts of a path, in world units. */
const PATH_ROOM = 24;

/** The parts with a surface, their own or that of one of their areas. */
const frontOf = (snapshot) =>
  new Set([
    ...(snapshot.parts ?? []).filter((part) => part.surface).map((part) => part.name),
    ...(snapshot.areas ?? []).filter((area) => area.surface).map((area) => area.part),
  ]);

const clearStep = (step) => CLEAR_REACH.has(step.reach) && !step.broken;

/** What is unclear about a step, as a sentence, or null. */
function unclearOf(step, before) {
  if (clearStep(step)) {
    return null;
  }
  if (!step.part) {
    return 'The file of this step is not in the repo.';
  }
  if (step.reach === 'around') {
    return `It goes around the interface of ${step.part}.`;
  }
  if (step.reach === 'cycle') {
    return `It closes a cycle between ${before?.part} and ${step.part}.`;
  }
  if (step.reach === 'none' && !before?.broken) {
    return `${step.part} has no interface.`;
  }
  return step.reach === 'none'
    ? 'No import, interface name or contract leads here from the step before.'
    : 'No import, interface name or contract leads from here to the next step.';
}

/** One step as the list shows it: a front step has its frame, a plumbing step a note that it has none. */
function stepRow(step, before, front) {
  const seen = front.has(step.part);
  return {
    n: step.n,
    text: step.text ?? '',
    part: step.part ?? null,
    file: step.file ?? null,
    name: step.name ?? null,
    clear: clearStep(step),
    unclear: unclearOf(step, before),
    front: seen,
    frame: seen ? (step.frame ?? null) : null,
    note: seen ? null : NO_FRAME,
  };
}

/**
 * The stories of the list, in the order of the stories doc, each with its steps in order.
 * @param {object} snapshot the answer of `GET /codebase`
 */
export function storyListOf(snapshot) {
  const front = frontOf(snapshot);
  return (snapshot.stories ?? []).map((story) => {
    const steps = story.steps ?? [];
    return {
      id: story.id,
      name: story.name ?? story.id,
      text: story.text ?? '',
      surface: story.surface ?? null,
      hasPath: steps.length > 0,
      clear: steps.every(clearStep),
      steps: steps.map((step, at) => stepRow(step, steps[at - 1], front)),
    };
  });
}

/** `6 of 7 stories have a path. 2 cross a contract that is not clear.` */
export function storyBar(snapshot) {
  const stories = storyListOf(snapshot);
  const paths = stories.filter((story) => story.hasPath).length;
  const unclear = stories.filter((story) => !story.clear).length;
  const have = `${paths} of ${stories.length} ${stories.length === 1 ? 'story has' : 'stories have'} a path.`;
  const cross = `${unclear === 0 ? 'None' : unclear} ${unclear > 1 ? 'cross' : 'crosses'}`;
  return `${have} ${cross} a contract that is not clear.`;
}

/** What dims with the story `id` traced: all but the parts, areas, files and names of its path. */
export function dimOfStory(snapshot, id) {
  const lit = new Set();
  const areas = new Map((snapshot.files ?? []).map((file) => [file.path, file.area ?? file.part]));
  for (const step of (snapshot.stories ?? []).find((one) => one.id === id)?.steps ?? []) {
    if (step.part) {
      lit
        .add(step.part)
        .add(`from:${step.part}`)
        .add(`${step.part}/${areas.get(step.file)}`)
        .add(step.file);
      lit.add(`${step.part}:${step.name}`);
    }
  }
  return new Set([...litSet(snapshot, null).lit].filter((one) => !lit.has(one)));
}

/**
 * The camera that fits the parts of the path of the story `id`; the whole world for a story with no path.
 * @param {ReturnType<typeof import('./codebase-layout.mjs').layoutWorld>} world
 * @param {string} id
 * @param {{ width: number, height: number }} viewport
 */
export function pathCamera(world, id, viewport) {
  const files = new Set((world.storyPaths[id]?.marks ?? []).map((mark) => mark.file));
  const rects = world.parts
    .filter((part) => part.areas.some((area) => area.files.some((file) => files.has(file.path))))
    .map((part) => part.rect);
  if (rects.length === 0) {
    return fitCamera(world, viewport);
  }
  const x = Math.min(...rects.map((r) => r.x)) - PATH_ROOM;
  const y = Math.min(...rects.map((r) => r.y)) - PATH_ROOM;
  const box = {
    width: Math.max(...rects.map((r) => r.x + r.width)) + PATH_ROOM - x,
    height: Math.max(...rects.map((r) => r.y + r.height)) + PATH_ROOM - y,
  };
  const camera = fitCamera(box, viewport);
  return { x: camera.x - x * camera.scale, y: camera.y - y * camera.scale, scale: camera.scale };
}
