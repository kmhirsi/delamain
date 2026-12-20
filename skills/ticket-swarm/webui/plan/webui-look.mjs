const list = (value) => (Array.isArray(value) ? value : []);

export const lookChoices = (session) =>
  list(session?.impact?.decisions)
    .filter((d) => session.choices?.[d.id])
    .map((d) => ({ id: d.id, question: d.question, chosen: session.choices[d.id] }));

export const lookKept = (look) =>
  list(look).length > 0 ? { look: Object.fromEntries(look.map((c) => [c.id, c.chosen])) } : {};

export function unlikeOf(session, screen, version) {
  const drawn = session?.mockupVersions?.[screen]?.[version]?.look ?? {};
  return lookChoices(session).filter((c) => drawn[c.id] !== c.chosen);
}

export function lookRule(screens) {
  const late = screens.filter((s) => list(s.unlike).length > 0);
  return late.length > 0
    ? [
        'A choice wins over a mockup that was drawn before it:',
        ...late.map(
          (s) => `- ${s.id}.html, version ${s.version}, does not know: ${s.unlike.map((c) => c.chosen).join('; ')}.`,
        ),
        '',
      ]
    : [];
}
