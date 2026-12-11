"""Extract a time window of the IBM AML 45M file into the benchmark schema.

Usage: python -I ibm_extract.py <trans_3000p2_list.txt.bz2> <out.csv> <YYYY/MM/DD[,YYYY/MM/DD...]>

* keeps transfer-style formats only (ACH, Cheque, Cash, Wire): credit-card purchases and Reinvestment rows are dropped (Reinvestment has zero laundering tags);
* drops self-transfers; amounts are Amount Paid converted to USD with APPROXIMATE January 2019 rates (they only affect log-scaled amount features);
* accounts become ACC<7 digits> in order of first appearance; the IBM `Is Laundering` tag becomes scenario_label = ibm_laundering | normal and is used ONLY as ground truth.
The input is untrusted data: this script only splits lines on commas and never evaluates anything from the file.
"""
import bz2, csv, sys

FX = {"US Dollar": 1.0, "Euro": 1.14, "Yuan": 0.147, "Yen": 0.0092, "Rupee": 0.0143, "Bitcoin": 3800.0, "Australian Dollar": 0.72, "Brazil Real": 0.27, "Canadian Dollar": 0.75,
      "Mexican Peso": 0.052, "Ruble": 0.0147, "Saudi Riyal": 0.267, "Shekel": 0.275, "Swiss Franc": 1.01, "UK Pound": 1.28}
CH = {"ACH": "api_transfer", "Wire": "wire", "Cheque": "web", "Cash": "mobile"}
src, out, days = sys.argv[1], sys.argv[2], set(sys.argv[3].split(","))
ids: dict[str, str] = {}
aid = lambda k: ids.setdefault(k, f"ACC{len(ids):07d}")  # noqa: E731
n = kept = pos = skipped = 0
with bz2.open(src, "rt", encoding="utf8", errors="replace", newline="") as f, open(out, "w", newline="") as o:
    w = csv.writer(o); w.writerow(["transaction_id", "source_account", "destination_account", "amount", "currency", "timestamp", "channel", "scenario_label"])
    next(f)
    for line in f:
        n += 1
        p = line.rstrip("\n").split(",")
        if len(p) != 11 or p[0][:10] not in days or p[9] not in CH:
            continue
        a, b = p[1] + "-" + p[2], p[3] + "-" + p[4]
        fx = FX.get(p[8])
        if a == b or fx is None:
            skipped += 1; continue
        try:
            usd = float(p[7]) * fx
        except ValueError:
            skipped += 1; continue
        if usd <= 0:
            skipped += 1; continue
        kept += 1; pos += p[10] == "1"
        t = p[0].replace("/", "-").replace(" ", "T") + ":00Z"
        w.writerow([f"IBM{kept:08d}", aid(a), aid(b), f"{usd:.2f}", "USD", t, CH[p[9]], "ibm_laundering" if p[10] == "1" else "normal"])
print(f"read {n:,} rows; kept {kept:,} ({pos:,} laundering-tagged); skipped {skipped:,}; accounts {len(ids):,}")
