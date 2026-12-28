export const scannedPackages = (snapshot) => snapshot?.scans?.packages?.packages ?? [];
export const packageKey = ({ name, version, file }) => `package:${name}@${version}:${file}`;

const spotOf = ({ file, line }) => (line ? `${file}:${line}` : file);

export const packageSeed = (one) => ({
  file: one.file,
  ask: `Plan a fix for the known holes in the package ${one.name} ${one.version}.`,
  issues: [
    ...one.holes.map(
      ({ id, cve, severity, summary, fixed }) =>
        `${id}${cve ? ` (${cve})` : ''}, ${severity}: ${summary}. ${fixed ? `Fixed in ${fixed}` : 'No fix yet'}.`,
    ),
    `Where: ${one.file}. When it comes in through another package, that one has to move.`,
    one.fixed
      ? `Done when: ${one.file} has ${one.name} ${one.fixed} or later, and the tests pass.`
      : 'Done when: the package is replaced, or a test shows that the hole cannot be reached from here.',
  ].join('\n'),
});

export const leakSeed = (leak) => ({
  file: leak.file,
  ask: `Plan the clean-up of a leaked password: ${leak.rule} in ${spotOf(leak)}.`,
  issues: [
    leak.now ? `It is in the code now, at ${spotOf(leak)}.` : `It is in commit ${leak.commit}, at ${spotOf(leak)}.`,
    'Never write its value in a ticket, a chat, a commit or a log.',
    'First the owner makes it useless where it was made. Taking it out of the file is not enough: it stays in the history.',
    'Done when: the old one no longer works, and the code reads the new one from outside the repo.',
  ].join('\n'),
});
