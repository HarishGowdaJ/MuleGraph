"""One streaming pass over the IBM AML 45M file: rows / laundering per (day, payment format) and distinct-account counts per day. Usage: python -I ibm_stats.py <file.bz2> <out.json>"""
import bz2, json, sys
from collections import Counter

src, out = sys.argv[1], sys.argv[2]
rows, ml, accts = Counter(), Counter(), {}
cur = Counter(); n = 0
with bz2.open(src, "rt", encoding="utf8", errors="replace", newline="") as f:
    next(f)
    for line in f:
        p = line.rstrip("\n").split(",")
        if len(p) != 11:
            cur["bad_rows"] += 1; continue
        k = (p[0][:10], p[9]); rows[k] += 1; ml[k] += p[10] == "1"
        d = accts.setdefault(p[0][:10], set()); d.add(p[1] + p[2]); d.add(p[3] + p[4])
        cur[p[6]] += 1; n += 1
json.dump({"rows": {f"{d}|{f}": v for (d, f), v in rows.items()}, "laundering": {f"{d}|{f}": v for (d, f), v in ml.items() if v},
           "accounts_per_day": {d: len(s) for d, s in accts.items()}, "currencies": cur, "n": n}, open(out, "w"))
print("done", n)
