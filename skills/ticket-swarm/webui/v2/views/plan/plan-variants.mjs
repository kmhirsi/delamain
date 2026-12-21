import { h } from '../../shell/dom.mjs';
import { seg } from './plan-pane.mjs';

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const titled = (word) => word[0].toUpperCase() + word.slice(1);

export const variantsOf = (data) =>
  data.kinds
    .filter((kind) => kind.target)
    .flatMap((kind) =>
      data.schemes
        .filter((scheme) => data.maps[`${kind.id}-${scheme}`])
        .map((scheme) => ({
          key: `${kind.id}-${scheme}`,
          target: kind.id,
          scheme,
          name: `${kind.name}, ${scheme}`,
        })),
    );

export function appliesTo(on, key) {
  const tokens = Array.isArray(on) ? on : [];
  return (
    tokens.length === 0 ||
    tokens.some((token) => token === key || key.startsWith(`${token}-`) || key.endsWith(`-${token}`))
  );
}

export function forVariant(impact, key) {
  const here = (one) => appliesTo(one.on, key);
  return { ...impact, places: (impact.places ?? []).filter(here), ways: (impact.ways ?? []).filter(here) };
}

export function onWords(data, on) {
  if (!Array.isArray(on) || on.length === 0) {
    return '';
  }
  const names = new Map(data.kinds.map((kind) => [kind.id, kind.name]));
  const words = on.map((token) => {
    const target = [...names].find(([id]) => token.startsWith(`${id}-`));
    return names.get(token) ?? (target ? `${target[1]}, ${token.slice(target[0].length + 1)}` : token);
  });
  return `${words.join(' and ')} only`;
}

export function reachOf(data, impact, overlaid) {
  return variantsOf(data).map((one) => {
    const { outside } = overlaid(data.maps[one.key], forVariant(impact, one.key));
    return Object.assign({}, one, { lost: outside.length });
  });
}

export function elsewhereOf(data, now, item) {
  return variantsOf(data)
    .filter((one) => {
      const map = data.maps[one.key];
      if (one.key === now) {
        return false;
      }
      if (item.id) {
        return map.places.some((place) => place.id === item.id);
      }
      const ids = new Set(map.places.map((place) => place.id));
      return ids.has(item.from) && ids.has(item.to);
    })
    .map((one) => one.name);
}

export function whyHere(data, now, item) {
  const others = elsewhereOf(data, now, item);
  if (others.length === 0) {
    return item.why;
  }
  const here = variantsOf(data).find((one) => one.key === now)?.name ?? now;
  return `${item.why} on ${here}; the map has it on ${others.join(', ')}`;
}

export function reachWords(reach, now) {
  const here = reach.find((one) => one.key === now);
  const worse = reach.filter((one) => one.key !== now && one.lost > 0);
  const lines = [];
  if (here?.lost > 0) {
    lines.push(`${plural(here.lost, 'change')} of the plan not on ${here.name}.`);
  }
  if (worse.length > 0) {
    lines.push(`Also not on ${worse.map((one) => `${one.name} (${one.lost})`).join(', ')}.`);
  }
  if (lines.length === 0 && reach.length > 1) {
    lines.push(`Every change of the plan is on all ${reach.length} screens.`);
  }
  return lines.join(' ');
}

function choice(name, now, choices, pick) {
  const el = seg(
    name,
    choices.map(([key, label]) => [key, label]),
    now,
    pick,
  );
  for (const [key, , title, off] of choices) {
    const one = el.querySelector(`[data-item="${name.toLowerCase()}:${key}"]`);
    one.title = title;
    one.disabled = off;
  }
  return el;
}

export function variantBar(data, reach, now, pick) {
  const variants = variantsOf(data);
  const here = variants.find((one) => one.key === now);
  if (!here || variants.length < 2) {
    return null;
  }
  const words = reachWords(reach, now);
  const targets = data.kinds.filter((kind) => kind.target);
  return h(
    'div',
    { class: 'pc-variants', 'data-bar': 'variants' },
    choice(
      'Target',
      here.target,
      targets.map((kind) => {
        const has = variants.some((one) => one.target === kind.id);
        return [kind.id, kind.name, has ? `The plan on ${kind.name}` : `${kind.name}: not captured yet`, !has];
      }),
      (target) => pick({ target }),
    ),
    choice(
      'Scheme',
      here.scheme,
      data.schemes.map((scheme) => {
        const has = Boolean(data.maps[`${here.target}-${scheme}`]);
        const title = has ? `The ${scheme} scheme` : `The ${scheme} scheme: not captured yet`;
        return [scheme, titled(scheme), title, !has];
      }),
      (scheme) => pick({ scheme }),
    ),
    words ? h('span', { class: 'pc-reach', 'data-lost': String(reach.some((one) => one.lost > 0)) }, words) : null,
  );
}
