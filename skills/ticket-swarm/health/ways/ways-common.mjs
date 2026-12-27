export const PATH = /^[/*]/u;
export const FIXED = /^\s*(?:L|[rbu]{1,2})?(?:'[^']*'|"[^"]*"|`[^`$]*`)\s*(?:,|$)/u;
export const SHELL_NAMED =
  /^[^"'`]*["'`](?:[\w/]*\/)?(?:ba|z|da)?sh["'`]|^[^"'`]*["'`](?:cmd|powershell|pwsh)(?:\.exe)?["'`]/u;
