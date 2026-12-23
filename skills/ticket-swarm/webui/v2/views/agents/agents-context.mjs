import { jobOf, settingsOf } from './agents-rows.mjs';

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const list = (value) => (Array.isArray(value) ? value : []);
const capital = (word) => `${word.slice(0, 1).toUpperCase()}${word.slice(1)}`;

const fileOf = (entry) => `agents/${entry.definition ?? `swarm-${entry.role}`}.md`;

export function agentsContext({ roster, agent, unit, provider, draft, dirty, stageOpen, assist }) {
  if (assist) {
    const what = assist.kind === 'unit' ? 'a unit of the pipeline' : 'an agent';
    return {
      title: 'Agents: the helper',
      items: [
        {
          id: 'assist',
          icon: 'spark',
          label: 'The helper that writes the pipeline',
          detail: assist.kind === 'unit' ? 'A unit' : 'An agent',
          lines: [`The owner asks an agent to write or change ${what}.`],
        },
      ],
    };
  }
  const roles = list(roster?.roles);
  const open = roles.find((r) => r.role === agent) ?? null;
  const stages = list(draft?.stages)
    .map((s) => s?.id)
    .filter(Boolean);
  const units = Object.keys(draft?.profiles ?? {});
  return {
    title: open ? `Agents: ${capital(open.role)}` : 'Agents',
    items: [
      {
        id: 'agents',
        icon: 'helpers',
        label: 'The agents',
        detail: plural(roles.length, 'agent', 'agents'),
        lines:
          roles.length === 0
            ? ['No agent data yet.']
            : roles.map((r) => `${capital(r.role)}: ${jobOf(r.description)} Works in ${r.access}.`),
      },
      {
        id: 'agent',
        icon: 'eye',
        label: 'The selected agent',
        detail: open ? capital(open.role) : 'No agent selected',
        lines: open
          ? [
              `The owner has the agent ${capital(open.role)} open.`,
              `Settings of its own: ${Object.keys(settingsOf(draft, open.definition ?? `swarm-${open.role}`, unit)).join(', ') || 'none, it uses the defaults'}.`,
            ]
          : [],
        files: open ? [fileOf(open)] : [],
      },
      {
        id: 'pipeline',
        icon: 'layers',
        label: 'The pipeline',
        detail: stages.length > 0 ? plural(stages.length, 'stage', 'stages') : 'Not read',
        lines: [
          stages.length > 0 ? `The stages are: ${stages.join(', ')}.` : null,
          units.length > 0 ? `The units with their own settings are: ${units.join(', ')}.` : null,
          unit ? `The owner looks at the unit ${unit}.` : null,
          stageOpen ? 'A stage is open in the editor.' : null,
          dirty ? 'The pipeline has changes that are not saved.' : null,
        ].filter(Boolean),
        files: ['docs/PIPELINE.md'],
        off: true,
      },
      {
        id: 'provider',
        icon: 'provider',
        label: 'The provider on the ladder',
        detail: provider ?? 'Not read',
        lines: provider ? [`The owner looks at the provider ${provider} on the model ladder.`] : [],
      },
    ],
  };
}
