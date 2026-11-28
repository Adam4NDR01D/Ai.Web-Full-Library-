#!/usr/bin/env python3
"""
phoenix/tools/to-dwntwn.py — curated Phoenix rows -> DWNTWN.LA data format (events.json listing records)

Input : data/seed-phx.json (approved rows)          default
        --from proposals/<zone>-<date>.json         preview an un-approved proposal
        --from data/candidates                      preview straight from the candidate files (unverified)
Output: data/out/<zone>.json  (one file per zone)   + data/out/phoenix-events.json (all zones, ids unique)

Each record is a DWNTWN.LA `type: "listing"` row (same shape as the dwntwn.la store / hyperlo merge_*.py):
confidence "hours" (the engine's venue-listing marker), hour/endHour/time/end/recurring_days derived from
hours_weekly, scope "phx", hood = zone name, plus the curation fields (curated_id, curation_confidence,
vibe, standout, best_nights, cuisine, genres, chain, needs_review, review_note, holiday_hours "?").

Geocoding: US Census onelineaddress (free, no key), cached in data/geocode-cache.json. A row that does not
geocode keeps lat/lng null + needs_geocode true (never dropped). A geocoded row outside its zone bbox gets
needs_review + "outside <zone> box" (TASTE-PHX P2). --no-geocode skips the network entirely.

  python3 tools/to-dwntwn.py [--from PATH] [--no-geocode]
"""
import json, os, re, sys, time, urllib.parse, urllib.request
from datetime import date

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ZONES = {z["key"]: z for z in json.load(open(os.path.join(ROOT, "config", "zones.json")))["zones"]}
CACHE_P = os.path.join(ROOT, "data", "geocode-cache.json")
OUT = os.path.join(ROOT, "data", "out")
DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"]          # index = JS getDay()
# flat fallback windows when a venue has no quotable hours (mirrors the hyperlo *_venues.py defaults)
DEFAULT_WINDOW = {"coffee": (7, 15), "food": (11, 22), "music": (19, 25), "nightlife": (17, 26), "happyhour": (15, 18),
                  "comedy": (19, 23), "market": (8, 13), "fitness": (6, 20), "art": (10, 17), "immersive": (10, 21),
                  "massage": (10, 20), "film": (12, 23), "theater": (19, 22), "community": (9, 18), "workshop": (10, 18),
                  "sports": (11, 23), "dispensary": (8, 22), "vista": (6, 20), "openmic": (19, 23)}

args = sys.argv[1:]
SRC = args[args.index("--from") + 1] if "--from" in args else os.path.join(ROOT, "data", "seed-phx.json")
NO_GEO = "--no-geocode" in args
TODAY = date.today().isoformat()


def load_rows(src):
    if os.path.isdir(src):
        rows = []
        for f in sorted(os.listdir(src)):
            if not f.endswith(".json"):
                continue
            j = json.load(open(os.path.join(src, f)))
            key = j.get("zone") or f[:-5]
            for c in j.get("candidates", []):
                rows.append({"curated_id": "phx-" + key.split("-")[0] + "-" + re.sub(r"[^a-z0-9]+", "-", c["name"].lower()).strip("-"),
                             "name": c["name"], "category": c.get("category") or "", "also": c.get("also") or [],
                             "address": c.get("address") or "", "zone": key, "hood": ZONES[key]["name"],
                             "city": ZONES[key]["city_tokens"][0], "website": c.get("website") or "",
                             "cuisine": c.get("cuisine") or "", "genres": c.get("genres") or [], "best_nights": c.get("best_nights") or "",
                             "source_url": (c.get("cited_by") or [{}])[0].get("url", ""), "cited_by": c.get("cited_by") or [],
                             "chain": bool(c.get("chain")), "confidence": "unverified", "holiday_hours": "?",
                             "acquired_via": c.get("acquired_via") or "curated", "last_checked": TODAY,
                             "_chain_note": c.get("chain_note", ""), "_borderline": c.get("borderline_note", "")})
        return rows
    j = json.load(open(src))
    return j.get("rows", j if isinstance(j, list) else [])


# ── hours ─────────────────────────────────────────────────────────────────────
T = re.compile(r"(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m?\.?", re.I)


