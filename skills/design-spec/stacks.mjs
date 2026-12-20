import path from 'node:path';

export const SURFACES = {
  web: { label: 'Web (CSS and markup)', read: true },
  tailwind: { label: 'Tailwind CSS', read: true },
  canvas: { label: 'Canvas or WebGL drawing', read: true },
  android: { label: 'Android views (XML resources)', read: true },
  compose: { label: 'Jetpack Compose', read: true },
  swiftui: { label: 'SwiftUI', read: true },
  uikit: { label: 'UIKit', read: true },
  xaml: { label: 'XAML (WPF, WinUI, MAUI, Avalonia)', read: true },
  winforms: { label: 'Windows Forms', read: true },
  tk: { label: 'Tk (tkinter)', read: true },
  qt: { label: 'Qt (PyQt, PySide, QSS)', read: true },
  flutter: { label: 'Flutter', read: true },
  cli: { label: 'Command line output', read: true },
  tui: { label: 'Terminal UI', read: true },
  unity: { label: 'Unity UI', read: false },
  pygame: { label: 'pygame', read: false },
  wx: { label: 'wxPython', read: false },
  kivy: { label: 'Kivy', read: false },
  gtk: { label: 'GTK', read: false },
  imgui: { label: 'Dear ImGui', read: false },
  godot: { label: 'Godot scenes', read: false },
};

const BY_NAME = [
  [/(^|\/)tailwind\.config\.[cm]?[jt]s$/u, 'tailwind'],
  [/(^|\/)AndroidManifest\.xml$/u, 'android'],
  [/(^|\/)res\/(layout|values|drawable)[^/]*\/[^/]+\.xml$/u, 'android'],
  [/\.(xaml|axaml)$/u, 'xaml'],
  [/\.qss$/u, 'qt'],
  [/\.colorset\/Contents\.json$/u, 'swiftui'],
  [/\.(tscn|tres)$/u, 'godot'],
  [/(^|\/)pubspec\.yaml$/u, 'flutter'],
  [/\.(css|scss|sass|less|styl|pcss|html?|vue|svelte|astro)$/u, 'web'],
];

