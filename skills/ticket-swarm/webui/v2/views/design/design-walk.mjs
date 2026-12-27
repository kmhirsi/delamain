const listOf = (items, most = 4) => {
  const shown = items.slice(0, most).join(', ');
  return items.length > most ? `${shown} and ${items.length - most} more` : shown;
};

const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

export function walkFailed(walk) {
  if (!walk || walk.ok) {
    return null;
  }
  const reason = walk.reason ?? 'It stopped without saying why. Walk the app again.';
  const text = [reason, walk.next].filter(Boolean).join(' ');
  if (walk.kind && walk.kind !== 'Web app' && !walk.app) {
    return { tone: 'amber', title: `No web app to walk: this repo is a ${walk.kind.toLowerCase()}.`, text };
  }
  return { tone: 'red', title: 'The walk of the app did not finish.', text };
}

export function walkNotes(walk) {
  if (!walk?.ok) {
    return [];
  }
  const notes = [];
  if (walk.loginWall) {
    notes.push({
      tone: 'amber',
      title: 'The walk stopped at a login.',
      text: 'The first screen asks for a password, so the map shows only what a signed-out person sees.',
    });
  }
  const errors = walk.errors ?? [];
  if (errors.length > 0) {
    notes.push({
      tone: 'red',
      title: `The app threw ${plural(errors.length, 'error')} during the walk.`,
      text: `First: ${errors[0]}`,
    });
  }
  const skipped = walk.skipped ?? [];
  if (skipped.length > 0) {
    notes.push({
      tone: 'amber',
      title: `${plural(skipped.length, 'control or page was', 'controls and pages were')} left out.`,
      text: listOf(skipped.map((one) => `${one.label} (${one.why})`)),
    });
  }
  if (walk.overflow) {
    notes.push({
      tone: 'amber',
      title: 'On a phone, the first screen is wider than the screen.',
      text: 'A person has to scroll sideways to see all of it.',
    });
  }
  const blocked = walk.blocked ?? [];
  if (walk.held > 0 || blocked.length > 0) {
    const parts = [];
    if (walk.held > 0) {
      parts.push(`${plural(walk.held, 'save or send', 'saves or sends')} held back, so no data changed`);
    }
    if (blocked.length > 0) {
      parts.push(`calls to ${listOf(blocked)} blocked`);
    }
    notes.push({ tone: 'blue', title: 'The walk kept the app to itself.', text: `${parts.join('; ')}.` });
  }
  return notes;
}
