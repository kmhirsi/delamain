export const IMAGES_MAX = 5;
export const IMAGE_BYTES_MAX = 5 * 1024 * 1024;
export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
export const TEXT_MAX = 8000;
export const IMAGE_ONLY_TEXT = 'See the attached image.';
const CLIP = 4000;

export const MODES = [
  { id: 'default', name: 'Ask', title: 'Ask for permission' },
  { id: 'acceptEdits', name: 'Edits', title: 'Accept edits' },
  { id: 'auto', name: 'Auto', title: 'Auto mode' },
];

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
      return { id: 'waiting', label: 'waiting for you' };
    }
  }
}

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

export function shownText(text, hasImages = false) {
  const trimmed = text.trim() || (hasImages ? IMAGE_ONLY_TEXT : '');
  return trimmed.length > CLIP ? `${trimmed.slice(0, CLIP)}…` : trimmed;
}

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

export function countBefore(feed, pending, shown) {
  const earlier = pending.filter((p) => p.shown === shown && p.status !== 'failed').length;
  return (ownerCounts(feed).get(shown) ?? 0) + earlier;
}

export function stillPending(pending, feed) {
  const counts = ownerCounts(feed);
  return pending.filter((p) => p.status === 'failed' || (counts.get(p.shown) ?? 0) <= p.before);
}
