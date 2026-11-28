#!/usr/bin/env python3
"""
PHX/curation/tools/publish-phx.py — copy the DWNTWN.LA-format rows into the hyperlo.ca/PHX map's data file.

  python3 tools/publish-phx.py            # data/out/phoenix-events.json -> ../data/events.json (+ version.json)

Only rows with coordinates are published (a null-coordinate row has nowhere to sit on the map; it stays in
data/out with needs_geocode until an address is quoted and geocoded). Rows are never edited here.
"""
import json, os
from datetime import datetime, timezone, timedelta

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))     # PHX/curation
SRC = os.path.join(HERE, "data", "out", "phoenix-events.json")
DST = os.path.join(os.path.dirname(HERE), "data")                        # PHX/data
rows = json.load(open(SRC))
keep = [r for r in rows if isinstance(r.get("lat"), (int, float)) and isinstance(r.get("lng"), (int, float))]
os.makedirs(DST, exist_ok=True)
json.dump(keep, open(os.path.join(DST, "events.json"), "w"), indent=1, ensure_ascii=False)
now = datetime.now(timezone(timedelta(hours=-7)))                       # Arizona: MST all year
verified = sum(1 for r in keep if r.get("curation_confidence") == "verified")
json.dump({"generated": now.strftime("%y.%m.%d.%H.%M"), "rows": len(keep), "verified": verified,
           "note": "preview — includes unverified curator candidates" if verified < len(keep) else "approved rows"},
          open(os.path.join(DST, "version.json"), "w"))
print(f"publish-phx: {len(keep)} of {len(rows)} rows have coordinates -> PHX/data/events.json ({verified} verified)")
