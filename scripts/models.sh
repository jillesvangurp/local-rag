#!/usr/bin/env bash
set -euo pipefail
export OLLAMA_HOST=127.0.0.1:11434 OLLAMA_NO_CLOUD=1
if ! command -v ollama >/dev/null; then
  echo "Install Ollama first (on macOS, brew install ollama)." >&2
  exit 1
fi
if ! curl -fsS http://127.0.0.1:11434/api/tags >/dev/null 2>&1; then
  mkdir -p data
  ollama serve >data/ollama.log 2>&1 &
  pid=$!
  trap 'kill "$pid" 2>/dev/null || true' EXIT
  for attempt in {1..20}; do
    if curl -fsS http://127.0.0.1:11434/api/tags >/dev/null 2>&1; then break; fi
    sleep 1
  done
fi
for model in "${EMBED_MODEL:-qwen3-embedding:0.6b}" "${QWEN_MODEL:-qwen3:4b}"; do
  if ! ollama show "$model" >/dev/null 2>&1; then ollama pull "$model"; fi
done
if [[ "${1:-}" == run ]]; then
  if [[ ! -e dist/index.html ]]; then npm run build; fi
  node server/index.ts
fi
