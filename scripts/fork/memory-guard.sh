#!/usr/bin/env bash
# Stops a command an agent ran from taking the whole Mac down. Watches every process started
# under CodeDen (the app's own processes are left alone) and kills one whose memory, counting
# what macOS has compressed, goes over the limit. Each kill is logged.
#   scripts/fork/memory-guard.sh            run in the foreground
#   CODEDEN_MEMORY_LIMIT_GB=8               the limit (default 8 GB)
#   CODEDEN_MEMORY_GUARD_MATCH=<regex>      the app's processes (default: CodeDen.app or CodeDen Fork.app)
# scripts/fork/memory-guard-install.sh runs it in the background at login (a LaunchAgent).
set -uo pipefail
LIMIT_MB=$(( ${CODEDEN_MEMORY_LIMIT_GB:-8} * 1024 ))
MATCH=${CODEDEN_MEMORY_GUARD_MATCH:-/CodeDen( Fork)?\.app/}
LOG=${CODEDEN_MEMORY_GUARD_LOG:-$HOME/.codeden/logs/memory-guard.log}
mkdir -p "$(dirname "$LOG")"
echo "$(date '+%F %T') guard started: limit ${LIMIT_MB} MB for processes under \"$MATCH\"" >> "$LOG"

# `top` is what costs: run it each second only for processes already over 1 GB resident, and for
# every process under the app each 5th second (memory macOS compressed doesn't show in RSS).
tick=0
while true; do
  tick=$(( (tick + 1) % 5 ))
  # The pids under the app (its descendants that aren't the app), with their RSS in KB.
  under=$(ps -axo pid=,ppid=,rss=,command= | awk -v m="$MATCH" -v all="$tick" '
    { pid=$1; ppid[pid]=$2; rss[pid]=$3; $1=""; $2=""; $3=""; if ($0 ~ m) app[pid]=1 }
    END { for (p in ppid) { if (app[p]) continue; if (all != 0 && rss[p] < 1048576) continue
            q=ppid[p]; n=0
            while (q > 1 && n++ < 50) { if (app[q]) { print p; break } q=ppid[q] } } }')
  if [ -n "$under" ]; then
    # top's MEM is the footprint, compressed memory included (ps's RSS leaves that out).
    top -l 1 -stats pid,mem -pid $(echo $under | sed 's/ / -pid /g') 2>/dev/null |
      awk -v lim="$LIMIT_MB" '
        $1 ~ /^[0-9]+$/ { v=$2; u=substr(v, length(v)); n=v+0
          if (u=="G") n*=1024; else if (u=="K") n/=1024; else if (u=="B") n/=1048576; else if (u=="T") n*=1048576
          if (n > lim) printf "%s %d\n", $1, n }' |
      while read -r pid mb; do
        cmd=$(ps -o command= -p "$pid" 2>/dev/null | cut -c1-300)
        kill -9 "$pid" 2>/dev/null &&
          echo "$(date '+%F %T') killed pid $pid at ${mb} MB (limit ${LIMIT_MB} MB): $cmd" >> "$LOG"
      done
  fi
  sleep 1
done
