# The x86-64 Linux machine that builds the Linux and Windows installers (packaging/PLATFORMS.md).
#
#   node packaging/src/container.ts release --platform linux-64|win-64   # builds this image first
#
# Ubuntu 22.04, pinned by digest, with:
# - Ubuntu's Wine 6 (64- and 32-bit): electron-builder runs the NSIS installer under Wine to make
#   its uninstaller, and the Windows checks run the app under it. WineHQ's Wine 11, in
#   electron-builder's own image, aborts under QEMU's x86-64 emulation (anon_mmap_fixed), which is
#   how an Apple-silicon Mac runs this image; Wine 6 runs there.
# - patchelf for the ELF rpaths build.ts sets, rsync to copy the checkout in, make and patch for
#   scripts/build-ccx-pastix.sh (its compilers come from its conda lock), and 7-Zip to unpack the
#   Windows portable exe so release.ts can check the licence files inside it.
# - The libraries the .deb depends on: the app's `loadpath` command runs the app's own executable
#   as Node, and that executable links GTK, NSS, ALSA and GBM even then.
# - Node, Bun and micromamba, pinned by version and hash. Bun's baseline build: an emulated
#   x86-64 CPU has no AVX2.
FROM ubuntu:22.04@sha256:b000e69a50ff940390233025e7a337fb8469b509e2334fa4d018ac30f3e18cdb

ENV DEBIAN_FRONTEND=noninteractive
RUN dpkg --add-architecture i386 \
  && apt-get update -qq \
  && apt-get install -y -qq --no-install-recommends \
    ca-certificates curl xz-utils bzip2 unzip p7zip-full make patch binutils patchelf rsync procps \
    wine wine64 wine32 \
    libgtk-3-0 libnotify4 libnss3 libxss1 libxtst6 libatspi2.0-0 libuuid1 libsecret-1-0 \
    libgbm1 libasound2 xdg-utils \
  && rm -rf /var/lib/apt/lists/*

ARG NODE_VERSION=24.22.1
ARG NODE_SHA256=6c172a9ab6718f7b801fb5a7bd486af2ee5e32758086a04b84fcce2aa77095e6
RUN curl -fsSL -o /tmp/node.tar.xz \
    "https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-x64.tar.xz" \
  && echo "${NODE_SHA256}  /tmp/node.tar.xz" | sha256sum -c - \
  && tar -xJf /tmp/node.tar.xz -C /usr/local --strip-components=1 \
  && rm /tmp/node.tar.xz \
  && node --version

ARG BUN_VERSION=1.4.2
ARG BUN_SHA256=c678040f14fe0440eb839d37cbd0ce4c051a32da72806ac97de6a6aab6bf728f
RUN curl -fsSL -o /tmp/bun.zip \
    "https://github.com/oven-sh/bun/releases/download/bun-v${BUN_VERSION}/bun-linux-x64-baseline.zip" \
  && echo "${BUN_SHA256}  /tmp/bun.zip" | sha256sum -c - \
  && unzip -q -j /tmp/bun.zip -d /usr/local/bin \
  && rm /tmp/bun.zip \
  && bun --version

ARG MICROMAMBA_VERSION=2.10.0-0
ARG MICROMAMBA_SHA256=701f39c06f8e6a670a0e186c8479b9e5c0502a2f0cda6cef65d83bdd2875e8bd
RUN curl -fsSL -o /usr/local/bin/micromamba \
    "https://github.com/mamba-org/micromamba-releases/releases/download/${MICROMAMBA_VERSION}/micromamba-linux-64" \
  && echo "${MICROMAMBA_SHA256}  /usr/local/bin/micromamba" | sha256sum -c - \
  && chmod +x /usr/local/bin/micromamba \
  && micromamba --version

ENV MAMBA_ROOT_PREFIX=/work/mamba \
  ELECTRON_CACHE=/work/cache/electron \
  ELECTRON_BUILDER_CACHE=/work/cache/electron-builder \
  WINEDEBUG=-all
WORKDIR /work/repo
