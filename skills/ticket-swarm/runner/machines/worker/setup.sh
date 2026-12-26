#!/bin/bash
set -euo pipefail
NAME=delamain-worker
PORT=2222
MODE="${1:-start}"
say() { printf '\n==> %s\n' "$*"; }
stop() { printf '\nSTOPPED: %s\n' "$*" >&2; exit 1; }

HOST=linux
case "$(uname -s)" in Darwin) HOST=mac ;; esac
if [ "$HOST" = linux ] && grep -qi microsoft /proc/version; then HOST=wsl; fi

DIR=$(mktemp -d)
trap 'rm -rf "$DIR"' EXIT
PASSWORD="${DELAMAIN_PASSWORD-}"
unset DELAMAIN_PASSWORD

if [ "$HOST" = mac ] && [ -n "${DELAMAIN_SSH:-}" ]; then
  APP=/Applications/Docker.app/Contents/Resources
  export PATH="$PATH:/usr/local/bin:/opt/homebrew/bin:$APP/bin"
  export DOCKER_CONFIG="$DIR/docker" DOCKER_HOST="unix://$HOME/.docker/run/docker.sock"
  mkdir "$DOCKER_CONFIG"
  printf '{"cliPluginsExtraDirs":["%s/cli-plugins"]}' "$APP" > "$DOCKER_CONFIG/config.json"
fi

as_root() { (trap '' PIPE; printf '%s\n' "$PASSWORD" 2>/dev/null || true) | sudo -S -p '' "$@"; }
SUDO=sudo
if [ "$HOST" = mac ] || [ "$(id -u)" = 0 ] || docker info >/dev/null 2>&1; then SUDO=; fi
if [ -n "$SUDO" ] && [ -n "${DELAMAIN_SSH:-}" ] && ! sudo -n true 2>/dev/null; then
  as_root true 2>/dev/null || { echo '==> NEEDS SUDO'; exit 77; }
  SUDO=as_root
fi

case "$HOST" in
  wsl) TS='/mnt/c/Program Files/Tailscale/tailscale.exe' ;;
  mac) TS=/Applications/Tailscale.app/Contents/MacOS/Tailscale; [ -x "$TS" ] || TS=$(command -v tailscale || true) ;;
  *) TS=$(command -v tailscale || true) ;;
esac
startup() { printf '%s/Microsoft/Windows/Start Menu/Programs/Startup/delamain-worker.vbs' "$(wslpath "$(cd /mnt/c && cmd.exe /c 'echo %APPDATA%' 2>/dev/null | tr -d '\r')")"; }

if [ "$MODE" = remove ]; then
  $SUDO docker rm -f $NAME >/dev/null 2>&1 || true
  $SUDO docker volume rm $NAME $NAME-key >/dev/null 2>&1 || true
  $SUDO docker image rm $NAME >/dev/null 2>&1 || true
  if [ "$HOST" != linux ] && [ -x "$TS" ]; then "$TS" serve --tcp $PORT off >/dev/null 2>&1 || true; fi
  if [ "$HOST" = wsl ]; then rm -f "$(startup)"; fi
  say 'Removed. Docker itself was left installed.'
  exit 0
fi
[ "$MODE" = start ] || [ "$MODE" = always ] || stop 'use it with no word, with "always", or with "remove".'

[ -n "$TS" ] && [ -x "$TS" ] || [ -n "${NO_TAILSCALE:-}" ] || stop 'Tailscale was not found on this machine.'

if ! command -v docker >/dev/null; then
  [ "$HOST" != mac ] || stop 'install Docker Desktop first.'
  command -v apt-get >/dev/null || stop 'install Docker first.'
  say 'Installing Docker'
  $SUDO apt-get update -q
  $SUDO env DEBIAN_FRONTEND=noninteractive apt-get install -yq docker.io
fi
if ! $SUDO docker info >/dev/null 2>&1; then
  [ "$HOST" = mac ] || $SUDO service docker start || true
  for _ in $(seq 20); do $SUDO docker info >/dev/null 2>&1 && break; sleep 1; done
fi
if ! $SUDO docker info >/dev/null 2>&1; then
  [ "$HOST" != mac ] || stop 'Docker Desktop is not running.'
  stop 'Docker does not start.'
