#!/usr/bin/env bash
# Builds CalculiX 2.24 with the PaStiX direct solver (plus SPOOLES and the iterative solvers) into
# .tools/ccx-pastix/bin/ccx. Everything stays inside .tools: nothing is installed system-wide. The
# installers bundle this build on the platforms packaging/src/solvers.ts lists as "pastix".
#
#   scripts/build-ccx-pastix.sh                  # takes about 2 minutes on an M-series Mac
#   JOBS=4 scripts/build-ccx-pastix.sh           # limit parallel compile jobs
#   scripts/build-ccx-pastix.sh --prefix <dir>   # build into <dir> (compilers in <dir>-build)
#   scripts/build-ccx-pastix.sh --sources <dir>  # look for the source archives in <dir> too
#
# Sources, each pinned by version and hash. scripts/pinned-source.sh keeps the verified archives in
# <prefix>-source, taken from there, --sources, the last build, Loadpath's own release or the
# publisher, in that order, before anything of the last build is replaced:
#   - CalculiX 2.24. dhondt.de publishes no checksum; the pin is the one the conda-forge calculix
#     feedstock uses for the same file. dhondt.de replaced its file on 2026-12-18 with one that
#     moves CalculiX's CMake files (the PaStiX binding this script compiles with them) out of src/
#     and drops src/BUGS, so only a copy from before then matches.
#   - PaStiX 6.4.0, the Inria release tarball (the pin matches the conda-forge pastix feedstock).
#   - hwloc, Scotch, OpenBLAS (+ LAPACKE), ARPACK, SPOOLES, OpenMP runtime: conda-forge packages
#     from packaging/env/locks/ccx-pastix-<platform>.txt (url and md5 of each), installed by
#     micromamba into the prefix (ccx finds them via a relative rpath).
#   - Compilers, CMake, Ninja: conda-forge, from packaging/env/locks/ccx-pastix-build-<platform>.txt,
#     in <prefix>-build (deletable after the build).
#
# The prefix keeps a record of the build in share/loadpath-ccx/: the platform, the sha256 of every
# input (locks, this script and pinned-source.sh, every patch in scripts/patches), the static
# libraries linked into ccx, their licence texts, the two source tarballs, and the info/ folder
# (licence texts, recipe) of every conda package in the prefix, which otherwise lives only in
# micromamba's cache. So packaging/src/build.ts needs nothing outside the prefix; it refuses a
# record that is stale or incomplete.
#
# CalculiX 2.24 ships its own binding for upstream PaStiX 6.4.0 (src/cmake/compat/pastix/v6.4.0);
# it is compiled in place of src/pastix.c, as CalculiX's CMake build does with -DPASTIX=ON, with
# one patch (scripts/patches/ccx-2.24-pastix-ldlt.patch): symmetric matrices are factored as LDL^T
# instead of LU, which halves PaStiX's memory. CCX_PASTIX_LU=1 at run time restores upstream LU.
# (PaStiX4CalculiX, the older fork of PaStiX 6.0.1, needs PaRSEC and an ILP64 tool chain; upstream
# 6.4.0 needs neither.) conda-forge's own libpastix is not used: its macOS build is unmaintained
# (the feedstock skips osx) and aborts inside Scotch, and it has no win-64 build at all.
#
# Integers are 32-bit throughout (CalculiX, PaStiX, SPM, Scotch), the same as the conda-forge ccx
# in .tools/env, so the one binary keeps SPOOLES and the iterative solvers as fallbacks.
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT=$PWD

CCX_VERSION=2.24
# Where Loadpath attaches its own copies of both archives. One that is not there is passed over.
MIRROR="https://github.com/Graydyne/loadpath/releases/download/v0.1.14"
CCX_URL="https://www.dhondt.de/ccx_${CCX_VERSION}.src.tar.bz2"
CCX_SHA256=99fb4f9b0ec19b100a914c3a097ea1e7f0c22f715b96338acc4a66b63306a2e2
PASTIX_VERSION=6.4.0
PASTIX_URL="https://files.inria.fr/pastix/releases/v6/pastix-${PASTIX_VERSION}.tar.gz"
PASTIX_SHA256=891d426188eed56c1075fb34d2d80132593a1536ffc05cf333567f68a4811e55

PREFIX="$ROOT/.tools/ccx-pastix"
GIVEN_SOURCES=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    --prefix)
      PREFIX=$(mkdir -p "$2" && cd "$2" && pwd)
      shift 2
      ;;
    --sources)
      GIVEN_SOURCES=(--from "$(cd "$2" && pwd)")
      shift 2
      ;;
    *)
      echo "unknown option $1 (expected --prefix <dir> or --sources <dir>)" >&2
      exit 2
      ;;
  esac
