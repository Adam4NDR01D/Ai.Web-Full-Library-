#!/usr/bin/env python3
"""
phoenix/tools/build-from-research.py — fold research JSON files into the Phoenix curation inputs + review docs.

  python3 tools/build-from-research.py <research-dir>

Reads every *.json in <research-dir> (shape: BRIEF.md — curators / candidates / rejects / blocked_sources) and writes:
  data/curators.json              the scrape list mine-curators.js reads (deduped, zones unioned)
  data/candidates/<zone>.json     curate-zone.js input, one per zone (deduped, citations merged)
  data/rejects.json               closed / out-of-scope venues the research turned down
  output/CURATORS.md              curator list per zone with source links (for Adam)
  output/curators-sources.csv     same, in the hyperlo Sources-tab column order
  output/REVIEW-FLAGGED.md        chains + borderline + weak-evidence picks for Adam's review
  output/VENUES.md                per-zone candidate list at a glance
Re-runnable: candidates already in data/candidates keep their extra citations (merge, never overwrite).
"""
import csv, glob, json, os, re, sys
from collections import Counter, defaultdict
from datetime import date

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ZONES = json.load(open(os.path.join(ROOT, "config", "zones.json")))["zones"]
BY_KEY = {z["key"]: z for z in ZONES}
TAXO = {"coffee", "food", "music", "nightlife", "happyhour", "comedy", "market", "fitness", "art", "immersive", "massage",
        "film", "theater", "community", "workshop", "sports", "dispensary", "vista", "openmic"}
TODAY = date.today().isoformat()


def norm(s):
    s = re.sub(r"^the\s+", "", str(s or "").lower().replace("&", " and "))
    return re.sub(r"[^a-z0-9]+", " ", s).strip()


def zone_key(z):
    n = norm(z)
    for k, zz in BY_KEY.items():
        if n == norm(k) or n == norm(zz["name"]) or norm(zz["name"]).startswith(n):
            return k
    for k, words in (("warehouse-district", ["warehouse"]), ("midtown-phoenix", ["midtown"]), ("downtown-tempe", ["tempe", "asu"]),
                     ("old-town-scottsdale", ["scottsdale"]), ("glendale-westgate", ["glendale", "westgate"]),
                     ("downtown-phoenix", ["downtown phoenix", "roosevelt", "dtphx"])):
        if any(w in n for w in words):
            return k
    return None


src_dir = sys.argv[1] if len(sys.argv) > 1 else "."
files = sorted(f for f in glob.glob(os.path.join(src_dir, "*.json")))
cur, cand, rejects, blocked, problems = {}, defaultdict(dict), [], [], []

