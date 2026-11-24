#!/bin/bash
# SPDX-License-Identifier: GPL-3.0-or-later
# Ajoute la ligne de licence SPDX en tête de chaque fichier de code du projet, si elle n'y est pas.
# Sans risque à relancer : un fichier qui a déjà la ligne n'est pas touché.
#
#   tools/add_spdx_headers.sh          -> ajoute les lignes
#   tools/add_spdx_headers.sh --check  -> liste seulement les fichiers sans la ligne (rien n'est modifié)
#
# Fichiers concernés : .lua .js .cpp .h .css .sh (hors node_modules, dist, build, resources).
# Les fichiers qui commencent par "#!" (scripts) gardent cette ligne en premier.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SELF="$ROOT/tools/$(basename "$0")"   # ce script lui-même : jamais modifié pendant qu'il tourne
LICENSE_ID="GPL-3.0-or-later"
CHECK=0
[ "${1:-}" = "--check" ] && CHECK=1

missing=0
added=0
while IFS= read -r -d '' file; do
  if [ "$file" = "$SELF" ] || head -n 3 "$file" | grep -q "SPDX-License-Identifier"; then
    continue
  fi
  missing=$((missing + 1))
  case "$file" in
    *.lua)          line="-- SPDX-License-Identifier: $LICENSE_ID" ;;
    *.js|*.cpp|*.h) line="// SPDX-License-Identifier: $LICENSE_ID" ;;
    *.css)          line="/* SPDX-License-Identifier: $LICENSE_ID */" ;;
    *.sh)           line="# SPDX-License-Identifier: $LICENSE_ID" ;;
  esac
  if [ "$CHECK" = 1 ]; then
    echo "missing: ${file#"$ROOT"/}"
    continue
  fi
  tmp="$(mktemp)"
  if head -n 1 "$file" | grep -q '^#!'; then
    { head -n 1 "$file"; echo "$line"; tail -n +2 "$file"; } > "$tmp"
  else
    { echo "$line"; cat "$file"; } > "$tmp"
  fi
  cat "$tmp" > "$file"   # garde les droits du fichier (exécutable…)
  rm -f "$tmp"
  added=$((added + 1))
done < <(find "$ROOT" \
  \( -name node_modules -o -name dist -o -name build -o -name resources -o -name .git -o -name lua_old \) -prune -o \
  -type f \( -name '*.lua' -o -name '*.js' -o -name '*.cpp' -o -name '*.h' -o -name '*.css' -o -name '*.sh' \) -print0)

if [ "$CHECK" = 1 ]; then
  echo "$missing file(s) without a license line"
  [ "$missing" = 0 ]
else
  echo "License line added to $added file(s)"
fi