done
BUILD_ENV="$PREFIX-build"
SOURCES="$PREFIX-source"
WORK="$BUILD_ENV/work"
RECORD="$PREFIX/share/loadpath-ccx"
JOBS=${JOBS:-$(getconf _NPROCESSORS_ONLN)}

case "$(uname -s)-$(uname -m)" in
  Darwin-arm64) PLATFORM=osx-arm64 ;;
  Darwin-x86_64) PLATFORM=osx-64 ;;
  Linux-x86_64) PLATFORM=linux-64 ;;
  *)
    echo "no PaStiX build for $(uname -s) $(uname -m): packaging/src/solvers.ts lists the platforms" >&2
    exit 1
    ;;
esac
RUNTIME_LOCK="packaging/env/locks/ccx-pastix-$PLATFORM.txt"
BUILD_LOCK="packaging/env/locks/ccx-pastix-build-$PLATFORM.txt"
CCX_PATCH="scripts/patches/ccx-2.24-pastix-ldlt.patch"
PASTIX_PATCH="scripts/patches/pastix-6.4.0-gmres-stall.patch"

sha256() { if command -v sha256sum >/dev/null; then sha256sum "$@"; else shasum -a 256 "$@"; fi; }

if ! command -v micromamba >/dev/null; then
  echo "micromamba is required: https://mamba.readthedocs.io (brew install micromamba)" >&2
  exit 1
fi

# The verified sources first: micromamba replaces both folders below, and the copies in them.
source_archive() { # url sha256 -> path of the verified file
  local name
  name=$(basename "$1")
  scripts/pinned-source.sh "$2" "$SOURCES" "$name" ${GIVEN_SOURCES[@]+"${GIVEN_SOURCES[@]}"} \
    --from "$RECORD/source" --from "$WORK" "$MIRROR/$name" "$1"
}
CCX_TARBALL=$(source_archive "$CCX_URL" "$CCX_SHA256")
PASTIX_TARBALL=$(source_archive "$PASTIX_URL" "$PASTIX_SHA256")

# Runtime libraries and compilers, exactly as locked (packaging/env/ccx-pastix*.yml says why each).
micromamba create -y -p "$PREFIX" --file "$RUNTIME_LOCK"
micromamba create -y -p "$BUILD_ENV" --file "$BUILD_LOCK"