for f in files:
    try:
        j = json.load(open(f))
    except Exception as e:  # noqa: BLE001
        problems.append(f"{os.path.basename(f)}: does not parse ({e})")
        continue
    agent = j.get("agent") or os.path.basename(f)[:-5]
    for c in j.get("curators", []):
        k = norm(c.get("name"))
        if not k:
            continue
        m = cur.setdefault(k, {**c, "zones": [], "source_links": [], "found_by": []})
        for z in c.get("zones") or []:
            zk = zone_key(z) or ("metro-wide" if norm(z) in ("all", "all zones", "metro", "phoenix metro", "valley wide", "valley") else None)
            name = BY_KEY[zk]["name"] if zk in BY_KEY else (zk or z)
            if name not in m["zones"]:
                m["zones"].append(name)
        for u in c.get("source_links") or []:
            if u and u not in m["source_links"]:
                m["source_links"].append(u)
        for fld in ("handle_or_url", "coverage", "ingest", "type", "notes"):
            if not m.get(fld) and c.get(fld):
                m[fld] = c[fld]
        if agent not in m["found_by"]:
            m["found_by"].append(agent)
    for v in j.get("candidates", []):
        zk = zone_key(v.get("zone"))
        if not zk:
            problems.append(f"{agent}: '{v.get('name')}' has unknown zone '{v.get('zone')}'")
            continue
        k = norm(v.get("name"))
        if not k:
            continue
        m = cand[zk].get(k)
        if not m:
            m = cand[zk][k] = {"name": v["name"], "category": "", "also": [], "zone": BY_KEY[zk]["name"], "address": "", "website": "",
                               "cuisine": "", "genres": [], "best_nights": "", "cited_by": [], "chain": False, "chain_note": "",
                               "borderline_note": "", "notes": "", "acquired_via": "claude-research", "found_by": []}
        for fld in ("category", "address", "website", "cuisine", "best_nights", "chain_note", "borderline_note"):
            if not m[fld] and v.get(fld):
                m[fld] = v[fld]
        if v.get("notes") and v["notes"] not in m["notes"]:
            m["notes"] = (m["notes"] + " / " if m["notes"] else "") + v["notes"]
        for g in v.get("genres") or []:
            if g not in m["genres"]:
                m["genres"].append(g)
        for a in v.get("also") or []:
            if a in TAXO and a not in m["also"]:
                m["also"].append(a)
        for c in v.get("cited_by") or []:
            if c.get("url") and all(x["url"] != c["url"] for x in m["cited_by"]):
                m["cited_by"].append({"curator": c.get("curator", ""), "url": c["url"]})
        m["chain"] = m["chain"] or bool(v.get("chain"))
        if agent not in m["found_by"]:
            m["found_by"].append(agent)
    rejects += [{**r, "found_by": agent} for r in j.get("rejects", [])]
    blocked += [{**b, "found_by": agent} for b in j.get("blocked_sources", [])]

# a reject (closed / not open) beats a candidate with the same name in the same zone: TASTE.md rule 8 says a
# permanently closed room is not a standing pin. It is removed from the candidate file and stays listed under
# "Rejects" in REVIEW-FLAGGED.md with its evidence, so nothing disappears silently.
removed_closed = []
for r in rejects:
    zk, k = zone_key(r.get("zone")), norm(r.get("name"))
    if zk in cand and k in cand[zk]:
        removed_closed.append((BY_KEY[zk]["name"], cand[zk].pop(k)["name"]))
        r["was_candidate"] = True

# Adam-approved zone moves (config/zone-overrides.json) win over where the research filed a venue
_ov = os.path.join(ROOT, "config", "zone-overrides.json")
if os.path.exists(_ov):
    for vname, dest in json.load(open(_ov)).get("moves", {}).items():
        for zk in list(cand):
            k = norm(vname)
            if zk != dest and k in cand[zk]:
                c = cand[zk].pop(k)
                c["zone"] = BY_KEY[dest]["name"]
                cand[dest][k] = c

# one venue cited for two zones: keep it in the higher-priority zone, note the other (bbox check settles it)
first = {}
for z in ZONES:
    for k in list(cand.get(z["key"], {})):
        if k in first:
            keep = cand[first[k]][k]
            keep["borderline_note"] = (keep["borderline_note"] + f" / also cited for {z['name']} — zone settled by the geocode box check").strip(" /")
            for c in cand[z["key"]].pop(k)["cited_by"]:
                if all(x["url"] != c["url"] for x in keep["cited_by"]):
                    keep["cited_by"].append(c)
        else:
            first[k] = z["key"]

# ── write the inputs ─────────────────────────────────────────────────────────
os.makedirs(os.path.join(ROOT, "data", "candidates"), exist_ok=True)
os.makedirs(os.path.join(ROOT, "output"), exist_ok=True)
for z in ZONES:
    p = os.path.join(ROOT, "data", "candidates", z["key"] + ".json")
    old = {norm(c["name"]): c for c in json.load(open(p)).get("candidates", [])} if os.path.exists(p) else {}
    rows = []
    for k, c in sorted(cand.get(z["key"], {}).items(), key=lambda kv: (kv[1]["category"] or "zz", kv[0])):
        if c["category"] not in TAXO:
            c["notes"] = (c["notes"] + " / " if c["notes"] else "") + f"category '{c['category']}' is not a taxonomy key"
        if k in old:   # keep citations mined later
            for x in old[k].get("cited_by", []):
                if all(y["url"] != x["url"] for y in c["cited_by"]):
                    c["cited_by"].append(x)
        rows.append(c)
    # keep only what GroundControl mined later; research rows are rebuilt from the research files every run
    gone = {norm(n) for _, n in removed_closed}
    rows += [c for k, c in old.items() if k not in cand.get(z["key"], {}) and c.get("acquired_via") == "curator-mine" and k not in gone]
    json.dump({"zone": z["key"], "name": z["name"], "gate": z["gate"], "updated": TODAY, "candidates": rows},
              open(p, "w"), indent=1, ensure_ascii=False)

