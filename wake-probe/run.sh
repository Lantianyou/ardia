set -euo pipefail
repo=$PWD
work=$(mktemp -d "$HOME/a14259.XXXX")
pid=""
cleanup() { [ -n "$pid" ] && kill "$pid" 2>/dev/null || true; sleep 1; . "$repo/scripts/lib/launchservices.sh"; ardia_ls_forget "$work" || true; rm -rf "$work"; }
trap cleanup EXIT
sw_vers; sysctl -n machdep.cpu.brand_string
mkdir "$work/x"
if [ -n "${APP_DIR:-}" ]; then ditto "$APP_DIR" "$work/x/$(basename "$APP_DIR")"; elif [ -n "${APP_ZIP:-}" ]; then cp "$APP_ZIP" "$work/a.zip"; else curl -fsSL -o "$work/a.zip" https://github.com/ardia-browser/ardia/releases/download/v0.2.53-nightly.7/Ardia-0.2.53-nightly.7.zip; fi
if [ -f "$work/a.zip" ]; then ditto -xk "$work/a.zip" "$work/x"; rm "$work/a.zip"; fi
app=$(ls -d "$work"/x/*.app | head -1)
/usr/libexec/PlistBuddy -c "Print CFBundleShortVersionString" "$app/Contents/Info.plist"
cp "$repo/wake-probe/probe.m" "$work/probe.m"
clang -fobjc-arc -O1 -dynamiclib -framework AppKit -framework ApplicationServices -o "$work/probe.dylib" "$work/probe.m"
cat > "$work/ent.plist" <<P
<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>com.apple.security.cs.disable-library-validation</key><true/><key>com.apple.security.cs.allow-dyld-environment-variables</key><true/><key>com.apple.security.cs.allow-jit</key><true/><key>com.apple.security.cs.allow-unsigned-executable-memory</key><true/></dict></plist>
P
codesign --force --deep --sign - --options runtime --entitlements "$work/ent.plist" "$app" 2>&1 | tail -2
codesign --force --sign - "$work/probe.dylib"
mkdir -m 700 "$work/d"
exe="$app/Contents/MacOS/$(/usr/libexec/PlistBuddy -c "Print CFBundleExecutable" "$app/Contents/Info.plist")"
ARDIA_BACKGROUND=1 ARDIA_DATA_DIR="$work/d" PROBE_LOG="$work/log" DYLD_INSERT_LIBRARIES="$work/probe.dylib" "$exe" --background --data-dir "$work/d" --disable-features=MediaRouter --use-mock-keychain ${EXTRA_SWITCH:-} >"$work/app.out" 2>&1 &
pid=$!
for _ in $(seq 420); do grep -q '^END' "$work/log" 2>/dev/null && break; kill -0 "$pid" 2>/dev/null || { echo "app exited"; tail -30 "$work/app.out"; break; }; sleep 1; done
cat "$work/log"
