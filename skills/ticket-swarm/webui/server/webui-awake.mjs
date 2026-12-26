const SYSTEM_AWAKE = 2_147_483_649;

const windowsScript = (pid) =>
  [
    "$ErrorActionPreference = 'Stop'",
    `$power = Add-Type -Name Power -Namespace Delamain -PassThru -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint flags);'`,
    `if (-not $power::SetThreadExecutionState([uint32]${SYSTEM_AWAKE})) { exit 1 }`,
    `Wait-Process -Id ${pid}`,
  ].join('; ');

const COMMANDS = {
  win32: (pid) => ({
    file: 'powershell.exe',
    args: ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', windowsScript(pid)],
  }),
  darwin: (pid) => ({ file: 'caffeinate', args: ['-i', '-w', String(pid)] }),
  linux: (pid) => ({
    file: 'systemd-inhibit',
    args: ['--what=idle', '--who=Delamain', '--why=Remote control is on', 'tail', `--pid=${pid}`, '-f', '/dev/null'],
  }),
};

export function awakeCommand({ platform, pid }) {
  return Object.hasOwn(COMMANDS, platform) ? COMMANDS[platform](pid) : null;
}

export function keepAwake({ platform, pid, spawn }) {
  let child = null;
  let error = null;

  const lost = (ended, reason) => {
    if (child !== ended) return;
    child = null;
    error = reason;
  };

  const start = ({ file, args }) => {
    try {
      const started = spawn(file, args, { stdio: 'ignore', windowsHide: true });
      child = started;
      started.on('error', (failed) => lost(started, `${file} did not start: ${failed.message}`));
      started.on('exit', (code, signal) => lost(started, `${file} ended early (${signal ?? `code ${code}`})`));
      started.unref?.();
    } catch (failed) {
      child = null;
      error = `${file} did not start: ${failed.message}`;
    }
  };

  return {
    hold() {
      if (child || error) return;
      const command = awakeCommand({ platform, pid });
      if (command) start(command);
      else error = 'Delamain cannot keep this system awake';
    },
    release() {
      const held = child;
      child = null;
      error = null;
      held?.kill();
    },
    state: () => ({ held: child !== null, error }),
  };
}
