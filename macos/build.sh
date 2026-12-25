#!/bin/bash
set -eu
cd "$(dirname "$0")/.."
app="${READER_DATA_DIR:-data}/Daybook Firefox.app"
bin="$app/Contents/MacOS/DaybookFirefox"
if [[ -x "$bin" && "$bin" -nt macos/History.swift && "$bin" -nt macos/Info.plist && "$bin" -nt macos/readonly.plist ]]; then exit 0; fi
mkdir -p "$app/Contents/MacOS"
cp macos/Info.plist "$app/Contents/Info.plist"
swiftc -O macos/History.swift -o "$bin"
codesign --force --sign - --entitlements macos/readonly.plist "$app"
