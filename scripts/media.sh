#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
env_dir="${READER_DATA_DIR:-data}/media-env"
for dependency in ffmpeg uv; do
  command -v "$dependency" >/dev/null || { echo "Install $dependency before running media setup." >&2; exit 1; }
done
if [[ ! -x "$env_dir/bin/python" ]]; then uv venv --python 3.12 "$env_dir"; fi
uv pip install --python "$env_dir/bin/python" 'yt-dlp[default]' faster-whisper
"$env_dir/bin/python" scripts/media.py setup
