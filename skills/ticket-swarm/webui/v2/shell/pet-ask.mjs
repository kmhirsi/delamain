let write = () => {};
let rect = () => null;

export function onPetPrompt(act) {
  write = act;
}

export const petPrompt = (text) => write(String(text ?? ''));

export function onPetRect(read) {
  rect = read;
}

export const petRect = () => rect();
