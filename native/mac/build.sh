#!/bin/bash
set -euo pipefail

root="$(cd "$(dirname "$0")/../.." && pwd)"
mkdir -p "$root/resources/bin"
deployment="${MACOSX_DEPLOYMENT_TARGET:-11.0}"
flags=(-O -target "$(uname -m)-apple-macosx${deployment}")
# Older SDKs also import Speech, but lack SpeechAnalyzer even with a newer compiler.
sdk_version="$(xcrun --show-sdk-version)"
if (( ${sdk_version%%.*} < 26 )); then
  flags+=(-D FISH_LEGACY_SPEECH_SDK)
fi
# ScreenCaptureKit is optional at runtime on the macOS 11 deployment target.
# SCScreenshotManager first appeared in the macOS 14 SDK.
if (( ${sdk_version%%.*} < 14 )); then
  flags+=(-D FISH_LEGACY_CAPTURE_SDK)
elif (( ${deployment%%.*} >= 14 )); then
  # macOS 14+ targets can use SCScreenshotManager for every still.
  flags+=(-D FISH_SCK_ONLY)
fi
if [[ -d "$(xcrun --show-sdk-path)/System/Library/Frameworks/ScreenCaptureKit.framework" ]]; then
  flags+=(-Xlinker -weak_framework -Xlinker ScreenCaptureKit)
fi
swiftc "${flags[@]}" \
  -framework AppKit -framework ApplicationServices -framework ImageIO -framework UniformTypeIdentifiers \
  -module-cache-path "${TMPDIR:-/tmp}/fish-native-mac-swift" \
  "$root/native/mac/main.swift" -o "$root/resources/bin/fish-native-mac"
