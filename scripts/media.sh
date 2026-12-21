#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
for dependency in ffmpeg uv; do
  command -v "$dependency" >/dev/null || { echo "Install $dependency before running media setup." >&2; exit 1; }
done
if [[ ! -x data/media-env/bin/python ]]; then uv venv --python 3.12 data/media-env; fi
uv pip install --python data/media-env/bin/python 'yt-dlp[default]' faster-whisper
data/media-env/bin/python scripts/media.py setup
