#!/usr/bin/env bash
set -euo pipefail
[ -n "${GITHUB_ACTIONS:-}" ] || { echo "CI only"; exit 64; }
control="${1:?usage: hold-proof.sh <control tag> [candidate]}"
candidate="${2:-}"
out="$PWD/target/hold"
mkdir -p "$out"
work="$(mktemp -d)"
quit=""
base="https://github.com/ardia-browser/ardia/releases/download/$control"
version="${control#v}"

unpack() {
  local file="${1:?}" name="${2:?}"
  mkdir -p "$work/$name"
  case "$file" in
    *.zip) ditto -xk "$file" "$work/$name"; app="$(find "$work/$name" -maxdepth 3 -name Ardia.app | head -1)" ;;
    *.dmg) local mount; mount="$(mktemp -d)"; hdiutil attach -quiet -nobrowse -readonly -mountpoint "$mount" "$file"; ditto "$mount/Ardia.app" "$work/$name/Ardia.app"; hdiutil detach -quiet "$mount"; app="$work/$name/Ardia.app" ;;
    *.tar.xz) tar -xJf "$file" -C "$work/$name"; app="$(ls -d "$work/$name"/*/ | head -1)" ;;
    *setup.exe) HOLD_SETUP="$(cygpath -w "$file")" powershell -NoProfile -Command '$r = Start-Process -FilePath $env:HOLD_SETUP -ArgumentList "/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART" -Wait -PassThru; Start-Sleep 5; Get-Process Ardia -ErrorAction SilentlyContinue | Stop-Process -Force; exit $r.ExitCode'; sleep 3; app="$(cygpath -m "$LOCALAPPDATA/Programs/Ardia")" ;;
    *) echo "don't know how to open $file"; exit 1 ;;
  esac
  [ -n "$app" ] && [ -e "$app" ] || { echo "no app in $file"; exit 1; }
}

case "$RUNNER_OS" in
  macOS) export HOLD_MS="${HOLD_MS:-2500}"; asset="Ardia-$version.zip"; pattern='*.dmg'; swiftc -O .agents/skills/release/scripts/quit.swift -o "$work/quit"; quit="$work/quit" ;;
  Linux) asset="Ardia-$version-linux-x64.tar.xz"; pattern='*linux-x64.tar.xz'; sudo apt-get install -y -q xvfb >/dev/null 2>&1 || true ;;
  Windows) asset="Ardia-$version-windows-x64-setup.exe"; pattern='*x64-setup.exe' ;;
esac
status=0
if [ -z "${HOLD_ONLY_CANDIDATE:-}" ]; then
  curl -fsSL --retry 3 -o "$work/$asset" "$base/$asset"
  unpack "$work/$asset" control
  node hold-proof.mjs "control-$version" "$app" "$out" "$quit" 2>&1 | tee "$out/control.txt" || status=$?
fi
if [ -n "$candidate" ]; then
  [ -f "$work/$asset" ] || curl -fsSL --retry 3 -o "$work/$asset" "$base/$asset"
  [ "$RUNNER_OS" = Windows ] || unpack "$work/$asset" candidate
  python="$(command -v python3 || command -v python)"
  "$python" -I overlay.py "${AGENT_DOWNLOADS:?}/$candidate" "$app" "$work/overlay" "Page storage couldn't be opened, trying again" 2>&1 | tee "$out/overlay.txt"
  node hold-proof.mjs "patched" "$app" "$out" "$quit" 2>&1 | tee "$out/patched.txt" || status=$?
fi
echo "ended with $status"
