import { routeNow, seatedHash } from './codebase-seat.mjs';

const AREA_LABEL = { height: 11, char: 4.8, pad: 6 };

const decode = (text) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

export function placeOf(place) {
  if (typeof place === 'string') {
    const [part, ...area] = place.split('/');
    return part ? { part: decode(part), area: decode(area.join('/')) || null } : null;
  }
  return place?.part ? { part: place.part, area: place.area ?? null } : null;
}

export const ownerOf = (part) => (part.asset ? (part.of ?? part.name) : part.name);

export const boxesOf = (world, name) => world.parts.filter((one) => ownerOf(one) === name);

export function knownPlace(world, place) {
  const wanted = placeOf(place);
  const boxes = wanted ? boxesOf(world, wanted.part) : [];
  if (boxes.length === 0) {
    return null;
  }
  const held = boxes.some((part) => part.areas.some((one) => one.name === wanted.area));
  return { part: wanted.part, area: held ? wanted.area : null };
}

export function placeRect(world, { part, area }) {
  const boxes = boxesOf(world, part);
  const found = area ? boxes.flatMap((one) => one.areas).find((one) => one.name === area) : null;
  if (found) {
    return found.rect;
  }
  const x = Math.min(...boxes.map(({ rect: r }) => r.x));
  const y = Math.min(...boxes.map(({ rect: r }) => r.y));
  return {
    x,
    y,
    width: Math.max(...boxes.map(({ rect: r }) => r.x + r.width)) - x,
    height: Math.max(...boxes.map(({ rect: r }) => r.y + r.height)) - y,
  };
}

export function hashOf(place, query = {}) {
  const path = [place?.part, place?.area].filter(Boolean).map((one) => encodeURIComponent(one));
  const kept = Object.fromEntries(Object.entries(query).filter(([, value]) => value));
  const { host } = routeNow();
  if (host) {
    return seatedHash(host, path, kept);
  }
  const search = new URLSearchParams(kept).toString();
  return `#${['codebase', ...path].join('/')}${search ? `?${search}` : ''}`;
}

export function stepOut(route) {
  const place = placeOf(route.arg);
  const { file, panel, out, data, ...query } = route.query;
  if (!place) {
    if (file || panel || out || data) {
      return hashOf(null, query);
    }
    const { story, threat, who, ...rest } = query;
    return story || threat || who ? hashOf(null, rest) : null;
  }
  return hashOf(place.area ? { part: place.part } : null, query);
}

export function onPlace(wire, place, files) {
  const inArea = (file) => !place.area || files.has(file);
  return (
    (wire.to === place.part && inArea(wire.file)) ||
    (wire.from === place.part && (!place.area || (wire.userFiles ?? []).some((file) => files.has(file))))
  );
}

const areaId = (part, area) => `${part}/${area}`;

function idsOf(snapshot) {
  const parts = new Set([
    ...(snapshot.parts ?? []).map((one) => one.name),
    ...(snapshot.files ?? []).map((one) => one.part),
  ]);
  return [
    ...[...parts].flatMap((part) => [part, `from:${part}`]),
    ...(snapshot.files ?? []).flatMap((file) => [areaId(file.part, file.area ?? file.part), file.path]),
    ...(snapshot.interfaces ?? []).flatMap((face) => (face.names ?? []).map((one) => `${face.part}:${one.name}`)),
  ];
}

function endsOfUse(use, face, place) {
  const offered = new Set((face?.names ?? []).filter((one) => one.file === use.file).map((one) => one.name));
  const taken = use.around || use.noInterface ? [] : (use.names ?? []).filter((name) => offered.has(name));
  const ends = taken.length > 0 ? taken.map((name) => `${use.part}:${name}`) : [use.file];
  return use.user === place.part ? ends : [...ends, `from:${use.user}`];
}

