#!/bin/sh
# Runs one heavy command (the full check, bench, gallery, a desktop build) at a time across every
# checkout and agent on this machine: it waits for the machine-wide lock and a load below the core
# count, then runs the command at low priority with capped threads. A heavy command started from
# inside one (`sh scripts/heavy.sh bun run check`, whose check is heavy.sh again) runs at once: its
# parent holds the lock.
#   sh scripts/heavy.sh bun run check
set -eu
if [ -n "${LOADPATH_HEAVY_HELD:-}" ]; then
  exec "$@"
fi
lock="${LOADPATH_HEAVY_LOCK:-${HOME}/.cache/loadpath/heavy.lock}"
mkdir -p "$(dirname "$lock")"
cores=$(sysctl -n hw.ncpu 2>/dev/null || nproc)
while :; do
  if mkdir "$lock" 2>/dev/null; then
    echo $$ >"$lock/pid"
    break
  fi
  owner=$(cat "$lock/pid" 2>/dev/null || echo "")
  if [ -n "$owner" ] && ! kill -0 "$owner" 2>/dev/null; then
    rm -rf "$lock"
    continue
  fi
  sleep 15
done
trap 'rm -rf "$lock"' EXIT INT TERM
while [ "$(sysctl -n vm.loadavg 2>/dev/null | awk '{print int($2)}' || echo 0)" -gt "$cores" ]; do
  sleep 15
done
export OMP_NUM_THREADS="${OMP_NUM_THREADS:-4}"
export LOADPATH_HEAVY_HELD=1
nice -n 10 "$@"
