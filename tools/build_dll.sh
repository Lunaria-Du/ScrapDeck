#!/bin/bash
# SPDX-License-Identifier: GPL-3.0-or-later
# Compile connector/build/ScrapDeck.dll dans un conteneur (Bazzite n'a pas MinGW).
# La 1re fois, fabrique une petite image « scrapdeck-mingw » (Ubuntu + MinGW), gardée pour les fois suivantes.
# Il faut podman (présent de base sur Bazzite).
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
if ! podman image exists scrapdeck-mingw; then
  echo "Building the scrapdeck-mingw image (first time only, a few minutes)..."
  printf 'FROM docker.io/library/ubuntu:24.04\nRUN apt-get update && apt-get install -y --no-install-recommends g++-mingw-w64-x86-64 && rm -rf /var/lib/apt/lists/*\n' \
    | podman build -t scrapdeck-mingw -f - .
fi
podman run --rm --security-opt label=disable -v "$ROOT/connector:/src" -w /src scrapdeck-mingw sh ./build.sh
