#!/bin/bash
# Run a command in a network namespace that has loopback only. Stops if any setup step fails.
exec unshare -rn bash -c '
set -e
python3 -I -c "
import socket,fcntl,struct
s=socket.socket(); fcntl.ioctl(s,0x8914,struct.pack(\"16sh\",b\"lo\",0x1|0x40))"
if [ "$(tail -n +3 /proc/net/dev | cut -d: -f1 | tr -d " ")" != lo ]; then echo "MORE THAN LOOPBACK, STOP"; exit 90; fi
if curl -s -m 5 https://api.cloudflare.com >/dev/null 2>&1; then echo "OUTSIDE NETWORK REACHABLE, STOP"; exit 90; fi
if curl --noproxy "*" -sk -m 5 https://1.1.1.1 >/dev/null 2>&1; then echo "OUTSIDE NETWORK REACHABLE, STOP"; exit 90; fi
exec "$@"' _ "$@"