case "$(uname -s)" in
  Darwin)
    CC="$BUILD_ENV/bin/clang"
    CXX="$BUILD_ENV/bin/clang++"
    FC=$(echo "$BUILD_ENV"/bin/*-apple-darwin*-gfortran)
    SHLIB=dylib
    # CalculiX's C has K&R-era implicit declarations that clang rejects by default.
    EXTRA_CFLAGS="-Wno-error=implicit-function-declaration -Wno-error=int-conversion -Wno-error=incompatible-pointer-types"
    LINK_EXTRA="-Wl,-rpath,@executable_path/../lib"
    # clang's OpenMP runtime; gfortran's -fopenmp resolves to it too (conda's libgomp is libomp).
    OMP_LIB="-lomp"
    # Without it the binaries need the build machine's macOS; build.ts refuses any newer than this.
    export MACOSX_DEPLOYMENT_TARGET=11.0
    ;;
  Linux)
    CC=$(echo "$BUILD_ENV"/bin/*-linux-gnu-cc)
    CXX=$(echo "$BUILD_ENV"/bin/*-linux-gnu-c++)
    FC=$(echo "$BUILD_ENV"/bin/*-linux-gnu-gfortran)
    SHLIB=so
    EXTRA_CFLAGS=""
    # make turns $$ into $; the quotes keep the shell make runs from expanding $ORIGIN to nothing
    # (which left ccx with no rpath at all), so the linker reads it literally.
    LINK_EXTRA="-Wl,-rpath,'\$\$ORIGIN/../lib' -lrt"
    # GCC's -fopenmp links libgomp; a second OpenMP runtime (libomp) in one process is unsafe.
    OMP_LIB=""
    ;;
esac
export PATH="$BUILD_ENV/bin:$PATH"

# PaStiX looks for OpenBLAS by its own name to find openblas_set_num_threads (it runs BLAS
# single-threaded inside its own threads); conda-forge may ship only the versioned file.
if [[ ! -e "$PREFIX/lib/libopenblas.$SHLIB" ]]; then
  if [[ $SHLIB == dylib ]]; then
    ln -s libopenblas.0.dylib "$PREFIX/lib/libopenblas.dylib"
  else
    ln -s libopenblas.so.0 "$PREFIX/lib/libopenblas.so"
  fi
fi

mkdir -p "$WORK"

# --- PaStiX: static libraries into $PREFIX/lib.
rm -rf "$WORK/pastix-$PASTIX_VERSION"
tar -xzf "$PASTIX_TARBALL" -C "$WORK"
# Loadpath's one change to PaStiX: GMRES refinement stops once a restart no longer halves the
# residual. CalculiX asks for 1e-12, below the floor most stiffness matrices reach in mixed
# precision, and PaStiX then restarted once per iteration up to 50 times (half the solve time).
patch -s -p1 -d "$WORK/pastix-$PASTIX_VERSION" <"$ROOT/$PASTIX_PATCH"
CC="$CC" CXX="$CXX" FC="$FC" cmake -S "$WORK/pastix-$PASTIX_VERSION" -B "$WORK/pastix-build" -G Ninja \
  -Wno-dev -DCMAKE_POLICY_VERSION_MINIMUM=3.5 \
  -DCMAKE_BUILD_TYPE=Release -DCMAKE_INSTALL_PREFIX="$PREFIX" -DCMAKE_PREFIX_PATH="$PREFIX" \
  -DBUILD_SHARED_LIBS=OFF -DBUILD_TESTING=OFF -DBLA_VENDOR=OpenBLAS \
  -DPASTIX_INT64=OFF -DSPM_INT64=OFF \
  -DPASTIX_ORDERING_SCOTCH=ON -DPASTIX_ORDERING_METIS=OFF \
  -DPASTIX_WITH_FORTRAN=OFF -DSPM_WITH_FORTRAN=OFF -DPASTIX_WITH_MPI=OFF -DSPM_WITH_MPI=OFF \
  -DPASTIX_WITH_PARSEC=OFF -DPASTIX_WITH_STARPU=OFF -DPASTIX_WITH_CUDA=OFF \
  >"$WORK/pastix-configure.log" 2>&1 || {
  tail -30 "$WORK/pastix-configure.log" >&2
  exit 1
}
grep -q "define HAVE_OPENBLAS_SET_NUM_THREADS" "$WORK/pastix-build/include/pastix/config.h" || {
  echo "PaStiX did not detect OpenBLAS: its kernels would oversubscribe the cores" >&2
  exit 1
}
ninja -C "$WORK/pastix-build" -j "$JOBS" install >"$WORK/pastix-build.log" 2>&1 || {
  tail -30 "$WORK/pastix-build.log" >&2
  exit 1
}

# --- CalculiX.
SRC="$WORK/CalculiX/ccx_${CCX_VERSION}/src"
rm -rf "$WORK/CalculiX"
tar -xjf "$CCX_TARBALL" -C "$WORK"
sed -e 's|"../../../../src/CalculiX.h"|"CalculiX.h"|' \
  -e 's|"../../../../src/pastix.h"|"pastix.h"|' \
  "$SRC/cmake/compat/pastix/v6.4.0/pastix.c" >"$SRC/pastix.c"
# Loadpath's one change to CalculiX: factor symmetric stiffness matrices as LDL^T from their lower
# triangle instead of LU on the expanded matrix (half the memory and flops; same results to 1e-9).
patch -s -p1 -d "$SRC" <"$ROOT/$CCX_PATCH"

# Linked into ccx whole, so no shared-library closure will ever see them: each must have a licence
# entry in packaging/src/ccx-build.ts, which reads this list from the record.
STATIC_LIBS=(lib/libpastix.a lib/libpastix_kernels.a lib/libspm.a lib/spoolesMT.a lib/spooles.a)

cat >"$SRC/Makefile_pastix" <<EOF
# Upstream Makefile_MT plus -DPASTIX; flags as in the conda-forge calculix feedstock.
CC = $CC
FC = $FC
# -isystem: PaStiX's <pastix.h> wins over CalculiX's src/pastix.h for angle-bracket includes,
# while CalculiX's quoted "pastix.h" still finds the file next to the source.
CFLAGS = -O2 -fopenmp -isystem $PREFIX/include -isystem $PREFIX/include/spooles \\
  -DARCH="Linux" -DSPOOLES -DARPACK -DMATRIXSTORAGE -DNETWORKOUT -DUSE_MT=1 -DPASTIX $EXTRA_CFLAGS
FFLAGS = -O2 -fopenmp -cpp -fallow-argument-mismatch

.c.o :
	\$(CC) \$(CFLAGS) -c \$<
.f.o :
	\$(FC) \$(FFLAGS) -c \$<

include Makefile.inc

SCCXMAIN = ccx_${CCX_VERSION}.c
OCCXF = \$(SCCXF:.f=.o)
OCCXC = \$(SCCXC:.c=.o)
OCCXMAIN = \$(SCCXMAIN:.c=.o)

LIBS = $(for lib in "${STATIC_LIBS[@]}"; do printf '%s ' "$PREFIX/$lib"; done) \\
  -L$PREFIX/lib -lscotch -lscotcherr -lhwloc -larpack -lopenblas $OMP_LIB -lpthread -lz -lm \\
  $LINK_EXTRA

ccx: \$(OCCXMAIN) ccx.a
	\$(FC) -fopenmp -O2 -o \$@ \$(OCCXMAIN) ccx.a \$(LIBS)

ccx.a: \$(OCCXF) \$(OCCXC) buildinfo.o
	ar vr \$@ \$?

buildinfo.o: \$(OCCXMAIN) \$(OCCXF) \$(OCCXC)
EOF

(cd "$SRC" && make -f Makefile_pastix -j"$JOBS" ccx >"$WORK/ccx-build.log" 2>&1) || {
  tail -30 "$WORK/ccx-build.log" >&2
  echo "build failed; full log: $WORK/ccx-build.log" >&2
  exit 1
}
mkdir -p "$PREFIX/bin"
cp "$SRC/ccx" "$PREFIX/bin/ccx"
if [[ "$(uname -s)" == Darwin ]]; then
  # gfortran adds rpaths into the build env; drop them so ccx loads only from $PREFIX/lib.
  otool -l "$PREFIX/bin/ccx" | awk '$1 == "path" { print $2 }' | grep -F "$BUILD_ENV" |
    while read -r rpath; do install_name_tool -delete_rpath "$rpath" "$PREFIX/bin/ccx"; done
  codesign --force --sign - "$PREFIX/bin/ccx" 2>/dev/null
else
  # gfortran adds the build env's lib to the rpath too; keep only the prefix's.
  command -v patchelf >/dev/null || {
    echo "patchelf is required on Linux (apt-get install patchelf); packaging needs it too" >&2
    exit 1
  }
  # shellcheck disable=SC2016
  patchelf --set-rpath '$ORIGIN/../lib' "$PREFIX/bin/ccx"
fi

# Smoke test: every solver runs and PaStiX agrees with SPOOLES.
probe=$("$ROOT/scripts/ccx-solver-probe.sh" "$PREFIX/bin/ccx")
echo "$probe"
spooles=$(awk '$1 == "SPOOLES" && $2 == "ok" { print $3 }' <<<"$probe")
pastix=$(awk '$1 == "PASTIX" && $2 == "ok" { print $3 }' <<<"$probe")
if [[ -z "$spooles" || -z "$pastix" ]] ||
  ! awk -v a="$spooles" -v b="$pastix" 'BEGIN { exit !((a - b) ^ 2 <= (1e-6 * a) ^ 2) }'; then
  echo "smoke test failed: SPOOLES '$spooles', PaStiX '$pastix'" >&2
  exit 1
fi
# The record packaging/src/build.ts bundles from (see the header).
mkdir -p "$RECORD/licenses"
echo "$PLATFORM" >"$RECORD/platform"
printf '%s\n' "${STATIC_LIBS[@]}" >"$RECORD/static-libs.txt"
cp "$SRC/gpl-2.0.txt" "$RECORD/licenses/CalculiX-gpl-2.0.txt"
cp "$WORK/pastix-$PASTIX_VERSION/LICENSE" "$RECORD/licenses/PaStiX-LICENSE.txt"
cp "$WORK/pastix-$PASTIX_VERSION/spm/LICENSE" "$RECORD/licenses/SPM-LICENSE.txt"
# The complete corresponding source the installers ship beside ccx (GPL-2.0, LGPL-3.0): the two
# tarballs it was built from, already checked against their pins (PaStiX's holds SPM).
mkdir -p "$RECORD/source"
cp "$CCX_TARBALL" "$PASTIX_TARBALL" "$RECORD/source/"
# Each conda package's licence texts and recipe, from the cache micromamba just installed it from.
"$BUILD_ENV/bin/python" -I - "$PREFIX" "$RECORD/packages" <<'EOF'
import json, pathlib, shutil, sys

prefix, kept = map(pathlib.Path, sys.argv[1:])
for meta in sorted(prefix.glob("conda-meta/*.json")):
    package = pathlib.Path(json.loads(meta.read_text())["extracted_package_dir"])
    shutil.copytree(package / "info", kept / meta.stem / "info", dirs_exist_ok=True)
EOF
# Every patch in scripts/patches, sorted: ccx-build.ts hashes the same list, so a new patch cannot
# be left out of the record (or of the recipe the installers ship).
sha256 "$RUNTIME_LOCK" "$BUILD_LOCK" scripts/build-ccx-pastix.sh scripts/pinned-source.sh $(LC_ALL=C ls scripts/patches/*.patch) \
  >"$RECORD/inputs.sha256"
echo "built $PREFIX/bin/ccx for $PLATFORM"
