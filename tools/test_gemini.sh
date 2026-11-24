#!/bin/bash
# SPDX-License-Identifier: GPL-3.0-or-later
# Teste l'API Gemini directement (sans ScrapDeck), avec 4 variantes de la même demande,
# pour savoir laquelle bloque. La clé est demandée au clavier et n'est enregistrée nulle part.
API="https://generativelanguage.googleapis.com/v1beta"
read -r -s -p "Gemini API key: " KEY; echo
MODEL="${1:-gemini-3.8-flash}"
echo "Model: $MODEL (old API tests too: ./test_gemini.sh $MODEL old)"

run() {
  local name="$1" config="$2"
  local body="{\"contents\":[{\"role\":\"user\",\"parts\":[{\"text\":\"Reply with the JSON {\\\"ok\\\": true}.\"}]}],\"generationConfig\":$config}"
  echo; echo "== $name"
  curl -s -o /tmp/gemini_answer.json -w "HTTP %{http_code} in %{time_total} s\n" --max-time 120 \
    -H "Content-Type: application/json" -H "x-goog-api-key: $KEY" \
    -d "$body" "$API/models/$MODEL:generateContent" || echo "No answer (curl error $?)"
  head -c 400 /tmp/gemini_answer.json; echo
}

# Nouvelle "Interactions API" (recommandée par Google pour les modèles récents)
interaction() {
  local name="$1" config="$2"
  local body="{\"model\":\"$MODEL\",\"input\":\"Reply with the JSON {\\\"ok\\\": true}.\",\"store\":false$config}"
  echo; echo "== $name"
  curl -s -o /tmp/gemini_answer.json -w "HTTP %{http_code} in %{time_total} s\n" --max-time 120 \
    -H "Content-Type: application/json" -H "x-goog-api-key: $KEY" \
    -d "$body" "https://generativelanguage.googleapis.com/v1/interactions" || echo "No answer (curl error $?)"
  head -c 900 /tmp/gemini_answer.json; echo
}

if [ "$2" = "old" ]; then
  run "1. plain text"            '{}'
  run "2. JSON mode"             '{"responseMimeType":"application/json"}'
  run "3. JSON mode + schema"    '{"responseMimeType":"application/json","responseSchema":{"type":"OBJECT","properties":{"ok":{"type":"BOOLEAN"}},"required":["ok"]}}'
  run "4. schema + low thinking" '{"responseMimeType":"application/json","responseSchema":{"type":"OBJECT","properties":{"ok":{"type":"BOOLEAN"}},"required":["ok"]},"thinkingConfig":{"thinkingLevel":"low"}}'
fi
interaction "5. Interactions API"                 ''
interaction "6. Interactions API + low thinking"  ',"generation_config":{"thinking_level":"low"}'
rm -f /tmp/gemini_answer.json
