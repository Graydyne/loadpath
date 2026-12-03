#!/usr/bin/env bash
# Installs the native tools Loadpath drives (CalculiX, Gmsh + Python API) into .tools/env.
#
#   scripts/setup-tools.sh                # conda-forge CalculiX (SPOOLES + iterative solvers)
#   scripts/setup-tools.sh --with-pastix  # also build CalculiX with the PaStiX direct solver into
#                                         # .tools/ccx-pastix (about 2 minutes; needed to solve
#                                         # 200k-element studies within the PRD's 60 s)
set -euo pipefail
cd "$(dirname "$0")/.."

with_pastix=false
for arg in "$@"; do
  case "$arg" in
    --with-pastix) with_pastix=true ;;
    *)
      echo "unknown option $arg (expected --with-pastix)" >&2
      exit 2
      ;;
  esac
done

if ! command -v micromamba >/dev/null; then
  echo "micromamba is required: https://mamba.readthedocs.io (brew install micromamba)" >&2
  exit 1
fi
micromamba create -y -p .tools/env -c conda-forge python=3.12 calculix gmsh python-gmsh
.tools/env/bin/ccx -v | head -2
.tools/env/bin/python -c "import gmsh; print('gmsh', gmsh.__version__)"

if $with_pastix; then
  scripts/build-ccx-pastix.sh
fi
