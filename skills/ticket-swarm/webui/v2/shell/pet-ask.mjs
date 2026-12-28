let write = () => {};
let rect = () => null;
let open = () => {};
let shown = () => false;

export function onPetPrompt(act) {
  write = act;
}

export const petPrompt = (text, brief = null, opts = {}) => write(String(text ?? ''), brief, opts);

export function onPetRect(read) {
  rect = read;
}

export const petRect = () => rect();

export function onPetOpen(act, shows) {
  open = act;
  shown = shows;
}

export const petOpen = (id) => open(id);

export const petShows = (id) => shown(id);
