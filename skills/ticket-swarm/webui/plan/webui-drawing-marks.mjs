const HIDDEN = /<!--[\s\S]*?-->|<(script|style)\b[\s\S]*?<\/\1\s*>/giu;
const TAG = /<[a-z][\w-]*(?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?|\s*\/)*\s*>/giu;
const STRENGTH = ['same', 'changed', 'new'];
const NAME_MAX = 80;
const MOST = 40;
const ENTITIES = { '&amp;': '&', '&quot;': '"', '&#39;': "'", '&lt;': '<', '&gt;': '>' };

const plain = (text) => text.replaceAll(/&(?:amp|quot|#39|lt|gt);/gu, (one) => ENTITIES[one]);

function attribute(tag, name) {
  const found = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'iu').exec(tag);
  return found ? plain(found[1] ?? found[2] ?? found[3]).trim() : '';
}

export function componentsIn(html) {
  const found = new Map();
  for (const [tag] of String(html ?? '')
    .replaceAll(HIDDEN, '')
    .matchAll(TAG)) {
    const name = attribute(tag, 'data-component').slice(0, NAME_MAX);
    if (name) {
      const said = attribute(tag, 'data-change').toLowerCase();
      const change = STRENGTH.includes(said) ? said : null;
      const key = name.toLowerCase();
      const had = found.get(key);
      const stronger = STRENGTH.indexOf(change) > STRENGTH.indexOf(had?.change);
      found.set(key, had && !stronger ? had : { name: had?.name ?? name, change });
    }
  }
  return [...found.values()].slice(0, MOST);
}

const listed = (components) =>
  (Array.isArray(components) ? components : [])
    .map(
      ({ name, change, note }) =>
        `- ${name} (${change === 'reused' ? 'used as it is' : change})${note ? `: ${note}` : ''}`,
    )
    .join('\n');

const SCREEN_MARKS =
  'Mark the components: the owner sees from these marks which components a screen uses, and which ones it changes. On ' +
  'the outermost element of each component of the app that you draw, write `data-component="<its name>"` and ' +
  '`data-change`: `same` when it looks as it does today, `changed` when it is there today and looks different here, ' +
  '`new` when the app has no such component today. Leave `data-change` out when you cannot tell. Use the names of ' +
  'COMPONENTS where one fits, else the name that the UI rules of the app give it.';

const STATE_MARKS =
  'Mark each `figure` element with `data-change`, for the owner compares today with your proposal state by state: `same` for a ' +
  'state that stays as it is today, `new` for a state that is not there today, `removed` for one that goes away. Draw a ' +
  'state that looks different from today twice, next to each other: as it is now, with `data-change="today"`, and as you ' +
  'propose it, with `data-change="changed"`; give both the same `data-state` naming the state, and end the title ' +
  'of the first with ", today". Set `color-scheme: light dark` on `:root` and write each colour with `light-dark()`: the ' +
  'owner looks at each state in both themes.';

export function marksAsk({ component, components }) {
  if (component) {
    return STATE_MARKS;
  }
  const names = listed(components);
  return names ? `${SCREEN_MARKS}\nCOMPONENTS:\n${names}` : SCREEN_MARKS;
}
