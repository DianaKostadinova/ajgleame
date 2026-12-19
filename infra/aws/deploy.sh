#!/usr/bin/env bash
# Put AJgleame on the GPU box and give it a public link. Safe to run again after any change.
#
#   bash infra/aws/deploy.sh [--new-tunnel]
#
# 1. dubbing-studio code -> /opt/dub/code       (D:/dubbing-studio/infra/aws/box.sh push code)
# 2. server/ site/ voices/ extension/dist/ (built here) -> /opt/aj
# 3. restarts the server: system service aj-server (restarts itself on a crash and at boot),
#    uvicorn on 127.0.0.1:8000 (only the tunnel reaches it), real models
# 4. Cloudflare quick tunnel -> https://<random>.trycloudflare.com. A tunnel that is already
#    running is kept, so the link people have keeps working; --new-tunnel starts a fresh one.
# 5. extension.zip with config.json {"server": <link>, "key": <demo key>} at <link>/extension.zip
# 6. prints <link>/?key=<demo key>, ready to share
#
# The box must be running (bash D:/dubbing-studio/infra/aws/box.sh start). This script never
# starts, stops or changes the machine itself, and opens no port: the tunnel dials out.
# Demo key: $AJ_KEY if set, else the one already on the box, else a new random one.
set -euo pipefail
cd "$(dirname "$0")/../.."

STUDIO="${DUB_STUDIO:-D:/dubbing-studio}"
KEY_FILE="${DUB_SSH_KEY:-$HOME/.ssh/dubbing-studio.pem}"
NEW_TUNNEL=0
[ "${1:-}" = --new-tunnel ] && NEW_TUNNEL=1

die() { echo "error: $*" >&2; exit 1; }
[ -f "$STUDIO/infra/aws/box.sh" ] || die "dubbing-studio not found at $STUDIO (set DUB_STUDIO)"
[ -f "$KEY_FILE" ] || die "SSH key $KEY_FILE missing"

echo "== box"
STATUS=$(bash "$STUDIO/infra/aws/box.sh" status)
read -r ID _ STATE IP _ < <(echo "$STATUS" | grep -E '^i-' | head -1) || true
[ -n "${ID:-}" ] || die "no box: $STATUS"
[ "$STATE" = running ] || die "box $ID is $STATE; start it first: bash $STUDIO/infra/aws/box.sh start"
echo "$ID at $IP"

box() {
  ssh -i "$KEY_FILE" -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile="$STUDIO/out/box_known_hosts" \
    -o ConnectTimeout=15 -o ServerAliveInterval=30 "ubuntu@$IP" "$@"
}

echo "== dubbing-studio code"
bash "$STUDIO/infra/aws/box.sh" push code

# Restart only when the server's code changed (its .py files, or the dubbing-studio code it imports):
# a restart reloads the models for ~3.5 minutes. Data it reads per session (server/fixed/,
# server/speakers/), the website, voices and the extension go live without one. --restart forces it.
CODE_HASH=$( { find server -name '*.py' -not -path '*/__pycache__/*' | sort | xargs cat; git -C "$STUDIO" rev-parse HEAD; } | sha256sum | cut -c1-16)
RESTART=1
if [ "${FORCE_RESTART:-}" != 1 ] && [ "$(box 'cat /opt/aj/server.hash 2>/dev/null; systemctl is-active aj-server 2>/dev/null' | tr -s '[:space:]' ' ')" = "$CODE_HASH active " ]; then
  RESTART=0
fi

echo "== AJgleame files"
parts=()
for d in server site voices; do [ -d "$d" ] && parts+=("$d"); done
# The extension is TypeScript: only its built folder goes to the machine.
(cd extension && { [ -d node_modules ] || npm ci --no-fund --no-audit; } && npm run --silent typecheck && npm run --silent build) \
  || die "the extension does not build"
