// The focus of the Codebase view (SPEC 5.10): the place of the route, what stays lit around it, what a click on the
// world hits, and the sentence on the interface of a part. Pure: no DOM.
//
// A place is `{ part, area }` (`area` null for a whole part), or null for the repo. The ids of `litSet` are: a part by
// its name, an area as `part/area`, a file by its path, an interface name as `part:name`, and `from:part` for the name
// of a part that a wire of the place comes from.

/** The height of the plate of an area label, and the width of one of its characters, in world units. */
export const AREA_LABEL = { height: 11, char: 4.8, pad: 6 };

const decode = (text) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

/**
 * The place of a route argument (`part/area`, percent-encoded or not) or of a place.
 * @param {string | { part?: string, area?: string | null } | null | undefined} place
 * @returns {{ part: string, area: string | null } | null}
 */
export function placeOf(place) {
  if (typeof place === 'string') {
    const [part, ...area] = place.split('/');
    return part ? { part: decode(part), area: decode(area.join('/')) || null } : null;
  }
  return place?.part ? { part: place.part, area: place.area ?? null } : null;
}

/** The place as far as `world` has it: an unknown part is the repo, an unknown area its part. */
export function knownPlace(world, place) {
  const wanted = placeOf(place);
  const part = wanted && world.parts.find((one) => one.name === wanted.part);
  if (!part) {
    return null;
  }
  return { part: part.name, area: part.areas.some((one) => one.name === wanted.area) ? wanted.area : null };
}

/** The hash of a place with its query. */
export function hashOf(place, query = {}) {
  const path = [place?.part, place?.area].filter(Boolean).map((one) => encodeURIComponent(one));
  const search = new URLSearchParams(Object.entries(query).filter(([, value]) => value)).toString();
  return `#${['codebase', ...path].join('/')}${search ? `?${search}` : ''}`;
}

/**
 * The hash one step out of a route: area to part, part to repo, a traced story to none; null at the repo with no file
 * open and no story.
 */
export function stepOut(route) {
  const place = placeOf(route.arg);
  const { file, panel, out, data, ...query } = route.query;
  if (!place) {
    if (file || panel || out || data) {
      return hashOf(null, query);
    }
    const { story, ...rest } = query;
    return story ? hashOf(null, rest) : null;
  }
  return hashOf(place.area ? { part: place.part } : null, query);
}

/**
 * Whether a wire or a use belongs to the place: it ends on it, or it starts in it.
 * @param {{ from: string, to: string, file: string, userFiles?: string[] }} wire
 * @param {{ part: string, area: string | null }} place
 * @param {Set<string>} files the files of the area of the place
 */
export function onPlace(wire, place, files) {
  const inArea = (file) => !place.area || files.has(file);
  return (
    (wire.to === place.part && inArea(wire.file)) ||
    (wire.from === place.part && (!place.area || (wire.userFiles ?? []).some((file) => files.has(file))))
  );
}

const areaId = (part, area) => `${part}/${area}`;

/** Every id of the snapshot. */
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

/** The ids that the wire of `use` ends on: its interface names, or else its file; and the part it comes from. */
function endsOfUse(use, face, place) {
  const offered = new Set((face?.names ?? []).filter((one) => one.file === use.file).map((one) => one.name));
  const taken = use.around || use.noInterface ? [] : (use.names ?? []).filter((name) => offered.has(name));
  const ends = taken.length > 0 ? taken.map((name) => `${use.part}:${name}`) : [use.file];
  return use.user === place.part ? ends : [...ends, `from:${use.user}`];
}

/**
 * What is lit and what dims with `place` in focus; with no place all is lit.
 * @param {object} snapshot the answer of `GET /codebase`
 * @param {string | { part: string, area?: string | null } | null} place
 * @returns {{ lit: Set<string>, dim: Set<string> }}
 */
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

/** The area of the label under `point`, the file under it, or the part. */
function hitPart(part, point) {
  const area = part.areas.find((one) => inside(one.rect, point));
  if (area) {
    const width = Math.min(area.rect.width, area.name.length * AREA_LABEL.char + AREA_LABEL.pad);
    if (inside({ x: area.rect.x, y: area.rect.y, width, height: AREA_LABEL.height + 1 }, point)) {
      return { place: { part: part.name, area: area.name } };
    }
    const file = area.files.find((one) => inside(one.rect, point));
    if (file) {
      return { file: file.path };
    }
  }
  return { place: { part: part.name, area: null } };
}

/**
 * What a click on the world point `point` hits: a place to focus (a pin, an area label, a tag or a part), a file to
 * open, or null.
 * @returns {{ place: { part: string, area: string | null } } | { file: string } | null}
 */
export function hitAt(world, point) {
  const pin = world.pins.find((one) => inside(one.rect, point));
  if (pin) {
    const part = world.parts.find((one) => inside(one.rect, pin.point));
    const area = pin.on === 'part' ? null : part?.areas.find((one) => inside(one.rect, pin.point));
    return part ? { place: { part: part.name, area: area?.name ?? null } } : null;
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

/** `Offers 9 names to 3 parts. 8 of their 18 uses go around the interface.` */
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
