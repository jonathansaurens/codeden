#!/usr/bin/env bash
# Installs memory-guard.sh as a LaunchAgent: it starts at login and restarts if it stops.
#   scripts/fork/memory-guard-install.sh [limit in GB, default 8]
#   scripts/fork/memory-guard-install.sh --remove
set -euo pipefail
LABEL=dev.codeden.fork.memory-guard
PLIST=$HOME/Library/LaunchAgents/$LABEL.plist
DEST=$HOME/.codeden/bin/memory-guard.sh
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
if [ "${1:-}" = --remove ]; then rm -f "$PLIST" "$DEST"; echo "Memory guard removed."; exit 0; fi
mkdir -p "$(dirname "$DEST")" "$HOME/Library/LaunchAgents"
cp "$(dirname "$0")/memory-guard.sh" "$DEST"; chmod +x "$DEST"
cat > "$PLIST" <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>/bin/bash</string><string>$DEST</string></array>
  <key>EnvironmentVariables</key><dict><key>CODEDEN_MEMORY_LIMIT_GB</key><string>${1:-8}</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ProcessType</key><string>Background</string>
</dict></plist>
PL
launchctl bootstrap "gui/$(id -u)" "$PLIST"
echo "Memory guard running (limit ${1:-8} GB). Kills are logged in ~/.codeden/logs/memory-guard.log."
