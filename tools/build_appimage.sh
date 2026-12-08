#!/bin/bash
# SPDX-License-Identifier: GPL-3.0-or-later
# Reconstruit ScrapDeck.AppImage à partir du code de app/, et la place à la racine du projet.
# Le connecteur (connector/build/ScrapDeck.dll + connector/lua/*.lua) est copié dans l'application,
# pour que ScrapDeck puisse l'installer lui-même dans le jeu.
# Il faut Node.js (npm). Sur Bazzite : brew install node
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
[ -f "$ROOT/app/resources/loader/vcruntime140_1.dll" ] || echo "Warning: no mod loader in app/resources/loader"

# 2. L'application
cd "$ROOT/app"
[ -d node_modules ] || npm install --no-audit --no-fund
rm -rf dist
npm run dist:linux
cp dist/ScrapDeck-*.AppImage "$ROOT/ScrapDeck.AppImage"   # nom avec la version dans dist/, sans à la racine
chmod +x "$ROOT/ScrapDeck.AppImage"
echo "Done: $ROOT/ScrapDeck.AppImage"
