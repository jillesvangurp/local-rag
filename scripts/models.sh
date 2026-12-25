#!/usr/bin/env bash
set -euo pipefail
export OLLAMA_HOST=127.0.0.1:11434 OLLAMA_NO_CLOUD=1
if ! command -v ollama >/dev/null; then
  echo "Install Ollama first (on macOS, brew install ollama)." >&2
  exit 1
fi
if ! curl -fsS http://127.0.0.1:11434/api/tags >/dev/null 2>&1; then
  mkdir -p "${READER_DATA_DIR:-data}"
  ollama serve >"${READER_DATA_DIR:-data}/ollama.log" 2>&1 &
  pid=$!
  trap 'kill "$pid" 2>/dev/null || true' EXIT
  for attempt in {1..20}; do
    if curl -fsS http://127.0.0.1:11434/api/tags >/dev/null 2>&1; then break; fi
    sleep 1
  done
fi
models=$(node --input-type=module -e '
  import { chatModel, model, encoder, decisionModel } from "./server/models.ts"
  for (const name of new Set([encoder, model, chatModel])) console.log(name)
  if (decisionModel) console.log(`optional=${decisionModel}`)
')
while IFS= read -r model; do
  if [[ "$model" == optional=* ]]; then
    model=${model#optional=}
    ollama show "$model" >/dev/null 2>&1 || ollama pull "$model" || echo "Decision model unavailable. Using feed rules." >&2
  elif ! ollama show "$model" >/dev/null 2>&1; then
    ollama pull "$model"
  fi
done <<< "$models"
if [[ "${1:-}" == run ]]; then
  if [[ ! -e dist/index.html ]]; then npm run build; fi
  node server/index.ts
fi
