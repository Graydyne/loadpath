#!/bin/sh
# Runs one heavy command (the full check, bench, gallery, a desktop build) at a time across every
# checkout and agent on this machine, in the order they arrived: each caller takes a numbered ticket
# in a queue folder, and only the oldest live ticket may take the machine-wide lock. Once it holds
# the lock and the load is below the core count, it runs the command at low priority with capped
# threads. A heavy command started from inside one (`sh scripts/heavy.sh bun run check`, whose check
# is heavy.sh again) runs at once: its parent holds the lock.
#   sh scripts/heavy.sh bun run check
#
# The lock is the `mkdir` folder older copies of this script take directly, so an old copy in another
# worktree and this one never run together. A ticket is an empty file `<number>.<pid>`; the number is
# one more than the highest in the queue, and a tie (two arriving at once) goes to the lower pid. A
# ticket or lock whose process has gone is removed by whoever finds it.
set -eu
if [ -n "${LOADPATH_HEAVY_HELD:-}" ]; then
  exec "$@"
fi
lock="${LOADPATH_HEAVY_LOCK:-${HOME}/.cache/loadpath/heavy.lock}"
queue="$lock.queue"
poll="${LOADPATH_HEAVY_POLL:-2}"
report_every=180
cores=$(sysctl -n hw.ncpu 2>/dev/null || nproc)
max_load="${LOADPATH_HEAVY_MAX_LOAD:-$cores}"
mkdir -p "$queue"

ticket=""
held=""
cleanup() {
  if [ -n "$ticket" ]; then rm -f "$ticket"; fi
  if [ -n "$held" ]; then rm -rf "$lock"; fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

number=$(ls "$queue" | awk -F. 'BEGIN { m = 0 } $1 + 0 > m { m = $1 + 0 } END { printf "%012d", m + 1 }')
ticket="$queue/$number.$$"
: >"$ticket"

# Prints how many live tickets are at or ahead of ours (1: ours is next), removing dead ones.
position() {
  ahead=0
  for name in $(ls "$queue" | sort -t. -k1,1 -k2,2n); do
    pid=${name##*.}
    if [ "$queue/$name" = "$ticket" ]; then
      echo $((ahead + 1))
      return
    fi
    if kill -0 "$pid" 2>/dev/null; then
      ahead=$((ahead + 1))
    else
      rm -f "$queue/$name"
    fi
  done
  # Our ticket went missing (someone cleared the queue): take a new place at the back.
  : >"$ticket"
  position
}

waited=0
reported=""
since_report=0
while :; do
  place=$(position)
  if [ "$place" -eq 1 ]; then
    if mkdir "$lock" 2>/dev/null; then
      held=1
      echo $$ >"$lock/pid"
      rm -f "$ticket"
      ticket=""
      break
    fi
    owner=$(cat "$lock/pid" 2>/dev/null || echo "")
    if [ -n "$owner" ] && ! kill -0 "$owner" 2>/dev/null; then
      rm -rf "$lock"
      continue
    fi
  fi
  if [ -z "$reported" ] || { [ "$place" != "$reported" ] && [ "$since_report" -ge "$report_every" ]; }; then
    echo "heavy.sh: waiting for the machine-wide lock, position $place in queue ($*)" >&2
    reported=$place
    since_report=0
  fi
  sleep "$poll"
  waited=$((waited + ${poll%%.*}))
  since_report=$((since_report + ${poll%%.*}))
done
if [ -n "$reported" ]; then
  echo "heavy.sh: running after about $((waited / 60)) min in the queue ($*)" >&2
fi

load() {
  { sysctl -n vm.loadavg 2>/dev/null || cat /proc/loadavg 2>/dev/null || echo 0; } | tr -d '{}' | awk '{ print int($1) }'
}
while [ "$(load)" -gt "$max_load" ]; do
  sleep 15
done
export OMP_NUM_THREADS="${OMP_NUM_THREADS:-4}"
export LOADPATH_HEAVY_HELD=1
nice -n 10 "$@"
