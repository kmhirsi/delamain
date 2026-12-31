const onMac = () => /^(?:Mac|iPhone|iPad)/u.test(globalThis.navigator?.platform ?? '');

export const keysOf = (text, mac = onMac()) =>
  mac ? text.replaceAll('Ctrl', 'Cmd').replaceAll('Alt', 'Option') : text;
