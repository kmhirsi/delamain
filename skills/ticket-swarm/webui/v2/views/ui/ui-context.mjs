export function uiContext({ spec, name, files }) {
  if (spec) {
    return {
      title: 'UI: the design spec',
      items: [
        {
          id: 'spec',
          icon: 'report',
          label: 'The design spec',
          detail: 'Read from the code and graded',
          lines: ['The owner reads the design spec of the repo, read from its code and graded.'],
        },
      ],
    };
  }
  return {
    title: `UI: ${name}`,
    items: [
      {
        id: 'section',
        icon: 'eye',
        label: 'The open section',
        detail: name,
        lines: [`The owner reads the ${name} section of the UI rules of the Web UI.`],
      },
      { id: 'files', icon: 'file', label: 'Files of the rules', files },
    ],
  };
}