def to_h(m):
    h = int(m.group(1)) % 12 + (12 if m.group(3).lower() == "p" else 0)
    return h + (int(m.group(2) or 0) / 60)


def span(day_text):
    """'7:00 AM – 6:00 PM, 9 PM - 2 AM' -> (open_hour, close_hour_ext) or None. Close past midnight -> +24."""
    if not day_text or re.search(r"closed", day_text, re.I):
        return None
    if re.search(r"24\s*h", day_text, re.I):
        return (0, 24)
    times = list(T.finditer(day_text))
    if len(times) < 2:
        return None
    o, c = to_h(times[0]), to_h(times[-1])
    if c <= o:
        c += 24
    return (o, c)


def fmt(h):
    h = h % 24
    hh, mm = int(h), int(round((h - int(h)) * 60))
    return f"{(hh % 12) or 12}:{mm:02d} {'AM' if hh < 12 else 'PM'}"


# ── geocode ───────────────────────────────────────────────────────────────────
cache = json.load(open(CACHE_P)) if os.path.exists(CACHE_P) else {}


def geo_query(addr, city):
    """Normalise for the Census matcher: drop periods and suite numbers; add '<city>, AZ' when the address has no city."""
    q = re.sub(r"\.", "", addr or "").strip()
    q = re.sub(r"\s*(#|\bSte\b|\bSuite\b|\bUnit\b)\s*[\w-]+", "", q, flags=re.I)
    if not re.search(r"\bAZ\b|Arizona", q, re.I):
        q = q.rstrip(", ") + (f", {city}" if city and city.lower() not in q.lower() else "") + ", AZ"
    return q


def geocode(addr, city=""):
    if not addr or not re.search(r"\d", addr):
        return None
    addr = geo_query(addr, city)
    if addr in cache:
        return cache[addr]
    if NO_GEO:
        return None
    url = ("https://geocoding.geo.census.gov/geocoder/locations/onelineaddress?benchmark=Public_AR_Current&format=json&address="
           + urllib.parse.quote(addr))
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "hyperlo-phx-curation"}), timeout=30) as r:
            m = json.load(r)["result"]["addressMatches"]
        hit = [m[0]["coordinates"]["y"], m[0]["coordinates"]["x"], m[0].get("matchedAddress", "")] if m else None
    except Exception as e:  # noqa: BLE001 — a failed geocode never drops a row
        print("  ! geocode failed:", addr, "—", e)
        return None
    cache[addr] = hit
    time.sleep(0.3)
    return hit


def in_box(z, lat, lng):
    s, w, n, e = ZONES[z]["bbox"]
    return s <= lat <= n and w <= lng <= e


