#!/usr/bin/env bash
# Puts the pinned micromamba into a folder, for machines without one (the CI runners):
#
#   scripts/get-micromamba.sh <osx-arm64|osx-64|linux-64|win-64> <folder>
#
# From conda-forge's package, whose file never changes. The single binaries on GitHub do: those of
# this version were published again on 2026-12-18 with other bytes. packaging/container/Dockerfile
# pins the same package.
set -euo pipefail

VERSION=2.10.0-0
platform=$1
folder=$2
binary=bin/micromamba
case "$platform" in
  osx-arm64) sha256=acef4eaab19ec2174ad5a449e5aad981ca326270db819502ff096a92fc31caa6 ;;
  osx-64) sha256=17b20c4271d65c030a5c86788f5ca86eb575187209f626edabdb8c6a875c6838 ;;
  linux-64) sha256=9a97976244929bbae28fb1fae504e74a3e7e6d1932870e3a03321f01b7fbd07b ;;
  win-64)
    sha256=6283f25f8142606d86e81a43c7103b5d4f1d5c2027e3f9d7326eff23b33930d8
    binary=Library/bin/micromamba.exe
    ;;
  *)
    echo "no pinned micromamba for $platform" >&2
    exit 2
    ;;
esac
name=micromamba-$VERSION.tar.bz2
archive=$("$(dirname "$0")/pinned-source.sh" "$sha256" "$folder" "$name" \
  "https://conda.anaconda.org/conda-forge/$platform/$name")
# Read on stdin: to Git Bash's tar on Windows, "D:\..." would name a remote machine.
(cd "$folder" && tar -xj "$binary" && mv "$binary" .) <"$archive"
echo "micromamba $VERSION for $platform in $folder"
