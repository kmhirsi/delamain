import path from 'node:path';
import { lineIndex } from './files.mjs';

const RULES = [
  [
    /\.kt$/u,
    /@Composable\s*(?:@\w+(?:\([^)]*\))?\s*)*(?:(?:private|internal|public)\s+)?fun\s+([A-Z]\w*)\s*\(/gu,
    'composable',
  ],
  [
    /\.(kt|java)$/u,
    /\bclass\s+(\w+)\b[^{]*?[:\s](?:extends\s+)?(View|ViewGroup|LinearLayout|FrameLayout|ConstraintLayout|RelativeLayout|AppCompatActivity|ComponentActivity|Activity|Fragment|DialogFragment|BottomSheetDialogFragment|RecyclerView\.ViewHolder|RecyclerView\.Adapter)\b/gu,
    'android view',
  ],
  [/\.swift$/u, /\bstruct\s+(\w+)\s*:\s*(?:[\w, ]*\b)?View\b/gu, 'SwiftUI view'],
  [
    /\.swift$/u,
    /\bclass\s+(\w+)\s*:\s*(UI(?:View|ViewController|TableViewCell|CollectionViewCell|Button|Label|NavigationController|TabBarController))\b/gu,
    'UIKit view',
  ],
  [
    /\.cs$/u,
    /\bclass\s+(\w+)\s*:\s*(Form|UserControl|Control|Panel|Window|Page|ContentPage|ContentView|ReactiveUserControl<\w+>|ReactiveWindow<\w+>)\b/gu,
    'C# view',
  ],
  [
    /\.py$/u,
    /\bclass\s+(\w+)\(\s*(?:tk\.|ttk\.|ctk\.|customtkinter\.|tkinter\.)?(Tk|Toplevel|Frame|LabelFrame|Canvas|CTk|CTkFrame|CTkToplevel|CTkScrollableFrame)\b/gu,
    'Tk widget',
  ],
  [
    /\.py$/u,
    /\bclass\s+(\w+)\(\s*(?:QtWidgets\.)?(Q(?:Widget|MainWindow|Dialog|Frame|Label|PushButton))\b/gu,
    'Qt widget',
  ],
  [
    /\.dart$/u,
    /\bclass\s+(\w+)\s+extends\s+(StatelessWidget|StatefulWidget|ConsumerWidget|HookWidget)\b/gu,
    'Flutter widget',
  ],
  [
    /\.(m?[jt]s|cjs|[jt]sx)$/u,
    /\bfunction\s+([A-Z]\w*)\s*\([^)]*\)\s*(?::\s*[\w.<>]+\s*)?\{[^]*?return\s*\(?\s*</gu,
    null,
  ],
];

const WIDGETS =
  /\b(?:tk|ttk|ctk|customtkinter|tkinter)\.(Button|Label|Entry|Text|Frame|Canvas|Listbox|Scrollbar|Checkbutton|Radiobutton|Scale|Spinbox|Combobox|Treeview|Notebook|Progressbar|Menu|Menubutton|PanedWindow|LabelFrame|Toplevel|Message|OptionMenu|CTk\w+)\(/gu;

const CLI_COMMANDS = [
  /\.command\(\s*['"]([\w:-]+)/gu,
  /\badd_parser\(\s*['"]([\w-]+)/gu,
  /@(?:\w+\.)?(?:command|group)\([^)]*\)\s*(?:@[^\n]*\n\s*)*def\s+(\w+)/gu,
  /\bUse:\s*"([\w-]+)/gu,
  /^\s*case\s+'([a-z][\w-]*)'\s*:/gmu,
  /^\s*\[?\s*'([a-z][\w-]+)'\s*,\s*(?:\{|async|\(|\w+\s*\])/gmu,
  /^\s*'([a-z][\w-]+)'\s*:\s*(?:\{|async|\(|\w+\s*,)/gmu,
];

export function partsOf(file, text, surfaces) {
  const lineOf = lineIndex(text);
  const parts = [];
  for (const [test, re, kind] of RULES) {
    if (!kind || !test.test(file)) {
      continue;
    }
    for (const m of text.matchAll(re)) {
      parts.push({ kind, name: m[1], base: m[2] ?? null, file, line: lineOf(m.index) });
    }
  }
  if (/(^|\/)res\/layout[^/]*\/[^/]+\.xml$/u.test(file)) {
    const root = /<([\w.]+)[\s>]/u.exec(text.replace(/<\?xml[^>]*>/u, '').replace(/<!--[\s\S]*?-->/gu, ''));
    parts.push({ kind: 'android layout', name: path.basename(file, '.xml'), base: root?.[1] ?? null, file, line: 1 });
  }
  if (/\.(xaml|axaml)$/u.test(file)) {
    const root = /<([\w:.]+)\b[^>]*\bx:Class\s*=\s*"([\w.]+)"/u.exec(text);
    if (root) {
      parts.push({ kind: 'XAML view', name: root[2].split('.').at(-1), base: root[1], file, line: lineOf(root.index) });
    }
    for (const m of text.matchAll(
      /<Style\b[^>]*?(?:x:Key\s*=\s*"([^"]+)"[^>]*?)?TargetType\s*=\s*"[{]?(?:x:Type\s+)?([\w:.]+)\}?"/gu,
    )) {
      parts.push({ kind: 'XAML style', name: m[1] ?? `${m[2]} (implicit)`, base: m[2], file, line: lineOf(m.index) });
    }
    for (const m of text.matchAll(/<Style\b[^>]*?Selector\s*=\s*"([^"]+)"/gu)) {
      parts.push({ kind: 'XAML style', name: m[1], base: null, file, line: lineOf(m.index) });
    }
  }
  if (surfaces.has('cli') && /(^|\/)(bin|cmd|cli|commands?)\/|(^|\/)(cli|main|__main__)\.\w+$/u.test(file)) {
    const names = new Set();
    for (const re of CLI_COMMANDS) {
      for (const m of text.matchAll(re)) {
        if (!names.has(m[1]) && m[1].length < 30) {
          names.add(m[1]);
          parts.push({ kind: 'CLI command', name: m[1], base: null, file, line: lineOf(m.index) });
        }
      }
    }
  }
  return parts;
}

export function widgetsOf(text) {
  const counts = new Map();
  for (const m of text.matchAll(WIDGETS)) {
    counts.set(m[1], (counts.get(m[1]) ?? 0) + 1);
  }
  return counts;
}

const ASSET = /\.(svg|png|jpe?g|gif|webp|avif|ico|icns|bmp|woff2?|ttf|otf|eot|lottie)$/iu;

export function assetsOf(files) {
  const groups = new Map();
  for (const file of files) {
    if (!ASSET.test(file) && !file.endsWith('.imageset/Contents.json')) {
      continue;
    }
    const ext = path.extname(file).slice(1).toLowerCase();
    const kind = /woff2?|ttf|otf|eot/u.test(ext)
      ? 'font'
      : ext === 'svg'
        ? 'vector'
        : /ico|icns/u.test(ext) || /(^|\/)(mipmap|icons?|favicons?|appicon)/iu.test(file)
          ? 'icon'
          : ext === 'json'
            ? 'image set'
            : 'image';
    const entry = groups.get(kind) ?? { kind, count: 0, sample: [] };
    entry.count += 1;
    if (entry.sample.length < 4) {
      entry.sample.push(file);
    }
    groups.set(kind, entry);
  }
  return [...groups.values()].toSorted((a, b) => b.count - a.count);
}
