export const logoFile = (file) => `/v2/views/codebase/logos/${file}.svg`;

export const INK_LOGOS = new Set(['apple', 'rust']);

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

export const targetPicture = (value) => TARGETS.find(([pattern]) => pattern.test(value))?.[1] ?? null;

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
