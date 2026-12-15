// What the Orchestrator tab decides about talking to the orchestrator: its status, what the composer may do, the
// limits of a message and when a sent message has reached the feed. Pure: the tab draws the result.

/** The limits of the server (`POST /orch` `send`): the composer refuses what it would refuse. */
export const IMAGES_MAX = 5;
export const IMAGE_BYTES_MAX = 5 * 1024 * 1024;
export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
export const TEXT_MAX = 8000;
/** The text that the server gives a message of images with no words. */
export const IMAGE_ONLY_TEXT = 'See the attached image.';
/** The size at which the feed cuts a message. */
const CLIP = 4000;

/** The permission modes of a live orchestrator, as `POST /orch` `mode` takes them. */
export const MODES = [
  { id: 'default', name: 'Ask', title: 'Ask for permission' },
  { id: 'acceptEdits', name: 'Edits', title: 'Accept edits' },
  { id: 'auto', name: 'Auto', title: 'Auto mode' },
];

/**
 * The status of an orchestrator: `working` (a turn runs), `waiting` (it waits for the owner), `stopped`, `dead` (its
 * process is gone, nobody stopped it), `ended` (its feature is over) or `none` (no orchestrator).
 * @param {{ live?: boolean, busy?: boolean, state?: string | null, started?: boolean }} orchestrator
 * @returns {{ id: 'working' | 'waiting' | 'stopped' | 'dead' | 'ended' | 'none', label: string }}
 */
export function statusOf({ live = false, busy = false, state = null, started = true } = {}) {
  if (!started) {
    return { id: 'none', label: 'no orchestrator' };
  }
  if (live) {
    return busy ? { id: 'working', label: 'working' } : { id: 'waiting', label: 'waiting for you' };
  }
  switch (state) {
    case 'dead': {
      return { id: 'dead', label: 'crashed' };
    }
    case 'stopped': {
      return { id: 'stopped', label: 'stopped' };
    }
    case 'ended': {
      return { id: 'ended', label: 'ended' };
    }
    default: {
      // A turn that ended well, of a process that exited: the next message resumes it.
      return { id: 'waiting', label: 'waiting for you' };
    }
  }
}

/**
 * What the composer does for a status: `enabled`, a `hint` for a disabled one or a restart, and the `placeholder`.
 * @param {{ id: string }} status
 * @param {{ shipped?: boolean, chats?: boolean, liveInput?: boolean }} [options]
 */
export function composerOf(status, { shipped = false, chats = true, liveInput = true } = {}) {
  if (!chats) {
    return {
      enabled: false,
      hint: 'Turn on "Show orchestrator chats" to talk to the orchestrator here.',
      placeholder: '',
    };
  }
  if (shipped || status.id === 'ended') {
    return { enabled: false, hint: 'This feature is over: its orchestrator has ended.', placeholder: '' };
  }
  if (status.id === 'none') {
    return { enabled: false, hint: 'This feature has no orchestrator yet. Delegate it to start one.', placeholder: '' };
  }
  const working = liveInput
    ? 'Message the orchestrator. It takes this into account right away.'
    : 'Message the orchestrator. It is queued until the turn ends.';
  const placeholder = status.id === 'working' ? working : 'Message the orchestrator';
  const hints = {
    dead: 'The orchestrator crashed. Sending brings it back with your message.',
    stopped: 'The orchestrator is stopped. Sending brings it back with your message.',
  };
  return {
    enabled: true,
    hint: hints[status.id] ?? '',
    placeholder,
    restart: status.id === 'dead' || status.id === 'stopped',
  };
}

/** The reason that `file` (`{ type, size }`) cannot join a message that has `count` images; null when it can. */
export function refuseImage(file, count) {
  if (count >= IMAGES_MAX) {
    return `At most ${IMAGES_MAX} images in a message.`;
  }
  if (!IMAGE_TYPES.includes(file.type)) {
    return 'Only PNG, JPEG, GIF and WebP images can be sent.';
  }
  if (file.size > IMAGE_BYTES_MAX) {
    return 'An image can be at most 5 MB.';
  }
  return null;
}

/** The text of a message as the feed shows it: trimmed, and cut like the feed cuts it. */
export function shownText(text, hasImages = false) {
  const trimmed = text.trim() || (hasImages ? IMAGE_ONLY_TEXT : '');
  return trimmed.length > CLIP ? `${trimmed.slice(0, CLIP)}…` : trimmed;
}

/** How many owner messages of each text the feed holds, over every session. */
export function ownerCounts(feed) {
  const counts = new Map();
  for (const session of feed.sessions) {
    for (const row of session.rows) {
      if (row.type === 'message' && row.from === 'you') {
        counts.set(row.text, (counts.get(row.text) ?? 0) + 1);
      }
    }
  }
  return counts;
}

/** The count that a new message of text `shown` waits for the feed to pass: the feed's own, and the pending ones. */
export function countBefore(feed, pending, shown) {
  const earlier = pending.filter((p) => p.shown === shown && p.status !== 'failed').length;
  return (ownerCounts(feed).get(shown) ?? 0) + earlier;
}

/**
 * The pending messages that the feed has not echoed yet, in order. One is echoed when the feed holds more owner
 * messages of its text than its `before`; a failed one never reaches the feed and stays.
 * @param {{ shown: string, before: number, status: string }[]} pending
 */
export function stillPending(pending, feed) {
  const counts = ownerCounts(feed);
  return pending.filter((p) => p.status === 'failed' || (counts.get(p.shown) ?? 0) <= p.before);
}