curators = sorted(cur.values(), key=lambda c: (min([next((z["priority"] for z in ZONES if z["name"] == n), 9) for n in c["zones"]] or [9]), c["name"].lower()))
json.dump({"_doc": "Phoenix curator scrape list. mine-curators.js fetches source_links of html/rss/calendar-html curators; instagram/newsletter are manual-follow.",
           "updated": TODAY, "curators": curators}, open(os.path.join(ROOT, "data", "curators.json"), "w"), indent=1, ensure_ascii=False)
json.dump({"updated": TODAY, "rejects": rejects, "blocked_sources": blocked}, open(os.path.join(ROOT, "data", "rejects.json"), "w"), indent=1, ensure_ascii=False)

# ── CURATORS.md + csv ────────────────────────────────────────────────────────
md = [f"# Phoenix curators — per zone", "", f"Built {TODAY} from Claude research. {len(curators)} curators. "
      "This is the scrape list (`data/curators.json`): `mine-curators.js` on GroundControl fetches every `html` / `rss` / "
      "`calendar-html` source; `instagram-manual` and `newsletter` entries are follow-by-hand.", ""]
for zname in [z["name"] for z in ZONES] + ["metro-wide"]:
    rows = [c for c in curators if zname in c["zones"]]
    if not rows:
        continue
    md += [f"## {zname} ({len(rows)})", "", "| curator | type | handle / site | covers | ingest | source links |", "|---|---|---|---|---|---|"]
    for c in rows:
        links = " · ".join(f"[{i + 1}]({u})" for i, u in enumerate(c["source_links"][:5]))
        md.append(f"| **{c['name']}** | {c.get('type', '')} | {c.get('handle_or_url', '')} | {str(c.get('coverage', '')).replace('|', '/')[:140]} | "
                  f"{c.get('ingest', '')} | {links} |")
    md.append("")
open(os.path.join(ROOT, "output", "CURATORS.md"), "w").write("\n".join(md) + "\n")
with open(os.path.join(ROOT, "output", "curators-sources.csv"), "w", newline="") as fh:
    w = csv.writer(fh)
    w.writerow(["Name", "Type", "Geo", "URL | handle", "Coverage", "Paywall", "Status", "Ingest", "Added", "Source links"])
    for c in curators:
        w.writerow([c["name"], c.get("type", ""), "Geo - " + " / ".join(c["zones"]), c.get("handle_or_url", ""), c.get("coverage", ""),
                    "Yes" if c.get("paywall") else "No", "Active" if c.get("active", "yes") == "yes" else "Unclear", c.get("ingest", ""),
                    TODAY, " ".join(c["source_links"])])

# ── REVIEW-FLAGGED.md ────────────────────────────────────────────────────────
allc = [(z, c) for z in ZONES for c in cand.get(z["key"], {}).values()]
chains = [(z, c) for z, c in allc if c["chain"]]
border = [(z, c) for z, c in allc if c["borderline_note"] and not c["chain"]]
weak = [(z, c) for z, c in allc if not c["cited_by"] or c["category"] not in TAXO]
R = ["# Phoenix — flagged for Adam's review", "",
     f"Built {TODAY}. Tick / strike in place, or tell Claude. Nothing here is live; GroundControl drafts each row with "
     "evidence before anything ships. Glendale's full list also gets its own Q&A pass after the first run.", "",
     f"- **{len(chains)}** chains (`chain: true`) — standout-only rule", f"- **{len(border)}** borderline picks",
     f"- **{len(weak)}** weak-evidence rows (no curator citation, or off-taxonomy category)",
     f"- **{len(rejects)}** rejects the research turned down (closed / not open). {len(removed_closed)} of them had also been "
     f"proposed as candidates and were removed: {', '.join(n for _, n in removed_closed) or 'none'}", ""]
