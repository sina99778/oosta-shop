#!/bin/sh
# Docker publishes container ports through its own iptables chains, bypassing ufw.
# Drop new connections from the public interface to Docker-published ports that must
# stay internal (they are reached through nginx on 127.0.0.1). Idempotent.
set -eu
IFACE="${OOSTA_PUBLIC_IFACE:-eth0}"
PORTS="${OOSTA_GUARDED_PORTS:-8000}"
for ipt in iptables ip6tables; do
  $ipt -nL DOCKER-USER >/dev/null 2>&1 || $ipt -N DOCKER-USER
  for port in $PORTS; do
    rule="-i $IFACE -p tcp -m conntrack --ctorigdstport $port --ctstate NEW -j DROP"
    # shellcheck disable=SC2086
    $ipt -C DOCKER-USER $rule 2>/dev/null || $ipt -I DOCKER-USER $rule
  done
done