fi

CORES=$($SUDO docker info --format '{{.NCPU}}')
MEMORY=$($SUDO docker info --format '{{.MemTotal}}' | awk '{print int($1/1048576)}')
CPUS=$CORES
[ "$CORES" -le 4 ] || CPUS=$((CORES - 2))
SPARE=$((MEMORY / 4))
[ "$SPARE" -le 2048 ] || SPARE=2048
LIMIT=$((MEMORY - SPARE))
say "The worker gets $CPUS of $CORES CPU cores and $LIMIT of $MEMORY MB of memory"

cat > "$DIR/Dockerfile" <<'DELAMAIN_EOF'
@@Dockerfile@@
DELAMAIN_EOF
cat > "$DIR/entry.sh" <<'DELAMAIN_EOF'
@@entry.sh@@
DELAMAIN_EOF
cat > "$DIR/packages.sh" <<'DELAMAIN_EOF'
@@packages.sh@@
DELAMAIN_EOF
say 'Building the worker (several minutes the first time)'
$SUDO docker build -t $NAME "$DIR"

AT=127.0.0.1
RESTART=no
if [ "$HOST" = linux ] && [ -z "${NO_TAILSCALE:-}" ]; then AT=$("$TS" ip -4 | head -1); fi
if [ "$HOST" != wsl ] || [ "$MODE" = always ]; then RESTART=unless-stopped; fi
say 'Starting it'
$SUDO docker rm -f $NAME >/dev/null 2>&1 || true
$SUDO docker run -d --name $NAME --init --restart $RESTART --cap-add NET_ADMIN \
  --dns 1.1.1.1 --dns 9.9.9.9 --cpus $CPUS --memory ${LIMIT}m --shm-size 2g --pids-limit 4096 \
  -p "$AT:$PORT:22" -v $NAME:/work -v $NAME-key:/etc/ssh/worker -e WORKER_KEY='@@key@@' $NAME >/dev/null
UP=
for _ in $(seq 20); do
  if $SUDO docker exec $NAME pgrep -x sshd >/dev/null 2>&1; then UP=1; break; fi
  sleep 1
done
[ -n "$UP" ] || { $SUDO docker logs $NAME; stop 'the worker did not start.'; }

[ -z "${NO_TAILSCALE:-}" ] || exit 0
if [ "$HOST" = linux ]; then
  say 'READY. It starts again by itself after a restart. You can close this window.'
  exit 0
fi
if [ "$HOST" = mac ]; then
  "$TS" serve --bg --tcp $PORT "tcp://127.0.0.1:$PORT"
  say 'READY. It runs whenever Docker Desktop runs. You can close this window.'
  exit 0
fi
if [ "$MODE" = always ]; then
  printf 'CreateObject("WScript.Shell").Run "wsl.exe -d %s --exec sleep infinity", 0\r\n' "$WSL_DISTRO_NAME" > "$(startup)"
  "$TS" serve --bg --tcp $PORT "tcp://127.0.0.1:$PORT"
  if [ -n "${DELAMAIN_SSH:-}" ]; then
    TASK="$(wslpath -w "$(startup)")"
    cd /mnt/c
    schtasks.exe /create /f /tn $NAME /sc once /st 00:00 /it /tr "wscript.exe \"$TASK\"" >/dev/null 2>&1 &&
      schtasks.exe /run /tn $NAME >/dev/null 2>&1 ||
      stop 'Windows did not let the worker keep running. Sign in to Windows there and try again.'
    schtasks.exe /delete /f /tn $NAME >/dev/null 2>&1 || true
  else
    (cd /mnt/c && cmd.exe /c start '' wscript.exe "$(wslpath -w "$(startup)")")
  fi
  say 'READY. It starts again by itself when you sign in to Windows. You can close this window.'
  exit 0
fi
say 'READY. Keep this window open: closing it, or Ctrl+C, takes the worker off your network.'
printf 'To start it by itself when you sign in, run the same command with the word: always\n'
rm -rf "$DIR"
"$TS" serve --tcp $PORT "tcp://127.0.0.1:$PORT"