const BY_TEXT = [
  [/\.(jsx|tsx)$/u, /\breturn\s*\(?\s*<|<\/?[A-Za-z][\w.]*[\s>/]/u, 'web'],
  [
    /\.(m?[jt]s|cjs|[jt]sx)$/u,
    /@tailwind\b|@import\s+["']tailwindcss|\b(bg|text|border)-(slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}\b/u,
    'tailwind',
  ],
  [
    /\.(m?[jt]s|cjs|[jt]sx|vue|svelte|html?)$/u,
    /getContext\(\s*['"](2d|webgl2?)['"]|\b(PIXI|Phaser|THREE)\.|from\s+['"](pixi\.js|phaser|three)['"]/u,
    'canvas',
  ],
  [/\.(m?[jt]s|cjs|[jt]sx)$/u, /\b(document\.createElement|innerHTML|insertAdjacentHTML|\.classList\.)\b/u, 'web'],
  [/\.css$/u, /@tailwind\b|@import\s+["']tailwindcss/u, 'tailwind'],
  [/\.kt$/u, /@Composable\b/u, 'compose'],
  [/\.(kt|java)$/u, /\bimport\s+android\.(view|widget|graphics)\b/u, 'android'],
  [/\.swift$/u, /\bimport\s+SwiftUI\b/u, 'swiftui'],
  [/\.swift$/u, /\bimport\s+UIKit\b/u, 'uikit'],
  [/\.cs$/u, /\bSystem\.Windows\.Forms\b/u, 'winforms'],
  [
    /\.cs$/u,
    /\busing\s+(System\.Windows(\.Media|\.Controls)?|Microsoft\.UI\.Xaml|Avalonia|Microsoft\.Maui)\b/u,
    'xaml',
  ],
  [/\.cs$/u, /\busing\s+UnityEngine\b/u, 'unity'],
  [
    /\.py$/u,
    /\b(import\s+tkinter|from\s+tkinter|import\s+customtkinter|from\s+tkinter\.ttk|import\s+ttkbootstrap)\b/u,
    'tk',
  ],
  [/\.py$/u, /\b(PyQt[56]|PySide[26])\b/u, 'qt'],
  [/\.py$/u, /\bimport\s+pygame\b/u, 'pygame'],
  [/\.py$/u, /\bimport\s+wx\b/u, 'wx'],
  [/\.py$/u, /\bimport\s+kivy\b|\bfrom\s+kivy\b/u, 'kivy'],
  [/\.py$/u, /\bgi\.require_version\(\s*['"]Gtk/u, 'gtk'],
  [/\.(py|cpp|cc|h|hpp|rs)$/u, /\bimgui\b|\bImGui::/u, 'imgui'],
  [/\.dart$/u, /package:flutter\//u, 'flutter'],
  [/\.py$/u, /\b(from\s+textual|import\s+textual|import\s+curses|from\s+prompt_toolkit)\b/u, 'tui'],
  [/\.go$/u, /charmbracelet\/(bubbletea|lipgloss)|rivo\/tview|[\w-]+\/tcell\b/u, 'tui'],
  [/\.rs$/u, /\b(ratatui|tui|cursive)::/u, 'tui'],
  [/\.(m?[jt]s|cjs|[jt]sx)$/u, /from\s+['"](ink|blessed|neo-blessed)['"]|require\(['"](ink|blessed)['"]\)/u, 'tui'],
];

export const CLI_MARKERS = [
  [
    /\.(m?[jt]s|cjs|[jt]sx)$/u,
    /from\s+['"](chalk|kleur|picocolors|colorette|ansi-colors|kolorist|cli-color|ora|boxen|cli-table3)['"]|require\(\s*['"](chalk|kleur|picocolors|colorette|ansi-colors)['"]\)|\bstyleText\(|\\(x1b|u001b|033)\[[\d;]*m/u,
  ],
  [
    /\.py$/u,
    /\b(from\s+rich|import\s+rich|click\.(style|secho)|import\s+colorama|from\s+colorama|from\s+termcolor|import\s+typer)\b|\\(x1b|033|u001b)\[[\d;]*m/u,
  ],
  [/\.go$/u, /fatih\/color|charmbracelet\/lipgloss|gookit\/color|\\x1b\[[\d;]*m|\\033\[[\d;]*m/u],
  [
    /\.rs$/u,
    /\b(colored|owo_colors|console|yansi|termcolor|ansi_term|nu_ansi_term|anstyle)::|\\x1b\[[\d;]*m|\\u\{1b\}\[/u,
  ],
  [/\.(cs)$/u, /\bConsole\.(ForegroundColor|BackgroundColor)\b|\bSpectre\.Console\b|AnsiConsole\./u],
  [/\.(sh|bash|zsh|ps1)$/u, /\\(e|033|x1b)\[[\d;]*m|tput\s+setaf|Write-Host\s+.*-ForegroundColor/u],
  [/\.(java|kt)$/u, /\\u001[bB]\[[\d;]*m|org\.fusesource\.jansi|com\.github\.ajalt\.mordant/u],
  [/\.(cpp|cc|c|h|hpp)$/u, /\\(033|x1b|e)\[[\d;]*m|fmt::(fg|bg|emphasis)|termcolor::/u],
];

const CLI_ENTRY = [
  /(^|\/)bin\/[^/]+$/u,
  /(^|\/)(cli|main|__main__|cmd)\.(m?[jt]s|py|go|rs)$/u,
  /(^|\/)cmd\/[^/]+\/main\.go$/u,
  /(^|\/)src\/(bin\/[^/]+(\/main)?|main)\.rs$/u,
];

const TEXTY =
  /\.(m?[jt]s|cjs|[jt]sx|vue|svelte|astro|html?|css|scss|sass|less|styl|pcss|kt|java|swift|cs|xaml|axaml|py|dart|go|rs|qss|sh|bash|zsh|ps1|cpp|cc|c|h|hpp|xml)$/u;

export const isTexty = (file) => TEXTY.test(file);

export function detectStacks(files, read) {
  const found = new Map();
  const add = (surface, file) => {
    const entry = found.get(surface) ?? { surface, files: new Set() };
    entry.files.add(file);
    found.set(surface, entry);
  };
  const cliFiles = new Set();
  for (const file of files) {
    for (const [test, surface] of BY_NAME) {
      if (test.test(file)) {
        add(surface, file);
      }
    }
    if (!TEXTY.test(file)) {
      continue;
    }
    const text = read(file);
    if (text === null) {
      continue;
    }
    for (const [test, marker, surface] of BY_TEXT) {
      if (test.test(file) && marker.test(text)) {
        add(surface, file);
      }
    }
    for (const [test, marker] of CLI_MARKERS) {
      if (test.test(file) && marker.test(text)) {
        cliFiles.add(file);
        add('cli', file);
      }
    }
    if (
      CLI_ENTRY.some((re) => re.test(file)) &&
      /\b(process\.argv|sys\.argv|argparse|commander|yargs|clap::|cobra|flag\.Parse|os\.Args|click\.(command|group)|typer\.Typer|parseArgs)\b/u.test(
        text,
      )
    ) {
      add('cli', file);
    }
  }
  const web = found.get('web');
  if (web) {
    const real = [...web.files].filter(
      (file) => !/(^|\/)(docs?|coverage|reports?)\//u.test(file) || /\.(css|scss)$/u.test(file),
    );
    if (real.length === 0) {
      found.delete('web');
    }
  }
  return [...found.values()]
    .map(({ surface, files: set }) => ({
      surface,
      label: SURFACES[surface]?.label ?? surface,
      read: SURFACES[surface]?.read ?? false,
      files: set.size,
      sample: [...set].toSorted().slice(0, 5),
      folders: topFolders([...set]),
      paths: [...set],
    }))
    .toSorted((a, b) => b.files - a.files);
}

function topFolders(files) {
  const counts = new Map();
  for (const file of files) {
    const dir = path.posix.dirname(file);
    const key = dir.split('/').slice(0, 2).join('/');
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts]
    .toSorted((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([folder, count]) => ({ folder, count }));
}
