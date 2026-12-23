set -u
export GPUI_CHECKS_HERE=1
features=()
xcrun metal --version >/dev/null 2>&1 || features=(--features gpui_macos/runtime_shaders,gpui_platform/runtime_shaders)
start=$SECONDS
cargo test --locked -p gpui_platform ${features[@]+"${features[@]}"} --test attached_macos --no-run > build.log 2>&1; tail -40 build.log
bin=$(sed -n 's/.*Executable.*(\(.*\)).*/\1/p' build.log)
[ -x "$bin" ] || { echo "NO BINARY"; exit 1; }
echo "BUILT in $((SECONDS-start))s"
mkdir -p logs
one() {
  local name=$1 t=$SECONDS; shift
  env "$@" "$bin" --material-onset >"logs/$name.log" 2>&1
  echo "RUN $name exit=$? $((SECONDS-t))s $(grep -m1 -A1 'panicked at' "logs/$name.log" | sed 's/.*tests.//' | tr '\n' ' ' | cut -c1-220)"
}
