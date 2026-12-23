set -euo pipefail
engine=$(find "$AGENT_DOWNLOADS" -type f -name "ArdiaCore-*.tar.xz" | grep -E '/ArdiaCore-[0-9a-f]{12}\.tar\.xz$')
(cd "$(dirname "$engine")" && want=$(grep -oE '^[0-9a-f]{64}' "$(basename "$engine").sha256") && [ "$(shasum -a 256 "$(basename "$engine")" | cut -d' ' -f1)" = "$want" ] && echo "engine $(basename "$engine") checksum ok")
unpacked=$(mktemp -d "$RUNNER_TEMP/engine.XXXX")
tar -xJf "$engine" -C "$unpacked"
framework=$(find "$unpacked" -maxdepth 4 -type d -name "Chromium Framework.framework" | sed -n 1p)
[ -n "$framework" ]
scripts/build-gpui-macos.sh --framework "$framework" --out "$RUNNER_TEMP/after-app" > "$RUNNER_TEMP/build.txt" 2>&1 || { tail -60 "$RUNNER_TEMP/build.txt"; exit 1; }
app=$(ls -d "$RUNNER_TEMP"/after-app/*.app)
echo "=== AFTER"; APP_DIR="$app" bash wake-probe/run.sh
echo "=== AFTER, worker off"; EXTRA_SWITCH=--ardia-ask-screens-directly APP_DIR="$app" bash wake-probe/run.sh
