#!/bin/bash
set -euo pipefail

FILTER=iptables
iptables -L OUTPUT -n >/dev/null 2>&1 || FILTER=iptables-legacy
$FILTER -F OUTPUT
$FILTER -A OUTPUT -o lo -j ACCEPT
$FILTER -A OUTPUT -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
for net in 100.64.0.0/10 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 169.254.0.0/16; do
  $FILTER -A OUTPUT -d "$net" -j DROP
done
if [ -s /proc/net/if_inet6 ]; then
  "${FILTER/ip/ip6}" -F OUTPUT
  "${FILTER/ip/ip6}" -A OUTPUT -o lo -j ACCEPT
  "${FILTER/ip/ip6}" -P OUTPUT DROP
fi

mkdir -p /home/worker/.ssh
[ -f /etc/ssh/worker/host ] || ssh-keygen -q -t ed25519 -N '' -f /etc/ssh/worker/host
printf '%s\n' "$WORKER_KEY" > /home/worker/.ssh/authorized_keys
chown worker /work
chown -R worker /home/worker/.ssh
chmod 700 /home/worker/.ssh
chmod 600 /home/worker/.ssh/authorized_keys
exec /usr/sbin/sshd -D -e
