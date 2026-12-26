import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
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

function moveIntoPlace(draft, file) {
  try {
    renameSync(draft, file);
  } catch (error) {
    rmSync(draft, { force: true });
    if (!existsSync(file)) {
      throw error;
    }
  }
  return file;
}

export function launcherIn(base) {
  const dir = path.join(base, createHash('sha1').update(AGENT).digest('hex').slice(0, 8));
  mkdirSync(dir, { recursive: true });
  if (process.platform !== 'win32') {
    const draft = path.join(dir, `claude-${process.pid}`);
    writeFileSync(draft, `#!/bin/sh\nexec "${process.execPath}" "${AGENT}" "$@"\n`);
    chmodSync(draft, 0o755);
    return moveIntoPlace(draft, path.join(dir, 'claude'));
  }
  const file = path.join(dir, 'claude.exe');
  if (existsSync(file)) {
    return file;
  }
  const source = path.join(dir, `launcher-${process.pid}.cs`);
  const draft = path.join(dir, `claude-${process.pid}.exe`);
  writeFileSync(source, SOURCE(process.execPath, AGENT));
  execFileSync(CSC, ['/nologo', `/out:${draft}`, source], { stdio: 'pipe' });
  rmSync(source, { force: true });
  return moveIntoPlace(draft, file);
}