export function litSet(snapshot, place) {
  const all = new Set(idsOf(snapshot));
  const focus = placeOf(place);
  if (!focus) {
    return { lit: all, dim: new Set() };
  }
  const own = (snapshot.files ?? []).filter(
    (file) => file.part === focus.part && (!focus.area || (file.area ?? file.part) === focus.area),
  );
  const files = new Set(own.map((file) => file.path));
  const faces = new Map((snapshot.interfaces ?? []).map((one) => [one.part, one]));
  const lit = new Set([focus.part, `from:${focus.part}`]);
  for (const file of own) {
    lit.add(areaId(file.part, file.area ?? file.part)).add(file.path);
  }
  for (const one of faces.get(focus.part)?.names ?? []) {
    if (!focus.area || files.has(one.file)) {
      lit.add(`${focus.part}:${one.name}`);
    }
  }
  for (const use of snapshot.uses ?? []) {
    const wire = { from: use.user, to: use.part, file: use.file, userFiles: use.userFiles };
    if (use.user !== use.part && onPlace(wire, focus, files)) {
      endsOfUse(use, faces.get(use.part), focus).forEach((id) => lit.add(id));
    }
  }
  return { lit, dim: new Set([...all].filter((id) => !lit.has(id))) };
}

const inside = (r, p) => p.x >= r.x && p.x <= r.x + r.width && p.y >= r.y && p.y <= r.y + r.height;

function hitPart(part, point) {
  const owner = ownerOf(part);
  const area = part.areas.find((one) => inside(one.rect, point));
  if (area) {
    const named = Math.min(area.rect.width, area.name.length * AREA_LABEL.char + AREA_LABEL.pad);
    const label = area.strip
      ? { width: area.rect.width, height: area.strip }
      : { width: named, height: AREA_LABEL.height + 1 };
    if (inside({ x: area.rect.x, y: area.rect.y, ...label }, point)) {
      return { place: { part: owner, area: area.name } };
    }
    const file = area.files.find((one) => inside(one.rect, point));
    if (file) {
      return { file: file.path };
    }
  }
  return { place: { part: owner, area: null } };
}

export function hitAt(world, point, by = 1) {
  const pin = world.pins.find(({ rect: r, point: at }) =>
    inside(r, { x: at.x + (point.x - at.x) / by, y: at.y + (point.y - at.y) / by }),
  );
  if (pin) {
    const part = world.parts.find((one) => inside(one.rect, pin.point));
    const area = pin.on === 'part' ? null : part?.areas.find((one) => inside(one.rect, pin.point));
    return part ? { place: { part: ownerOf(part), area: area?.name ?? null } } : null;
  }
  const tagged = world.parts.find((part) => part.tags.some((tag) => inside(tag.rect, point)));
  if (tagged) {
    return { place: { part: tagged.name, area: null } };
  }
  const part = world.parts.find((one) => inside(one.rect, point));
  return part ? hitPart(part, point) : null;
}

const count = (value, word) => `${value} ${word}${value === 1 ? '' : 's'}`;

const sum = (uses) => uses.reduce((total, use) => total + (use.uses ?? 0), 0);

export function interfaceSentence(snapshot, part) {
  const face = (snapshot.interfaces ?? []).find((one) => one.part === part);
  const relied = (face?.reliedOnBy ?? []).length;
  if (!face?.hasInterface) {
    return relied === 0
      ? 'No part uses it.'
      : `${count(relied, 'part')} ${relied === 1 ? 'uses' : 'use'} it, with no interface between them.`;
  }
  const uses = (snapshot.uses ?? []).filter((use) => use.part === part && use.user !== part);
  const [total, around] = [sum(uses), sum(uses.filter((use) => use.around))];
  const offers = `Offers ${count(new Set((face.names ?? []).map((one) => one.name)).size, 'name')} to ${relied === 0 ? 'no part' : count(relied, 'part')}.`;
  if (total === 0) {
    return offers;
  }
  if (around === 0) {
    const through = total === 1 ? 'The 1 use goes' : `All ${total} uses go`;
    return `${offers} ${through} through the interface.`;
  }
  return `${offers} ${around} of their ${count(total, 'use')} ${around === 1 ? 'goes' : 'go'} around the interface.`;
}
