#!/bin/sh
root=$(dirname "$0")
if [ -x "$root/runtime/node" ]; then
  exec "$root/runtime/node" "$root/start.mjs" "$@"
elif command -v node >/dev/null 2>&1; then
  exec node "$root/start.mjs" "$@"
else
  echo "Install Node.js 24.12 or newer from https://nodejs.org/ and try again." >&2
  exit 1
fi
