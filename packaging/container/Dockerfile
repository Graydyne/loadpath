# The x86-64 Linux machine that builds the Linux and Windows installers (packaging/PLATFORMS.md).
#
#   node packaging/src/container.ts build   # makes the image loadpath-release:<hash of this file>
#
# electron-builder's own Wine image (Ubuntu 22.04, Node 24, Wine 11), pinned by digest: Wine is
# what makes the NSIS installer's uninstaller off Windows. On top: patchelf for the ELF rpaths
# build.ts sets, rsync to copy the checkout in, and Bun and micromamba pinned by version and hash.
# Bun's baseline build: an emulated x86-64 CPU (an Apple-silicon Mac) has no AVX2.
# The libraries the .deb depends on: the app's `loadpath` command runs the app's own executable
# as Node, and that executable links GTK and NSS even then, so smoke.ts needs them here too.
FROM electronuserland/builder:24-wine-10.26@sha256:f3a8d451994c881d0972e7b1846ee4d4fdc15eb41fc6b1f350b38cbf99ca90fe

RUN apt-get update -qq \
  && apt-get install -y -qq --no-install-recommends patchelf rsync procps \
    libgtk-3-0 libnotify4 libnss3 libxss1 libxtst6 libatspi2.0-0 libuuid1 libsecret-1-0 \
    libgbm1 libasound2 xdg-utils \
  && rm -rf /var/lib/apt/lists/*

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
