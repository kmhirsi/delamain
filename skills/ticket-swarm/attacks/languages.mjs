import path from 'node:path';

const OPEN =
  'the attack could read your files, start programs and use the network. It gets a folder of its own, a time limit, and none of the passwords in your environment';

const NODE_LOCK =
  'It reads only this project, writes only to a folder of its own, and starts no program. It could use the network, but it cannot see your passwords.';

const LANGUAGES = [
  {
    id: 'node',
    name: 'JavaScript',
    files: /\.(?:[cm]?[jt]s|[jt]sx)$/iu,
    end: '.mjs',
    manifests: ['package.json'],
    libraries: ['fast-check', 'jsverify'],
    seeded: 'a small generator with a seed, such as mulberry32, and a loop that halves the input that broke the rule',
    lock: NODE_LOCK,
    unlocked: 'The programs it starts are not locked in: they could read your files and use the network.',
    place: () => 'delamain-attack.mjs',
    write: () => [
      'It is saved as delamain-attack.mjs in the root of the project, and Node runs it as an ES module. Import the real code by its path from there, such as "./src/login.mjs".',
      'It runs locked in: it reads only the project, writes only under os.tmpdir(), and starts no other program. When the guard cannot be tried without another program, set "programs" to true: the owner is then asked first.',
    ],
  },
  {
    id: 'python',
    name: 'Python',
    files: /\.pyw?$/iu,
    end: '.py',
    manifests: ['pyproject.toml', 'requirements.txt', 'requirements-dev.txt', 'setup.cfg', 'setup.py', 'Pipfile'],
    libraries: ['hypothesis'],
    seeded: 'random.Random(seed) and a loop that shortens the input that broke the rule',
    lock: `Python has no lock: ${OPEN}.`,
    place: () => 'delamain_attack.py',
    write: () => [
      'It is saved as delamain_attack.py in the root of the project and run with python. The root and "src" are on the path, so import the real code as the program does.',
      'With hypothesis: run it through @settings(database=None, deadline=None, max_examples=10**9, suppress_health_check=list(HealthCheck)), and stop at the time limit by returning at once from the test function.',
    ],
  },
  {
    id: 'go',
    name: 'Go',
    files: /\.go$/iu,
    end: '.go',
    manifests: ['go.mod'],
    libraries: ['pgregory.net/rapid', 'github.com/leanovate/gopter'],
    seeded: 'math/rand with rand.New(rand.NewSource(seed)) and a loop that shortens the input that broke the rule',
    lock: `Go has no lock: ${OPEN}.`,
    place: ({ guard }) => path.posix.join(path.posix.dirname(guard), 'delamain_attack_test.go'),
    write: ({ guard }) => [
      `It is saved as delamain_attack_test.go in ${path.posix.dirname(guard)}, in the same package as the guard, so it reaches the names that start with a small letter too.`,
      'It holds one test, func TestDelamainAttack(t *testing.T), and prints with fmt.Println. Call t.Fatal after BROKEN.',
    ],
  },
  {
    id: 'rust',
    name: 'Rust',
    files: /\.rs$/iu,
    end: '.rs',
    manifests: ['Cargo.toml'],
    libraries: ['proptest', 'quickcheck'],
    seeded: 'a small xorshift generator with a seed and a loop that shortens the input that broke the rule',
    lock: `Rust has no lock: ${OPEN}.`,
    place: ({ home }) => path.posix.join(home, 'tests', 'delamain_attack.rs'),
    write: ({ home }) => [
      `It is saved as ${path.posix.join(home, 'tests', 'delamain_attack.rs')} and run by cargo as an integration test. Use the public names of the crate. For a private guard, or a crate with no library, take the file in with #[path = "../src/name.rs"] mod name;`,
      'It holds one test, #[test] fn delamain_attack(), and prints with println!. Panic after BROKEN.',
    ],
  },
  {
    id: 'cpp',
    name: 'C++',
    files: /\.(?:cc|cpp|cxx|hh|hpp|hxx|inl)$/iu,
    end: '.cpp',
    manifests: ['CMakeLists.txt', 'conanfile.txt', 'conanfile.py', 'vcpkg.json', 'meson.build'],
    libraries: ['rapidcheck'],
    seeded: 'std::mt19937_64 with a seed and a loop that shortens the input that broke the rule',
    lock: `C++ has no lock: ${OPEN}.`,
    place: () => 'delamain_attack.cpp',
    write: () => [
      'It is saved as delamain_attack.cpp in the root of the project and compiled alone, as C++20, with the root, "include" and "src" as include folders. Take the real code in with #include, the .cpp file of the guard too, and write a main().',
    ],
  },
  {
    id: 'c',
    name: 'C',
    files: /\.[ch]$/iu,
    end: '.c',
    manifests: ['CMakeLists.txt', 'conanfile.txt', 'conanfile.py', 'vcpkg.json', 'meson.build'],
    libraries: ['theft'],
    seeded: 'a small xorshift generator with a seed and a loop that shortens the input that broke the rule',
    lock: `C has no lock: ${OPEN}.`,
    place: () => 'delamain_attack.c',
    write: () => [
      'It is saved as delamain_attack.c in the root of the project and compiled alone, as C17, with the root, "include" and "src" as include folders. Take the real code in with #include, the .c file of the guard too, and write a main().',
    ],
  },
];

export const languageById = (id) => LANGUAGES.find((one) => one.id === id) ?? null;

const PLUS = /^\s*(?:class|namespace|template|using|public:|private:)\b|\bstd::/mu;

export function languageFor(file, tree) {
  const found = LANGUAGES.find((one) => one.files.test(file)) ?? null;
  return found?.id === 'c' && /\.h$/iu.test(file) && PLUS.test(tree?.textOf(file) ?? '') ? languageById('cpp') : found;
}

function foldersUp(file) {
  const parts = path.posix.dirname(file).split('/');
  const up = parts[0] === '.' ? [] : parts.map((_, at) => parts.slice(0, parts.length - at).join('/'));
  return [...up, '.'];
}

export function homeOf(language, file, tree) {
  const found = foldersUp(file).find((dir) => language.manifests.some((name) => tree.has(path.posix.join(dir, name))));
  return found ?? '.';
}

const escaped = (text) => text.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`);

export function libraryOf(language, file, tree) {
  const texts = foldersUp(file)
    .flatMap((dir) => language.manifests.map((name) => path.posix.join(dir, name)))
    .filter((name) => tree.has(name))
    .map((name) => tree.textOf(name) ?? '');
  return (
    language.libraries.find((name) =>
      texts.some((text) => new RegExp(`(?<![\\w@/-])${escaped(name)}(?![\\w/-])`, 'iu').test(text)),
    ) ?? null
  );
}
