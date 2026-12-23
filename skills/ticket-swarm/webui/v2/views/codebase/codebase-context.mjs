const SEEN_FILES = 40;

export function architectureContext({ place, files, query }) {
  const where = place ? [place.part, place.area].filter(Boolean).join(' / ') : 'the whole repo';
  const open = query.file ?? null;
  const inside = [...new Set(files.filter((path) => path !== open))].slice(0, SEEN_FILES - (open ? 1 : 0));
  return {
    title: `Architecture: ${open ?? where}`,
    items: [
      {
        id: 'part',
        icon: 'structure',
        label: place ? 'The selected part' : 'The whole repo',
        detail: place ? where : 'Nothing selected',
        lines: [`The owner looks at ${where} on the architecture map.`],
      },
      {
        id: 'files',
        icon: 'folder',
        label: 'Files of the part',
        detail: `${inside.length} files`,
        files: inside,
      },
      {
        id: 'lens',
        icon: 'layers',
        label: 'The lens',
        detail: query.lens ?? 'No lens on',
        lines: query.lens ? [`The lens ${query.lens} is on.`] : [],
      },
      {
        id: 'open',
        icon: 'file',
        label: 'The open file',
        detail: open ?? 'No file open',
        lines: open ? [`The owner has the file ${open} open.`] : [],
        files: open ? [open] : [],
      },
    ],
  };
}
