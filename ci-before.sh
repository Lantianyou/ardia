set -u
T="cargo test -p gpui --lib --locked"
echo "=== BEFORE (new tests, main's source)"; $T 2>&1
python3 - <<'PY'
p='third_party/gpui/gpui/src/app.rs'
s=open(p).read()
a='''                        if self.entities.has_dropped() {
                            self.release_dropped_entities();
                        }
                        if self.has_focus_handles.get() {
                            self.release_dropped_focus_handles();
                        }
'''
assert s.count(a)==1
s=s.replace(a,'')
b='''        let Some(window_invalidators) = self.window_invalidators_by_entity.get(&entity_id) else {
'''
assert s.count(b)==1
s=s.replace(b,b+'            self.window_invalidators_by_entity.entry(entity_id).or_default();\n')
open(p,'w').write(s)
PY
echo "=== MUTATED (upstream's #799 and #299 bugs put back)"
$T -- removing_the_focused_element_blurs load_landing_after_its_view_is_dropped 2>&1
exit 0
