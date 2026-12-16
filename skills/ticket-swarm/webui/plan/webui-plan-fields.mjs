// The checks of the fields of a draft ticket (SPEC 5.5): the publish and the direct edit use the same ones.
import { TICKET_MODELS } from '../../runner/ladder/rubric.mjs';
import { tierTitle } from '../../runner/interface-ladder.mjs';

const TITLE_MAX = 250;
/** Keeps a command line under the limit of Windows. */
export const BODY_MAX = 20_000;

/** A refused plan request; `status` is the HTTP status. */
export class PlanError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'PlanError';
    this.status = status;
  }
}

export function textOf(value, name, { max, empty = false }) {
  const text = typeof value === 'string' ? value.trim() : '';
  if ((!text && !empty) || text.length > max || text.includes('\0')) {
    throw new PlanError(400, `The ${name} must be a text of at most ${max} characters.`);
  }
  return text;
}

export const titleField = (value, name) => textOf(value, `title of ${name}`, { max: TITLE_MAX });

export const bodyField = (value, name) => textOf(value, `text of ${name}`, { max: BODY_MAX, empty: true });

/** The unit name of `value`; empty for none. */
export function unitField(value, name) {
  const unit = String(value ?? '').trim();
  if (unit && !/^[^\s\0]{1,100}$/u.test(unit)) {
    throw new PlanError(400, `The unit of ${name} must be one word of at most 100 characters.`);
  }
  return unit;
}

/** The planned model of the board for `value`, in any letter case; a tier in any spelling (`tier2`, `Sonnet`) is its `Tier N`. */
export function modelField(value, name) {
  const model = tierTitle(value) ?? TICKET_MODELS.find((m) => m.toLowerCase() === String(value).toLowerCase());
  if (!model) {
    throw new PlanError(400, `The planned model of ${name} must be one of ${TICKET_MODELS.join(', ')}.`);
  }
  return model;
}
