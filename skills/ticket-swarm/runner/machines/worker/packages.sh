#!/bin/bash
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive PATH=/usr/sbin:/usr/bin:/sbin:/bin
MISSING=()
for name in "$@"; do
  [[ "$name" =~ ^[a-z0-9][a-z0-9+.-]*[a-z0-9+]$ ]] || { echo "bad package name: $name" >&2; exit 2; }
  [ "$(dpkg-query -W -f '${db:Status-Status}' "$name" 2>/dev/null)" = installed ] || MISSING+=("$name")
done
[ ${#MISSING[@]} -gt 0 ] || exit 0
exec 9>/run/worker-packages.lock
flock 9
apt-get update -q
apt-get install -yq --no-install-recommends -- "${MISSING[@]}"