def convert(r, rid):
    zone = r.get("zone") or ""
    cat = r.get("category") or "food"
    hw = r.get("hours_weekly") or {}
    spans = {d: span(hw.get(d, "")) for d in DAYS}
    open_days = [i for i, d in enumerate(DAYS) if spans[d]]
    flags = [x for x in (r.get("review_note") or "").split(" | ") if x]
    rec = {"id": rid, "type": "listing", "confidence": "hours", "status": "verified" if r.get("confidence") == "verified" else "auto",
           "curation_confidence": r.get("confidence", "unverified"), "curated_id": r["curated_id"], "acquired_via": r.get("acquired_via", "curated"),
           "name": r["name"], "venue": r["name"], "category": cat}
    if r.get("also"):
        rec["also"] = r["also"]
    rec.update({"address": r.get("address", ""), "hood": re.sub(r"\s*\(.*\)\s*", "", r.get("hood") or ZONES.get(zone, {}).get("name", "")), "zone": zone,
                "city": r.get("city") or (ZONES[zone]["city_tokens"][0] if zone in ZONES else ""), "scope": "phx"})
    z = re.search(r"\b(85\d{3})\b", rec["address"])
    if z:
        rec["zip"] = z.group(1)
    if hw and open_days:
        o = min(spans[DAYS[i]][0] for i in open_days)
        c = max(spans[DAYS[i]][1] for i in open_days)
        rec.update({"hour": int(o), "endHour": int(c + 0.999), "time": fmt(o), "end": fmt(c), "recurring_days": open_days, "hours_weekly": hw})
        if r.get("hours_verified"):
            rec["hours_verified"] = r["hours_verified"]
    else:
        o, c = DEFAULT_WINDOW.get(cat, (10, 20))
        rec.update({"hour": o, "endHour": c, "time": fmt(o), "end": fmt(c), "recurring_days": [0, 1, 2, 3, 4, 5, 6],
                    "hours_vary": True, "_note": "hours vary — typical range shown; tap for details"})
    rec["holiday_hours"] = r.get("holiday_hours", "?")
    for k in ("hours_note", "late_until", "cuisine", "genres", "vibe", "standout", "best_nights", "game_day", "website"):
        if r.get(k):
            rec[k] = r[k]
    tags = [cat] + ([r["cuisine"].lower()] if r.get("cuisine") else []) + [g.lower() for g in r.get("genres") or []] + [rec["hood"].lower(), rec["city"].lower()]
    rec["tags"] = list(dict.fromkeys(t for t in tags if t))
    src = r.get("source_url") or r.get("website") or ""
    rec["source"] = re.sub(r"^www\.", "", urllib.parse.urlparse(src).netloc) if src else "curated"
    rec["source_url"] = src
    rec["ticket_url"] = r.get("website") or src
    if r.get("cited_by"):
        rec["sources"] = [{"curator": c.get("curator"), "url": c.get("url")} for c in r["cited_by"]]
    g = geocode(rec["address"], rec["city"])
    if g:
        rec["lat"], rec["lng"] = round(g[0], 6), round(g[1], 6)
        if zone in ZONES and not in_box(zone, rec["lat"], rec["lng"]):
            inside = [z2["name"] for k2, z2 in ZONES.items() if k2 != zone and in_box(k2, rec["lat"], rec["lng"])]
            flags.append(f"outside {ZONES[zone]['name']} box" + (f" — sits in {inside[0]}; move?" if inside else ""))
    else:
        rec["lat"], rec["lng"], rec["needs_geocode"] = None, None, True
    rec["chain"] = bool(r.get("chain"))
    if r.get("_chain_note") and rec["chain"]:
        flags.append("chain: " + r["_chain_note"])
    elif rec["chain"] and not any(f.startswith("chain") for f in flags):
        flags.append("chain")
    if r.get("_borderline"):
        flags.append("borderline: " + r["_borderline"])
    if zone == "glendale-westgate" and "Glendale Q&A pass" not in flags:
        flags.append("Glendale Q&A pass")
    if flags:
        rec["needs_review"], rec["review_note"] = True, " | ".join(dict.fromkeys(flags))
    rec["brick_mortar"] = cat in ("nightlife", "music") or None
    if rec["brick_mortar"] is None:
        del rec["brick_mortar"]
    rec["last_checked"] = r.get("last_checked", TODAY)
    return rec


rows = load_rows(SRC)
os.makedirs(OUT, exist_ok=True)
allrecs, by_zone = [], {}
for i, r in enumerate(rows, 1):
    rec = convert(r, 900000 + i)          # 900000+ keeps Phoenix ids clear of the LA store's ids
    allrecs.append(rec)
    by_zone.setdefault(rec["zone"], []).append(rec)
for z, recs in by_zone.items():
    json.dump(recs, open(os.path.join(OUT, f"{z}.json"), "w"), indent=1, ensure_ascii=False)
json.dump(allrecs, open(os.path.join(OUT, "phoenix-events.json"), "w"), indent=1, ensure_ascii=False)
if not NO_GEO:
    json.dump(cache, open(CACHE_P, "w"), indent=1)
print(f"to-dwntwn: {len(allrecs)} listing rows from {os.path.relpath(SRC, ROOT)} -> data/out/ "
      f"({', '.join(f'{k} {len(v)}' for k, v in sorted(by_zone.items(), key=lambda kv: ZONES.get(kv[0], {}).get('priority', 9)))})")
print(f"  geocoded {sum(1 for r in allrecs if r['lat'] is not None)}, needs_geocode {sum(1 for r in allrecs if r.get('needs_geocode'))}, "
      f"flagged {sum(1 for r in allrecs if r.get('needs_review'))}, chains {sum(1 for r in allrecs if r['chain'])}")
