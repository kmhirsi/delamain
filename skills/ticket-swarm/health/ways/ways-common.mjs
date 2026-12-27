export const PATH = /^[/*]/u;
export const FIXED = /^\s*(?:L|[rbu]{1,2})?(?:'[^']*'|"[^"]*"|`[^`$]*`)\s*(?:,|$)/u;
export const SHELL_NAMED =
  /^[^"'`]*["'`](?:[\w/]*\/)?(?:ba|z|da)?sh["'`]|^[^"'`]*["'`](?:cmd|powershell|pwsh)(?:\.exe)?["'`]/u;

export const SAVED_LOGIN = {
  way: 'login',
  text: true,
  test: /(?<!`)['"`][^'"`\s]*(?:\.aws\/credentials|[._]netrc|\.docker\/config\.json|\.ssh\/id_\w+|\.git-credentials|\.pypirc|application_default_credentials(?:\.json)?)['"`](?!`)/gu,
};
