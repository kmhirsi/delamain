let write = () => {};
let rect = () => null;

export function onPetPrompt(act) {
  write = act;
}

export const petPrompt = (text, brief = null, opts = {}) => write(String(text ?? ''), brief, opts);

export function onPetRect(read) {
  rect = read;
}

export const petRect = () => rect();
