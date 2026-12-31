#!/usr/bin/env bash
# Checks the native tools in .tools: each ccx starts and names its version, Python loads Gmsh, and
# the PaStiX ccx, when there is one, was built from this checkout's scripts, patches and locks.
# scripts/setup-tools.sh ends with it, and CI runs it on tools restored from a cache.
set -euo pipefail
cd "$(dirname "$0")/.."

for prefix in .tools/env .tools/ccx-pastix; do
  if [[ $prefix == .tools/ccx-pastix && ! -e $prefix ]]; then continue; fi
  # ccx -v exits 201 when all is well, so what it prints decides, not how it exits.
  said=$("$prefix/bin/ccx" -v 2>&1) || true
  version=$(sed -n 's/^This is Version \([0-9.]*\).*/\1/p' <<<"$said")
  if [[ -z $version ]]; then
    printf '%s\n' "$prefix/bin/ccx does not start:" "$said" >&2
    exit 1
  fi
  echo "CalculiX $version ($prefix)"
done
.tools/env/bin/python -c "import gmsh; print('gmsh', gmsh.__version__)"

record=.tools/ccx-pastix/share/loadpath-ccx/inputs.sha256
if [[ -e .tools/ccx-pastix ]]; then
  if command -v sha256sum >/dev/null; then verify=(sha256sum); else verify=(shasum -a 256); fi
  if ! "${verify[@]}" -c "$record" >/dev/null 2>&1; then
    echo ".tools/ccx-pastix was built from other inputs than this checkout's (or never finished):" \
      "run scripts/setup-tools.sh --with-pastix" >&2
    exit 1
  fi
fi
