#!/usr/bin/env bash
# Lists the linear equation solvers a ccx binary can actually run, by solving a one-element deck
# with each one. Prints one line per solver: "<name> ok <apex uz>" or "<name> missing".
#
#   scripts/ccx-solver-probe.sh [path/to/ccx]
#   CCX_RUNNER=wine scripts/ccx-solver-probe.sh path/to/ccx.exe   # a Windows ccx, under Wine
set -euo pipefail
CCX=${1:-"$(dirname "$0")/../.tools/env/bin/ccx"}
CCX="$(cd "$(dirname "$CCX")" && pwd)/$(basename "$CCX")"
RUNNER=${CCX_RUNNER:-}
DIR=$(mktemp -d)
trap 'rm -rf "$DIR"' EXIT

deck() {
  cat <<EOF
*NODE, NSET=NALL
1, 0, 0, 0
2, 1, 0, 0
3, 0, 1, 0
4, 0, 0, 1
5, 0.5, 0, 0
6, 0.5, 0.5, 0
7, 0, 0.5, 0
8, 0, 0, 0.5
9, 0.5, 0, 0.5
10, 0, 0.5, 0.5
*ELEMENT, TYPE=C3D10, ELSET=EALL
1, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10
*MATERIAL, NAME=M
*ELASTIC
1000, 0.3
*SOLID SECTION, ELSET=EALL, MATERIAL=M
*NSET, NSET=BASE
1, 2, 3, 5, 6, 7
*BOUNDARY
BASE, 1, 3, 0
*STEP
*STATIC, SOLVER=$1
*CLOAD
4, 3, -1
*NODE PRINT, NSET=NALL
U
*END STEP
EOF
}

status=1
for solver in SPOOLES PASTIX "ITERATIVE SCALING"; do
  job="$DIR/probe"
  rm -f "$job".*
  deck "$solver" >"$job.inp"
  # shellcheck disable=SC2086 # the runner is a command and its words, or nothing
  if (cd "$DIR" && OMP_NUM_THREADS=1 $RUNNER "$CCX" -i probe >probe.log 2>&1) &&
    ! grep -q "\*ERROR" "$DIR/probe.log" && [[ -s "$job.dat" ]]; then
    # The displacement line for node 4: "4  ux  uy  uz".
    uz=$(awk '$1 == 4 && NF == 4 { print $4 }' "$job.dat" | tail -1)
    echo "$solver ok $uz"
    status=0
  else
    echo "$solver missing"
  fi
done
exit $status
