// The pictures of the passport: the logo of each language and of each platform it names, and the icon of each kind
// of device or chip. Pure: no DOM. A logo is a devicon file of `views/codebase/logos/` (its README), never redrawn.

/** The address of the logo file `file` (no extension) on the Web UI server. */
export const logoFile = (file) => `/v2/views/codebase/logos/${file}.svg`;

/** The logos drawn in black alone: the passport draws them in the colour of the text, so they show on a dark page. */
export const INK_LOGOS = new Set(['apple', 'rust']);

/** The logo of each language the passport names (`webui-passport.mjs`), by its name. */
export const LANGUAGE_LOGOS = {
  JavaScript: 'javascript',
  TypeScript: 'typescript',
  Python: 'python',
  Go: 'go',
  Rust: 'rust',
  C: 'c',
  'C++': 'cplusplus',
  'C#': 'csharp',
  Java: 'java',
  Kotlin: 'kotlin',
  Swift: 'swift',
  'Objective-C': 'objectivec',
  Ruby: 'ruby',
  PHP: 'php',
  Dart: 'dart',
  Scala: 'scala',
  Shell: 'bash',
  PowerShell: 'powershell',
  HTML: 'html5',
  CSS: 'css3',
  Vue: 'vuejs',
  Svelte: 'svelte',
  Lua: 'lua',
  Zig: 'zig',
  Elixir: 'elixir',
  Haskell: 'haskell',
};

/**
 * The picture of each target value, by the start of its words (a value may carry a version: `Node.js >=20`): a logo
 * file, or an icon of `shell/dom.mjs` for a kind of device, chip or command. First match wins.
 */
const TARGETS = [
  [/^Node\.js\b/u, { logo: 'nodejs' }],
  [/^Python\b/u, { logo: 'python' }],
  [/^Go\b/u, { logo: 'go' }],
  [/^Rust\b/u, { logo: 'rust' }],
  [/^Flutter\b/u, { logo: 'flutter' }],
  [/^Dart\b/u, { logo: 'dart' }],
  [/^JVM\b/u, { logo: 'java' }],
  [/^npm\b/u, { logo: 'npm' }],
  [/^Container\b/u, { logo: 'docker' }],
  [/^Linux\b/u, { logo: 'linux' }],
  [/^Windows\b/u, { logo: 'windows11' }],
  [/^(?:macOS|iOS|iPhone)\b/u, { logo: 'apple' }],
  [/^Android\b/u, { logo: 'android' }],
  [/^WebAssembly\b/u, { logo: 'wasm' }],
  [/^Phone\b/u, { icon: 'phone' }],
  [/^Desktop\b/u, { icon: 'desktop' }],
  [/^Browser\b/u, { icon: 'browser' }],
  [/^(?:Terminal|Command)\b/u, { icon: 'terminal' }],
  [/^Server\b/u, { icon: 'server' }],
  [/^(?:Microcontroller|The machine itself|Kernel|Native|x86|ARM|RISC-V|POWER|s390x|Any CPU)/u, { icon: 'chip' }],
];

/** The picture of a target value: `{ logo }` (a file of `logos/`), `{ icon }` (a shell icon), or null with none. */
export const targetPicture = (value) => TARGETS.find(([pattern]) => pattern.test(value))?.[1] ?? null;

/** The logo files of the platforms the passport draws, for the Assets view: each once, with what it stands for. */
export const PLATFORM_LOGOS = [
  { file: 'linux', name: 'Linux' },
  { file: 'windows11', name: 'Windows' },
  { file: 'apple', name: 'macOS and iOS' },
  { file: 'android', name: 'Android' },
  { file: 'nodejs', name: 'Node.js' },
  { file: 'flutter', name: 'Flutter' },
  { file: 'npm', name: 'npm' },
  { file: 'docker', name: 'Container' },
  { file: 'wasm', name: 'WebAssembly' },
];
