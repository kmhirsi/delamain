export const REQUEST_FILE =
  /(?:\.(?:retry-\d+|undo-\d+|jobs-\d+|slots|drain|pause|provider|debug-\d+|cost-\d+-[\w-]+)|^p\d+-landing)\.json$/u;

export function opt(a, name, def) {
  const i = a.indexOf(name);
  return i === -1 ? def : a[i + 1];
}