parts+=(extension/dist)
box "sudo mkdir -p /opt/aj && sudo chown ubuntu:ubuntu /opt/aj && rm -rf /opt/aj/.incoming && mkdir /opt/aj/.incoming"
tar --force-local -cz --exclude=__pycache__ --exclude='*.pyc' --exclude=extension/dist/config.json "${parts[@]}" \
  | box "tar xz -C /opt/aj/.incoming && cd /opt/aj && for d in server site voices extension; do rm -rf \$d; [ -d .incoming/\$d ] && mv .incoming/\$d \$d; done; rm -rf .incoming"

KEY="${AJ_KEY:-$(box 'cat /opt/aj/key 2>/dev/null' || true)}"
[ -n "$KEY" ] || KEY=$(head -c 18 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | cut -c1-20)
printf '%s' "$KEY" | box "umask 077; cat > /opt/aj/key"

echo "== server"
box "RESTART=$RESTART CODE_HASH=$CODE_HASH bash -s" <<'EOF'
set -e
cd /opt/aj
# Smaller boxes (g6.xlarge: 16 GB RAM) cannot map the translator's 17 GB weights file without swap
if [ "$(awk '/MemTotal/ {print int($2/1048576)}' /proc/meminfo)" -lt 40 ] && ! swapon --show | grep -q .; then
  [ -f /swapfile ] || { sudo fallocate -l 32G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile >/dev/null; }
  sudo swapon /swapfile && echo "swap: 32 GB on"
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
fi
/opt/pytorch/bin/python -c "import fastapi, uvicorn" 2>/dev/null || sudo /opt/pytorch/bin/pip install -q fastapi uvicorn
mkdir -p /opt/aj/cache
# Settings for the service; the demo key stays readable by ubuntu (and root) only
umask 077
cat > /opt/aj/server.env <<ENV
AJ_KEY=$(cat /opt/aj/key)
PYTHONPATH=/opt/aj:/opt/dub/code
HF_HOME=/opt/dub/hf
DUB_MODEL_DIR=/opt/dub/models
HF_HUB_ENABLE_HF_TRANSFER=1
AJ_CACHE=/opt/aj/cache
AJ_EXTENSION_ZIP=/opt/aj/extension.zip
# peft (for the take check's Whisper adapter) imports TransformerEngine, which cannot find cuDNN
# once the other models are loaded unless its folder is on the library path
LD_LIBRARY_PATH=$(ls -d /opt/pytorch/lib/python3*/site-packages/nvidia/cudnn/lib | head -1)
ENV
umask 022
# Read the model weights once, start to end, while the server loads them: with less RAM than the
# 17 GB translator file, the loader's scattered reads crawl at ~6 MB/s; this runs at disk speed
cat > /opt/aj/prefetch.sh <<'SH'
#!/bin/sh
for f in /opt/dub/hf/hub/models--*/snapshots/*/*.safetensors; do dd if="$f" of=/dev/null bs=16M 2>/dev/null; done
SH
chmod +x /opt/aj/prefetch.sh
# A system service: restarts the server within seconds if it crashes, and starts it at boot
sudo tee /etc/systemd/system/aj-server.service >/dev/null <<'UNIT'
[Unit]
Description=AJgleame server (uvicorn on 127.0.0.1:8000)
After=network-online.target
Wants=network-online.target
[Service]
User=ubuntu
WorkingDirectory=/opt/aj
EnvironmentFile=/opt/aj/server.env
ExecStartPre=/bin/sh -c '/opt/aj/prefetch.sh > /dev/null 2>&1 &'
ExecStart=/opt/pytorch/bin/python -m uvicorn server.app:app --host 127.0.0.1 --port 8000
StandardOutput=append:/opt/aj/server.log
StandardError=append:/opt/aj/server.log
Restart=always
RestartSec=5
[Install]
WantedBy=multi-user.target
UNIT
sudo systemctl daemon-reload
sudo systemctl enable aj-server >/dev/null 2>&1
if [ "$RESTART" = 0 ]; then
  echo "server code unchanged: no restart, the models stay loaded"
  curl -sf localhost:8000/health; echo
  exit 0
fi
sudo systemctl stop aj-server 2>/dev/null || true
pkill -f 'uvicorn server.app:app' 2>/dev/null || true   # one started by hand or an older deploy
for _ in $(seq 1 20); do pgrep -f 'uvicorn server.app:app' >/dev/null || break; sleep 1; done
pkill -9 -f 'uvicorn server.app:app' 2>/dev/null || true
sudo systemctl start aj-server
for _ in $(seq 1 60); do curl -sf localhost:8000/health >/dev/null && break; sleep 2; done
curl -sf localhost:8000/health || { echo "server did not start:"; tail -n 40 /opt/aj/server.log; exit 1; }
echo "$CODE_HASH" > /opt/aj/server.hash
echo
EOF

echo "== tunnel"
LINK=$(box "NEW=$NEW_TUNNEL bash -s" <<'EOF'
set -e
if ! command -v cloudflared >/dev/null; then
  curl -sSfL -o /tmp/cloudflared.deb \
    https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64.deb >&2
  sudo dpkg -i /tmp/cloudflared.deb >/dev/null && rm /tmp/cloudflared.deb
fi
link() { grep -ao 'https://[a-z0-9-]*\.trycloudflare\.com' /opt/aj/tunnel.log 2>/dev/null | tail -1; }
if [ "$NEW" = 1 ] || ! pgrep -f 'cloudflared tunnel' >/dev/null || [ -z "$(link)" ]; then
  pkill -f 'cloudflared tunnel' 2>/dev/null || true
  sleep 1
  : > /opt/aj/tunnel.log
  nohup cloudflared tunnel --no-autoupdate --url http://localhost:8000 > /opt/aj/tunnel.log 2>&1 < /dev/null &
  for _ in $(seq 1 45); do [ -n "$(link)" ] && break; sleep 1; done
  echo "new tunnel" >&2
else
  echo "tunnel already running, keeping its link" >&2
fi
[ -n "$(link)" ] || { tail -n 20 /opt/aj/tunnel.log >&2; exit 1; }
link
EOF
)
[ -n "$LINK" ] || die "no tunnel link"
echo "$LINK"

echo "== extension.zip"
box "LINK='$LINK' bash -s" <<'EOF'
set -e
cd /opt/aj
if [ ! -d extension/dist ]; then echo "skipped: no extension/dist"; exit 0; fi
/opt/pytorch/bin/python - <<'PY'
import json, os, pathlib, zipfile
src = pathlib.Path("/opt/aj/extension/dist")
config = json.dumps({"server": os.environ["LINK"], "key": pathlib.Path("/opt/aj/key").read_text().strip()}, indent=2)
tmp = pathlib.Path("/opt/aj/extension.zip.tmp")
with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as z:
    for f in sorted(src.rglob("*")):
        # files at the root of the zip: Windows "Extract all" then gives a folder with manifest.json
        # in it, the one Chrome's Load unpacked wants (not a folder inside a folder)
        rel = f.relative_to(src).as_posix()
        if f.is_file() and rel != "config.json" and "__pycache__" not in f.parts:
            z.write(f, rel)
    z.writestr("config.json", config)
tmp.replace("/opt/aj/extension.zip")
print(f"extension.zip: {pathlib.Path('/opt/aj/extension.zip').stat().st_size // 1024} KB")
PY
EOF

echo "== check through the tunnel"
for _ in $(seq 1 20); do curl -sf "$LINK/health" && break; sleep 3; done || echo "(the link can take a minute to resolve)"
echo
echo
echo "Share this:  $LINK/?key=$KEY"
echo "Models load in the background (a few minutes): watch $LINK/health"
echo "Server log:  ssh ... tail -f /opt/aj/server.log"
