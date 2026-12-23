#!/usr/bin/env bash
set -uo pipefail
v=${1:?the nightly to compare with} run=${2:?the run on main whose build is used}
here=x11-check out=target/x11-check/windows work=$(mktemp -d "$RUNNER_TEMP/windows.XXXXXX")
mkdir -p "$out"
finish() { echo "VERDICT the fix on other window managers | $1 | $SECONDS s"; exit 0; }
get() (
  set -euo pipefail
  mkdir -p "$work/$1" && cd "$work/$1"
  curl -fsSL --retry 3 --connect-timeout 10 --max-time 600 -o "$3" "https://github.com/ardia-browser/ardia/releases/download/$2/$3"
  curl -fsSL --retry 3 --connect-timeout 10 --max-time 60 -o "$3.sha256" "https://github.com/ardia-browser/ardia/releases/download/$2/$3.sha256"
  sha256sum -c "$3.sha256"
)
echo "source here: $(cat "$here/base" 2>/dev/null)"
key=$(engine/engine-key.sh --platform linux)
get app "v$v" "Ardia-$v-linux-x64.tar.xz" & a=$!
[ -z "${STABLE:-}" ] || { get stable-file "v$STABLE" "Ardia-$STABLE-linux-x64.tar.xz" & c=$!; }
get engine "engine-${key:0:12}" "ArdiaCore-${key:0:12}-linux-x64.tar.xz" & b=$!
scripts/linux/apt-install.sh xvfb xfwm4 openbox xdotool wmctrl x11-utils ffmpeg python3-xlib python3-gi gir1.2-gtk-3.0 dbus gnome-keyring libxtst6 >"$out/packages.log" 2>&1 || finish "NOT RUN, packages: $(tail -1 "$out/packages.log" | cut -c1-200)"
scripts/linux/apt-install.sh tint2 >"$out/packages-taskbar.log" 2>&1 || echo "taskbar: NOT RUN, packages"
wait $a || finish "NOT RUN, the download of $v"
wait $b || finish "NOT RUN, the download of the engine"
sudo sysctl -qw kernel.apparmor_restrict_unprivileged_userns=0
stable=
if [ -n "${STABLE:-}" ]; then if wait $c && mkdir -p "$work/stable" && tar -xJf "$work/stable-file/"*.tar.xz -C "$work/stable"; then stable=stable; else echo "stable $STABLE: NOT RUN, the download"; fi; fi
core=$work/core/ardiacore-linux-x64
python3 -I scripts/linux/runtime_files.py unpack --archive "$work/engine/"*.tar.xz --into "$work/core" --key "$key" >/dev/null || finish "NOT RUN, unpacking the engine"
mkdir -p "$work/nightly" && tar -xJf "$work/app/"*.tar.xz -C "$work/nightly" || finish "NOT RUN, unpacking $v"
assemble() {
  local runtime=$work/$1/ardia/lib/ardia name
  mkdir -p "$work/$1" && tar -xJf "$work/app/"*.tar.xz -C "$work/$1" || return 1
  cp "$runtime/chrome" "$work/shim-$1"
  (set -euo pipefail; python3 -I scripts/linux/runtime_files.py list "${core:?}" | while read -r name; do rm -rf "${runtime:?}/${name:?}"; done) || return 1
  python3 -I scripts/linux/runtime_files.py copy "$core" "$runtime" && mv -f "$runtime/chrome" "$runtime/ardia" || return 1
  if [ -f "$runtime/chrome_sandbox" ]; then mv -f "$runtime/chrome_sandbox" "$runtime/chrome-sandbox"; fi
  cp "$work/shim-$1" "$runtime/chrome" && chmod 755 "$runtime/chrome" && cp --remove-destination "$2" "$runtime/libardia_app.so" || return 1
  echo "$1 is ready at $SECONDS s: $(sha256sum <"$runtime/libardia_app.so" | cut -c1-16)"
}
mkdir -p "$work/bins" && tar -C "$work/bins" -xf "$AGENT_DOWNLOADS/$run/linux-ci-bins-x64/linux-bins.tar.zst" libardia_app_host.so || finish "NOT RUN, the build of main from run $run"
assemble before "$work/bins/libardia_app_host.so" || finish "NOT RUN, putting the build before the fix together"
check() { local from=$1 traced=0; TRACED=$traced DRY_SIDE="$from" timeout -k 10 "$2" node "$here/windows.mjs" "$1" "$work/$from/ardia" "$out/$3" 2>&1; }

