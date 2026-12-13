# SnappPay relay through the Iran server

SnappPay's ArvanCloud firewall returns 403 to the main server's IP (91.107.254.140), but accepts the
Iran server (94.139.180.232). The API therefore reaches SnappPay through an SSH local forward that
rides the existing Blu reverse tunnel (`127.0.0.1:42292` on the main server -> Iran sshd).

```
oosta-api-1 --TLS(SNI api.snapppay.dev)--> 172.30.0.1:44300 (ssh -L, main server)
   --> reverse tunnel 127.0.0.1:42292 --> Iran sshd (user snapppay-relay) --> api.snapppay.dev:443
```

TLS is end-to-end between the API and SnappPay: the relay only carries encrypted bytes, and the API
verifies the `*.snapppay.dev` certificate against the real hostname (`servername`), so a wrong or
hijacked forward fails the TLS check instead of receiving credentials.

## Pieces

| Where | What |
|---|---|
| main server | system user `oosta-snapppay-relay`, key `/etc/oosta-snapppay-relay/id_ed25519` (0600), `known_hosts` copied from `/etc/oosta-blu-qa-poll/known_hosts` |
| main server | `oosta-snapppay-relay.service` (this folder) in `/etc/systemd/system`, enabled |
| main server | `ufw allow proto tcp from 172.30.0.0/24 to 172.30.0.1 port 44300` |
| main server | `SNAPPPAY_CONNECT_ADDRESS=172.30.0.1:44300` in `/opt/oostaAI/shared/.env.production` |
| Iran server | system user `snapppay-relay` (nologin), `~/.ssh/authorized_keys`: `restrict,port-forwarding,permitopen="api.snapppay.dev:443",from="127.0.0.1,::1",command="/usr/sbin/nologin" ssh-ed25519 …` |

The Iran key can open no shell and forward to no other host (`administratively prohibited`).

## Production host

`permitopen` and the unit's `-L` target name `api.snapppay.dev` only. When SnappPay gives the
production base URL, add its `host:443` to `permitopen`, change the `-L` target (or add a second
forward/port) and update `SNAPPPAY_BASE_URL`. Until then a production base URL fails the certificate
check (fails closed). Also give SnappPay the Iran server's IP for whitelisting.

## Operations

- Status: `systemctl status oosta-snapppay-relay`, `journalctl -u oosta-snapppay-relay`.
- The relay depends on the Blu reverse tunnel. If the Iran server or that tunnel is down, SnappPay
  calls fail with `PAYMENT_GATEWAY_ERROR` (network); timeout recovery keeps orders pending.
- Disable: remove `SNAPPPAY_CONNECT_ADDRESS` from `.env.production`, recreate the `api` container,
  then `systemctl disable --now oosta-snapppay-relay`.
