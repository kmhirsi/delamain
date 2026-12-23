export function guideContext({ arg, rail }) {
  const sections = rail.flatMap(([group, links]) => links.map(([id, name]) => ({ id, name, group })));
  const open = sections.find((s) => s.id === arg) ?? sections[0];
  return {
    title: `Guide: ${open.name}`,
    items: [
      {
        id: 'section',
        icon: 'question',
        label: 'The open section',
        detail: open.name,
        lines: [`The owner reads the section ${open.name} of the Guide, in the group ${open.group}.`],
      },
      {
        id: 'sections',
        icon: 'compass',
        label: 'The sections of the Guide',
        detail: `${sections.length} sections`,
        lines: [`The Guide has these sections: ${sections.map((s) => s.name).join(', ')}.`],
      },
    ],
  };
}