loss() { local from=$1 traced=0; case $1 in *-recorded) from=${1%-recorded} traced=1 ;; esac; TRACED=$traced timeout -k 10 "$4" node "$here/loss.mjs" "$1" "$work/$from/ardia" "$out/$3" "$2" 2>&1; }
echo "== tryout before the fix"
export PIN=0,1
ROUNDS=1 STARTS=1 COUNT=1 CHECK_SECONDS=240 loss before-recorded xfwm4 tryout-loss 300 >"$out/tryout.txt"
unset PIN
cut -c1-700 "$out/tryout.txt"
[ "$(grep -c '^CHECK' "$out/tryout.txt")" = 14 ] && [ "$(grep -c '^CHECK.*NOT RUN' "$out/tryout.txt")" -le 1 ] || finish "NOT RUN, the tryout: $(grep -m1 -oE 'NOT RUN.*' "$out/tryout.txt" | cut -c1-300)"
sides=(before)
variant() {
  local name=$1 f rc=0
  echo "== $name, building at $SECONDS s"
  (cd "$here/$name" && find . -type f) >"$work/$name.files"
  while read -r f; do mkdir -p "$(dirname "$f")"; cp "$here/$name/$f" "$f"; done <"$work/$name.files"
  git status --short -- crates third_party | cut -c1-120
  if CARGO_INCREMENTAL=0 FAST_CI=1 scripts/linux/build-gpui.sh app-lib --cpu x64 --profile ci-package >"$work/$name.out" 2>"$work/$name.err" && assemble "$name" "$(tail -1 "$work/$name.out")"; then
    cmp -s "$work/before/ardia/lib/ardia/libardia_app.so" "$work/$name/ardia/lib/ardia/libardia_app.so" && echo "WARNING, $name is the same as before" || sides+=("$name")
  else
    echo "$name: NOT RUN, the build failed"; grep -E "^error" -A8 "$work/$name.err" | head -40
  fi
  while read -r f; do git checkout -q HEAD -- "$f" 2>/dev/null || mv "$f" "$work/$name.$(basename "$f").new"; done <"$work/$name.files"
  [ -z "$(git status --short -- crates third_party)" ] || echo "WARNING, the source isn't back to main after $name"
}
variant after
for name in after; do case " ${sides[*]} " in *" $name "*) ;; *) finish "NOT RUN, the build of $name" ;; esac; done
wave() {
  local title=$1 lane side wm checks pin; shift
  pids=() shown=()
  echo "== $title, at $SECONDS s"
  for lane in "$@"; do
    IFS=: read -r side wm checks pin <<<"$lane"
    PIN=$pin ONLY=$checks CHECK_SECONDS=${LANE_SECONDS:-420} loss "$side" "$wm" "letters-$wave" $((${LANE_SECONDS:-420} + 60)) >"$out/$wave-$side-$wm.txt" & pids+=($!)
    shown+=("$out/$wave-$side-$wm.txt"); sleep 2
  done
  for p in "${pids[@]}"; do wait "$p" || true; done
  grep -hE '^(CHECK|LOST|PINNED|TIMES|COUNT|STILL|NOT RUN|VERDICT)' "${shown[@]}" | cut -c1-520
}
export ROUNDS=${OTHER_ROUNDS:-10}
try() {
  local wm=$1 package=$2 version
  if ! ARDIA_APT_TIMEOUT_SECONDS=240 scripts/linux/apt-install.sh $package >"$out/packages-$wm.log" 2>&1; then echo "$wm | NOT RUN, packages: $(tail -1 "$out/packages-$wm.log" | cut -c1-200)"; return; fi
  version=$(dpkg-query -W -f='${Version}' "$package")
  LANE_SECONDS=300; export LANE_SECONDS
  wave=others; wave "$wm $version" before:$wm:first,second,dialog,waiting,waitingLetter after:$wm:first,second,dialog,waiting,waitingLetter
  wave=others-keys; wave "$wm $version, other apps and Ctrl+L" before:$wm:bar,back,tool,closing,loading,race after:$wm:bar,back,tool,closing,loading,race
}
nested() {
  if ! ARDIA_APT_TIMEOUT_SECONDS=240 scripts/linux/apt-install.sh sway xwayland grim libxkbcommon-tools >"$out/packages-sway.log" 2>&1; then echo "XWayland under sway | NOT RUN, packages: $(tail -1 "$out/packages-sway.log" | cut -c1-200)"; return; fi
  sway --version
  export LANE_SECONDS=420
  wave=nested; wave "XWayland under sway, Save dialogs" before:sway:start,first,second,dialog,waiting,waitingLetter after:sway:start,first,second,dialog,waiting,waitingLetter
  wave=nested-keys; wave "XWayland under sway, other apps and Ctrl+L" before:sway:bar,back,closing,loading,race after:sway:bar,back,closing,loading,race
  COUNT=1; export COUNT
  wave=nested-count; wave "XWayland under sway, focus while nothing happens" before-recorded:sway:start after-recorded:sway:start
  unset COUNT
}
for one in ${MANAGERS:-kwin:kwin-x11 xwayland i3:i3-wm metacity:metacity mutter:mutter}; do if [ "$one" = xwayland ]; then nested; else try "${one%%:*}" "${one##*:}"; fi; done
echo "== films, at $SECONDS s"
for side in before after; do FILM=1 ONLY=first CHECK_SECONDS=120 loss "$side" xfwm4 film 180 >"$out/film-$side.txt"; grep -E '^(FILM|NOT RUN)' "$out/film-$side.txt" | cut -c1-400; done
ls -l "$out"/film/*.mp4 2>/dev/null | awk '{print $5, $NF}'
finish "$(cat "$out"/{others,nested}*-*.txt 2>/dev/null | grep -c '^LOST') checks lost in all; $(grep -hs '^VERDICT' "$out"/{others,nested}*-*.txt | cut -c9- | cut -c1-110 | tr '\n' ';')"
