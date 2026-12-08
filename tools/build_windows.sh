#!/bin/bash
# SPDX-License-Identifier: GPL-3.0-or-later
# Construit la version Windows de ScrapDeck (ScrapDeck.exe, un seul fichier qui se lance sans installation)
# à partir du code de app/, et la place à la racine du projet. Même contenu que l'AppImage (connecteur compris).
# Il faut Node.js (npm) et podman. Pour fabriquer un exe Windows depuis Linux (icône, infos de version),
# electron-builder a besoin de Wine : on le lance dans le conteneur officiel « electronuserland/builder:wine »
# (téléchargé la 1re fois), plutôt que d'installer Wine sur la machine.
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
if ! command -v npm >/dev/null; then
  echo "npm not found. Install Node.js first (on Bazzite: brew install node)."
  exit 1
fi

# 1. Le connecteur emporté par l'application
RES="$ROOT/app/resources/connector"
rm -rf "$RES"
mkdir -p "$RES/lua"
cp "$ROOT/connector/build/ScrapDeck.dll" "$RES/"
cp "$ROOT"/connector/lua/*.lua "$RES/lua/"
echo "Connector bundled: ScrapDeck.dll + $(ls "$RES/lua" | wc -l) Lua files"
# Le journal des changements, affiché par l'application (« What's new »)
cp "$ROOT/CHANGELOG.md" "$ROOT/app/resources/CHANGELOG.md"

# 2. L'application, construite dans le conteneur (avec Wine)
cd "$ROOT/app"
[ -d node_modules ] || npm install --no-audit --no-fund
rm -rf dist
mkdir -p "$HOME/.cache/electron" "$HOME/.cache/electron-builder"
podman run --rm --security-opt label=disable \
  -v "$ROOT/app:/project" -w /project \
  -v "$HOME/.cache/electron:/root/.cache/electron" \
  -v "$HOME/.cache/electron-builder:/root/.cache/electron-builder" \
  docker.io/electronuserland/builder:wine \
  sh -c "npx electron-builder --win portable"
cp dist/ScrapDeck-*.exe "$ROOT/ScrapDeck.exe"   # nom avec la version dans dist/, sans à la racine
echo "Done: $ROOT/ScrapDeck.exe"
