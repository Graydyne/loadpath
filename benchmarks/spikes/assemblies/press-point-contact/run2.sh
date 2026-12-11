#!/bin/sh
# Run each already-written runs/<name>/job.inp through ccx (one at a time, only on a quiet machine), then read it.
HERE=$(cd "$(dirname "$0")" && pwd)
CCX=/Users/tylergibbs/loadpath/.tools/ccx-pastix/bin/ccx
for name in "$@"; do
  while [ "$(sysctl -n vm.loadavg | awk '{print int($2)}')" -gt 9 ]; do sleep 15; done
  cd "$HERE/runs/$name" || exit 1
  start=$(date +%s)
  OMP_NUM_THREADS=4 CCX_NPROC_STIFFNESS=4 CCX_NPROC_EQUATION_SOLVER=4 CCX_NPROC_RESULTS=4 nice -n 10 "$CCX" -i job >job.log 2>&1
  echo "wall=$(( $(date +%s) - start ))s $(grep -c ERROR job.log) errors"
  python3 "$HERE/variants.py" read "$name" 2>&1 | tail -3
  cd "$HERE"
done
