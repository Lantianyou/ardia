import subprocess, sys, time
seen, gone = {}, {}
began = time.time()
while time.time() - began < float(sys.argv[2]):
    now = time.time()
    rows = subprocess.run(["ps", "-axo", "pid=,ppid=,command="], capture_output=True, text=True).stdout.splitlines()
    live = {}
    for row in rows:
        if "StorageService" in row and "--type=utility" in row:
            pid, ppid = row.split(None, 2)[:2]
            live[pid] = ppid
    for pid, ppid in live.items():
        seen.setdefault(pid, (now, ppid))
    for pid in seen:
        if pid not in live:
            gone.setdefault(pid, now)
    with open(sys.argv[1], "w") as f:
        for pid, (at, ppid) in seen.items():
            stamp = lambda t: time.strftime("%H:%M:%S", time.gmtime(t)) + ".%03d" % (t % 1 * 1000)
            f.write("helper %s of %s: from %s%s\n" % (pid, ppid, stamp(at), ", gone at " + stamp(gone[pid]) if pid in gone else ", still there"))
    time.sleep(0.02)