for title, rows, note in (("Chains", chains, "chain_note"), ("Borderline", border, "borderline_note"), ("Weak evidence", weak, "notes")):
    R += [f"## {title} ({len(rows)})", "", "| zone | venue | category | why it's here | cited by |", "|---|---|---|---|---|"]
    for z, c in rows:
        cites = " · ".join(f"[{x['curator'][:28] or 'src'}]({x['url']})" for x in c["cited_by"][:3]) or "—"
        why = c.get(note) or c.get("borderline_note") or c.get("notes") or ""
        R.append(f"| {z['name']} | **{c['name']}** | {c['category']} | {str(why).replace('|', '/')[:220]} | {cites} |")
    R.append("")
R += ["## Rejects (not in the candidate files)", "", "| zone | venue | why | source |", "|---|---|---|---|"]
for r in rejects:
    R.append(f"| {r.get('zone', '')} | {r.get('name', '')} | {str(r.get('why', '')).replace('|', '/')[:200]} | {r.get('url', '')} |")
R.append("")
open(os.path.join(ROOT, "output", "REVIEW-FLAGGED.md"), "w").write("\n".join(R) + "\n")

# ── VENUES.md ────────────────────────────────────────────────────────────────
V = ["# Phoenix — candidate venues per zone", "", f"Built {TODAY}. **Status: candidates (unverified)** — sourced from curators by Claude; "
     "GroundControl verifies hours/address per venue (`curate-zone.js`) and Adam approves. Per-zone DWNTWN.LA-format files: `data/out/`.", ""]
V += ["| zone | candidates | music + nightlife | chains | borderline | top categories |", "|---|---|---|---|---|---|"]
for z in ZONES:
    rows = list(cand.get(z["key"], {}).values())
    cc = Counter(c["category"] for c in rows)
    V.append(f"| {z['name']} | {len(rows)} | {cc['music'] + cc['nightlife']} | {sum(c['chain'] for c in rows)} | "
             f"{sum(1 for c in rows if c['borderline_note'])} | {', '.join(f'{k} {n}' for k, n in cc.most_common(6))} |")
V.append("")
for z in ZONES:
    rows = sorted(cand.get(z["key"], {}).values(), key=lambda c: (c["category"], c["name"].lower()))
    V += [f"## {z['name']} ({len(rows)})", "", "| venue | category | detail | address | flags | cited by |", "|---|---|---|---|---|---|"]
    for c in rows:
        detail = c["cuisine"] if c["category"] == "food" else ", ".join(c["genres"][:4])
        flags = " ".join(x for x in ("⛓ chain" if c["chain"] else "", "◐ borderline" if c["borderline_note"] else "") if x)
        cites = " · ".join(f"[{i + 1}]({x['url']})" for i, x in enumerate(c["cited_by"][:3])) or "—"
        V.append(f"| **{c['name']}** | {c['category']} | {detail} | {c['address']} | {flags} | {cites} |")
    V.append("")
open(os.path.join(ROOT, "output", "VENUES.md"), "w").write("\n".join(V) + "\n")

print(f"research files: {len(files)} | curators {len(curators)} | candidates {sum(len(v) for v in cand.values())} "
      f"({', '.join(f'{k} {len(cand.get(k, {}))}' for k in BY_KEY)}) | chains {len(chains)} | borderline {len(border)} | "
      f"weak {len(weak)} | rejects {len(rejects)} | blocked {len(blocked)}")
for p in problems:
    print("  !", p)
