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
# The exact packages of packaging/env/dev.yml, which hold the solver and mesher the installers ship.
case "$(uname -s)-$(uname -m)" in
  Darwin-arm64) packages=packaging/env/locks/dev-osx-arm64.txt ;;
  Darwin-x86_64) packages=packaging/env/locks/dev-osx-64.txt ;;
  Linux-x86_64) packages=packaging/env/locks/dev-linux-64.txt ;;
  # No installer is made for this platform, so nothing is locked for it: solve the spec.
  *) packages=packaging/env/dev.yml ;;
esac
micromamba create -y -p "$PWD/.tools/env" --file "$packages"

if $with_pastix; then
  scripts/build-ccx-pastix.sh
fi
scripts/check-tools.sh
