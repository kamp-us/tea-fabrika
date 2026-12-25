"""Prints the tables of REPORT.md from the JSON files in results/. Run: python3 tables.py"""
import glob
import json
import statistics as st

load = lambda name: json.load(open(f"results/{name}.json"))
cell = lambda v, k: f"{v[k]['median']} ({v[k]['min']} to {v[k]['max']})" if v.get(k) else "none"

print("## Grid, one run each, four jobs at once on four cores (median of 15 saves, lowest to highest)\n")
print("| notes | depth | plain save ms | original save ms | keyed save ms |")
print("| --- | --- | --- | --- | --- |")
plain, orig = load("grid-plain-1"), load("grid-original-1")
keyed = {**load("grid-keyed-1"), **load("grid-keyed-big")}
for n in (100, 1000, 10000):
    for d in (0, 100, 1000, 10000):
        key = f"{n} notes, depth {d}"
        p = cell(plain[f"{n} notes, depth 0"], "save") if d == 0 else ""
        o = cell(orig[key], "save") if key in orig else "not run"
        k = cell(keyed[key], "save") if key in keyed else "not run"
        print(f"| {n} | {d} | {p} | {o} | {k} |")

print("\n## 10,000 notes, alone on the machine, three rounds (median of the three medians, lowest to highest median)\n")
print("| way | depth | save ms | flip ms | undo ms | redo ms | reopen ms | first step after reopen ms | bytes per save | record bytes | rounds |")
print("| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |")
for way in ("plain", "original", "keyed"):
    runs = [json.load(open(f)) for f in sorted(glob.glob(f"results/grid-{way}-r*.json"))]
    for d in (0, 1000):
        key = f"10000 notes, depth {d}"
        rows = [r[key] for r in runs if key in r]
        if not rows:
            continue
        def three(k):
            vals = [r[k]["median"] for r in rows if r.get(k)]
            return f"{round(st.median(vals), 1)} ({min(vals)} to {max(vals)})" if vals else "none"
        def flat(k):
            vals = [r[k] for r in rows]
            return f"{round(st.median(vals), 1)} ({min(vals)} to {max(vals)})"
        print(f"| {way} | {d} | {three('save')} | {three('pin')} | {three('undo')} | {three('redo')} | {flat('reopenMs')} | {flat('firstStepAfterReopenMs')} | {rows[0]['bytesPerSave']} | {rows[0]['recordBytes']} | {len(rows)} |")

print("\n## Every cell, first run\n")
print("| way | cell | save | flip | undo | redo | reopen ms | first read ms | first step after reopen ms | bytes per save | record bytes | ms to build the depth |")
print("| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |")
for way, table in (("plain", plain), ("original", orig), ("original", load("grid-original-deep")), ("keyed", keyed)):
    for key, v in table.items():
        print(f"| {way} | {key} | {cell(v,'save')} | {cell(v,'pin')} | {cell(v,'undo')} | {cell(v,'redo')} | {v['reopenMs']} | {v['firstReadMs']} | {v['firstStepAfterReopenMs']} | {v['bytesPerSave']} | {v['recordBytes']} | {v['buildMs']} |")
