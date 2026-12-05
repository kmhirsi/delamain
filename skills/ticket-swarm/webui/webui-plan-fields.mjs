// The checks of the fields of a draft ticket (SPEC 5.5): the publish and the direct edit use the same ones.
import { TICKET_MODELS } from './v2/rubric.mjs';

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

/** The planned model of the board for `value`, in any letter case. */
export function modelField(value, name) {
  const model = TICKET_MODELS.find((m) => m.toLowerCase() === String(value).toLowerCase());
  if (!model) {
    throw new PlanError(400, `The planned model of ${name} must be one of ${TICKET_MODELS.join(', ')}.`);
  }
  return model;
}
