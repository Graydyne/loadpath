#!/usr/bin/env bash
# Builds CalculiX 2.24 with the PaStiX direct solver (plus SPOOLES and the iterative solvers) into
# .tools/ccx-pastix/bin/ccx. Everything stays inside .tools: nothing is installed system-wide.
#
#   scripts/build-ccx-pastix.sh          # takes about 2 minutes on an M-series Mac
#   JOBS=4 scripts/build-ccx-pastix.sh   # limit parallel compile jobs
#
# Sources, each checked against a pinned sha256:
#   - CalculiX 2.24 from dhondt.de. dhondt.de publishes no checksum; the pin is the one the
#     conda-forge calculix feedstock uses for the same file.
#   - PaStiX 6.4.0, the Inria release tarball (the pin matches the conda-forge pastix feedstock).
#   - hwloc, Scotch, OpenBLAS (+ LAPACKE), ARPACK, SPOOLES, OpenMP runtime: conda-forge packages,
#     installed by micromamba into .tools/ccx-pastix (ccx finds them via a relative rpath).
#   - Compilers, CMake, Ninja: conda-forge, in .tools/ccx-pastix-build (deletable after the build).
#
# CalculiX 2.24 ships its own binding for upstream PaStiX 6.4.0 (src/cmake/compat/pastix/v6.4.0);
# it is compiled in place of src/pastix.c, as CalculiX's CMake build does with -DPASTIX=ON, with
# one patch (scripts/patches/ccx-2.24-pastix-ldlt.patch): symmetric matrices are factored as LDL^T
# instead of LU, which halves PaStiX's memory. CCX_PASTIX_LU=1 at run time restores upstream LU.
# (PaStiX4CalculiX, the older fork of PaStiX 6.0.1, needs PaRSEC and an ILP64 tool chain; upstream
# 6.4.0 needs neither.) conda-forge's own libpastix is not used: its macOS build is unmaintained
# (the feedstock skips osx) and aborts inside Scotch.
#
# Integers are 32-bit throughout (CalculiX, PaStiX, SPM, Scotch), the same as the conda-forge ccx
# in .tools/env, so the one binary keeps SPOOLES and the iterative solvers as fallbacks.
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT=$PWD

CCX_VERSION=2.24
CCX_URL="https://www.dhondt.de/ccx_${CCX_VERSION}.src.tar.bz2"
CCX_SHA256=99fb4f9b0ec19b100a914c3a097ea1e7f0c22f715b96338acc4a66b63306a2e2
PASTIX_VERSION=6.4.0
PASTIX_URL="https://files.inria.fr/pastix/releases/v6/pastix-${PASTIX_VERSION}.tar.gz"
PASTIX_SHA256=891d426188eed56c1075fb34d2d80132593a1536ffc05cf333567f68a4811e55

PREFIX="$ROOT/.tools/ccx-pastix"
BUILD_ENV="$ROOT/.tools/ccx-pastix-build"
WORK="$BUILD_ENV/work"
JOBS=${JOBS:-$(getconf _NPROCESSORS_ONLN)}

if ! command -v micromamba >/dev/null; then
  echo "micromamba is required: https://mamba.readthedocs.io (brew install micromamba)" >&2
  exit 1
fi

# Runtime libraries. spooles build 1006 has the aarch64 data-race fix in its threaded solver (see
# the calculix feedstock). Scotch must use 32-bit integers to match PaStiX.
micromamba create -y -p "$PREFIX" -c conda-forge --override-channels \
  "libscotch=7.0.13=int32_*" "libhwloc=2.15" "libopenblas=0.3.34" "libblas=3.11=*openblas" \
  "liblapack=3.11=*openblas" "liblapacke=3.11=*openblas" "arpack=3.9.1" "spooles=2.2.0=*_1006" \
  llvm-openmp
micromamba create -y -p "$BUILD_ENV" -c conda-forge --override-channels \
  c-compiler fortran-compiler make "cmake>=3.28" ninja pkg-config python

case "$(uname -s)" in
  Darwin)
    CC="$BUILD_ENV/bin/clang"
    FC=$(echo "$BUILD_ENV"/bin/*-apple-darwin*-gfortran)
    SHLIB=dylib
    # CalculiX's C has K&R-era implicit declarations that clang rejects by default.
    EXTRA_CFLAGS="-Wno-error=implicit-function-declaration -Wno-error=int-conversion -Wno-error=incompatible-pointer-types"
    LINK_EXTRA="-Wl,-rpath,@executable_path/../lib"
    ;;
  Linux)
    CC=$(echo "$BUILD_ENV"/bin/*-linux-gnu-cc)
    FC=$(echo "$BUILD_ENV"/bin/*-linux-gnu-gfortran)
    SHLIB=so
    EXTRA_CFLAGS=""
    # make turns $$ into $, and the linker reads $ORIGIN literally.
    # shellcheck disable=SC2016
    LINK_EXTRA='-Wl,-rpath,$$ORIGIN/../lib -lrt'
    ;;
  *)
    echo "unsupported OS $(uname -s)" >&2
    exit 1
    ;;
esac
export PATH="$BUILD_ENV/bin:$PATH"

# PaStiX looks for OpenBLAS by its own name to find openblas_set_num_threads (it runs BLAS
# single-threaded inside its own threads); conda-forge only ships the versioned file.
ln -sf "libopenblas.0.$SHLIB" "$PREFIX/lib/libopenblas.$SHLIB"

fetch() { # url sha256 -> path of the verified file
  local file
  file="$WORK/$(basename "$1")"
  [[ -f "$file" ]] || { curl -fsSL --retry 3 -o "$file.part" "$1" && mv "$file.part" "$file"; }
  echo "$2  $file" | shasum -a 256 -c - >&2
  echo "$file"
}
mkdir -p "$WORK"
CCX_TARBALL=$(fetch "$CCX_URL" "$CCX_SHA256")
PASTIX_TARBALL=$(fetch "$PASTIX_URL" "$PASTIX_SHA256")

# --- PaStiX: static libraries into $PREFIX/lib.
rm -rf "$WORK/pastix-$PASTIX_VERSION"
tar -xzf "$PASTIX_TARBALL" -C "$WORK"
CC="$CC" FC="$FC" cmake -S "$WORK/pastix-$PASTIX_VERSION" -B "$WORK/pastix-build" -G Ninja \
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
patch -s -p1 -d "$SRC" <"$ROOT/scripts/patches/ccx-2.24-pastix-ldlt.patch"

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

LIBS = $PREFIX/lib/libpastix.a $PREFIX/lib/libpastix_kernels.a $PREFIX/lib/libspm.a \\
  $PREFIX/lib/spoolesMT.a $PREFIX/lib/spooles.a \\
  -L$PREFIX/lib -lscotch -lscotcherr -lhwloc -larpack -lopenblas -lomp -lpthread -lz -lm \\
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
echo "built $PREFIX/bin/ccx"
