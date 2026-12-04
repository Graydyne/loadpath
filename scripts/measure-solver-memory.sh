#!/usr/bin/env bash
# Measures ccx's peak memory on existing decks, one solve at a time, with the environment the
# product runs ccx in (8 threads, as `solveDeck` uses on a machine with 8 or more cores). Prints
# one JSON row per deck for packages/solver-calculix/test/pastix-memory.json:
#   {"label": "...", "nodes": N, "peakFootprintBytes": B, "maxRssBytes": R, "seconds": S}
# "peak memory footprint" (macOS /usr/bin/time -l) counts compressed and swapped pages, which
# resident set size leaves out; it is what the memory estimate must stay above.
#
#   scripts/measure-solver-memory.sh [--ccx path/to/ccx] dir/with/job.inp ...
# Each directory must hold a job.inp; ccx writes its results next to it and the .frd is deleted.
set -euo pipefail
CCX="$(dirname "$0")/../.tools/ccx-pastix/bin/ccx"
if [[ "${1:-}" == "--ccx" ]]; then
  CCX=$2
  shift 2
fi
THREADS=8
for dir in "$@"; do
  nodes=$(awk '/^\*NODE/ { f = 1; next } /^\*/ { f = 0 } f { c++ } END { print c }' "$dir/job.inp")
  (
    cd "$dir"
    OMP_NUM_THREADS=$THREADS CCX_NPROC_STIFFNESS=$THREADS CCX_NPROC_EQUATION_SOLVER=$THREADS \
      CCX_NPROC_RESULTS=$THREADS /usr/bin/time -l "$CCX" -i job >ccx.log 2>time.txt
  )
  footprint=$(awk '/peak memory footprint/ { print $1 }' "$dir/time.txt")
  rss=$(awk '/maximum resident set size/ { print $1 }' "$dir/time.txt")
  seconds=$(awk '/ real / { print $1 }' "$dir/time.txt")
  rm -f "$dir/job.frd"
  printf '{"label": "%s", "nodes": %s, "peakFootprintBytes": %s, "maxRssBytes": %s, "seconds": %s}\n' \
    "$(basename "$dir")" "$nodes" "$footprint" "$rss" "$seconds"
done
