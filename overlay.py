import hashlib, os, pathlib, shutil, sys, tarfile, zipfile

artifact, app, scratch = map(pathlib.Path, sys.argv[1:4])
needle = sys.argv[4].encode()
archives = [f for f in artifact.iterdir() if f.name.endswith((".tar.xz", ".zip")) and "-symbols." not in f.name and "-source." not in f.name]
assert len(archives) == 1, sorted(f.name for f in artifact.iterdir())
archive = archives[0]
listed = [line.split()[0] for f in artifact.iterdir() if f.name == "SHA256SUMS" or f.name.endswith(".sha256") for line in f.read_text().splitlines() if line.strip() and line.split()[-1].lstrip("*") == archive.name]
actual = hashlib.sha256(archive.read_bytes()).hexdigest()
assert listed and set(listed) == {actual}, "the archive doesn't match its SHA-256"
into = scratch / "engine"
into.mkdir(parents=True)
if archive.suffix == ".zip":
    zipfile.ZipFile(archive).extractall(into)
else:
    with tarfile.open(archive) as tar:
        tar.extractall(into, filter="tar")
FRAMEWORK = "Chromium Framework.framework"
def root(base):
    if sys.platform == "darwin":
        found = [p for p in base.rglob(FRAMEWORK) if p.is_dir() and not p.is_symlink()]
        assert len(found) == 1, found
        return (found[0] / "Versions/Current").resolve()
    found = sorted(base.rglob("icudtl.dat"), key=lambda p: len(p.parts))
    assert found, f"no engine files in {base}"
    return found[0].parent
engine, runtime = root(into), root(app)
replaced, extra, hit = 0, [], []
for source in sorted(p for p in engine.rglob("*") if p.is_file() and not p.is_symlink()):
    rel = source.relative_to(engine)
    if rel.parts[0] in ("Helpers", "_CodeSignature"):
        continue
    target = runtime / rel
    if str(rel) == "chrome" and (runtime / "ardia").is_file():
        target = runtime / "ardia"
    if not target.exists():
        extra.append(str(rel))
        continue
    mode = target.stat().st_mode
    target.unlink()
    shutil.copyfile(source, target)
    os.chmod(target, mode)
    replaced += 1
    if source.stat().st_size > 50_000_000 and needle in target.read_bytes():
        hit.append(target.name)
print(f"engine {(artifact / 'engine-key').read_text().strip()[:12]}: {replaced} files replaced, {len(extra)} not in the app: {', '.join(extra[:12])}")
print(f"the text {needle.decode()!r} is in: {', '.join(hit) or 'NOTHING'}")
started = {"darwin": "Chromium Framework", "win32": "chrome.dll"}.get(sys.platform, "ardia")
print(f"the program Ardia starts is {started}: {'new engine' if started in hit else 'STILL THE OLD ENGINE'}")
sys.exit(0 if started in hit else 1)
