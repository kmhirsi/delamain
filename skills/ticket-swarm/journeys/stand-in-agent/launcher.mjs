// The executable that the journeys put on `CLAUDE_BIN`: the app starts `claude` with no shell, so a script alone
// does not run on Windows. A launcher is a shell script, or on Windows a small program built once with the C# compiler
// that comes with the system; it starts the stand-in agent with the arguments it got.
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const AGENT = path.join(import.meta.dirname, 'agent.mjs');
const CSC = path.join(process.env.WINDIR ?? 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');

const SOURCE = (node, agent) => `using System;
using System.Diagnostics;
using System.Text;
class Launcher {
  // The rules of a command line of Windows: a quote in an argument is escaped, and so are the backslashes before it.
  static string Quote(string arg) {
    var text = new StringBuilder("\\"");
    var slashes = 0;
    foreach (var c in arg) {
      if (c == '\\\\') { slashes++; continue; }
      if (c == '"') { text.Append('\\\\', slashes * 2 + 1); } else { text.Append('\\\\', slashes); }
      slashes = 0;
      text.Append(c);
    }
    text.Append('\\\\', slashes * 2);
    return text.Append('"').ToString();
  }
  static int Main(string[] args) {
    var line = new StringBuilder(Quote(${JSON.stringify(agent)}));
    foreach (var arg in args) { line.Append(' ').Append(Quote(arg)); }
    var start = new ProcessStartInfo(${JSON.stringify(node)}, line.ToString()) { UseShellExecute = false };
    var child = Process.Start(start);
    child.WaitForExit();
    return child.ExitCode;
  }
}
`;

/** The path of a `claude` executable in `dir` that runs the stand-in agent; made when it is not there. */
export function launcherIn(dir) {
  mkdirSync(dir, { recursive: true });
  if (process.platform !== 'win32') {
    const file = path.join(dir, 'claude');
    writeFileSync(file, `#!/bin/sh\nexec "${process.execPath}" "${AGENT}" "$@"\n`);
    chmodSync(file, 0o755);
    return file;
  }
  const file = path.join(dir, 'claude.exe');
  if (!existsSync(file)) {
    const source = path.join(dir, 'launcher.cs');
    writeFileSync(source, SOURCE(process.execPath, AGENT));
    execFileSync(CSC, ['/nologo', `/out:${file}`, source], { stdio: 'pipe' });
  }
  return file;
}
