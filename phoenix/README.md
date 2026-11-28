# hyperlo.ca/PHX/curation — Phoenix metro hyperlocal curation

The DWNTWN.LA curation template, pointed at the Phoenix metro. **The taste is unchanged.** The runner passes
Drive `Project Status/curation/TASTE.md` (CURATED VENUES PROMPT v3) to the model verbatim, then a short
Phoenix overlay (`config/TASTE-PHX.md`) that adds only the zones, the Glendale game-day gate, the chain rule
and the hours rule from Adam's 2026-11-27 brief.

**Split of work (GroundControl routing spec):** Claude did the judgment work: curator discovery, candidate
sourcing, this pipeline. **GroundControl** (local Ollama on the M1) does the bulk work: fetching every
venue page, drafting each row, verifying hours and address against verbatim quotes. Bulk curation uses
**zero Claude credits**.

## Run it (on the Mac)

```bash
cd phoenix
./run-groundcontrol.command          # mine curators → draft all 6 zones → open proposals/
# review proposals/<zone>-<date>.md, put an x in "approve" for the rows you want, then per file:
node tools/approve-zone.js proposals/downtown-phoenix-<date>.md
python3 tools/to-dwntwn.py           # approved seed → data/out/<zone>.json (DWNTWN.LA format, Census-geocoded)
python3 tools/publish-phx.py         # rows with coordinates → ../data/events.json (the /PHX map reads this)
```

Needs: Ollama running with `qwen3:30b-a3b` (fallback `qwen2.5:14b`), Node 18+, Python 3. TASTE.md is
autodiscovered in the Drive mount; otherwise set `TASTE_PATH=/path/to/TASTE.md`.

Preview before GroundControl runs: `python3 tools/to-dwntwn.py --from data/candidates`. This writes the
candidates as unverified DWNTWN.LA rows (`status: auto`, `hours_vary`, `holiday_hours: "?"`).

## What's where

| path | what |
|---|---|
| `config/zones.json` | 6 zones in priority order: bbox, gate, edges, ZIPs |
| `config/TASTE-PHX.md` | Phoenix overlay (read after TASTE.md; does not change it) |
| `config/QUEUE-PHX.md` | zone queue: `todo` → `proposed` → `approved` |
| `data/curators.json` | **curator scrape list**, per zone, with source links |
| `data/candidates/<zone>.json` | curator-sourced venue candidates (the runner's input) |
| `data/rejects.json` | closed / out-of-scope venues the research turned down, plus unreachable sources |
| `data/seed-phx.json` | approved rows (written only by `approve-zone.js`) |
| `data/out/<zone>.json` | **venue list per zone in the DWNTWN.LA data format** (`type: listing`, `confidence: hours`, `scope: phx`) |
| `output/CURATORS.md` / `curators-sources.csv` | curator list per zone with source links (CSV = hyperlo Sources-tab columns) |
| `output/REVIEW-FLAGGED.md` | **chains + borderline + weak-evidence picks for Adam** |
| `output/VENUES.md` | candidate list per zone at a glance |
| `tools/curate-zone.js` | the Phoenix twin of `curate-hood.js`: same evidence gate, proposes only |
| `tools/mine-curators.js` | fetches curator pages, extracts venue names (evidence-gated), appends candidates |
| `tools/approve-zone.js` | the only writer of the seed (twin of `curate-approve.js`) |
| `tools/to-dwntwn.py` | seed/proposal/candidates → DWNTWN.LA listing rows; geocodes; bbox check |
| `tools/build-from-research.py` | folds research JSON into the files above |
| `tools/lib.js` | fetch, HTML-to-text, evidence gate and Ollama client, copied verbatim from `curate-hood.js` |

## Rules carried from the brief

- Zones 1–5 use the standard Hyperlocal taste gate. **Glendale / Westgate** uses a looser game-day gate, and
  every Glendale row is flagged `Glendale Q&A pass` for the separate pass.
- **Chains** are included only if standout. Each one is `chain: true` and `needs_review`, and appears on
  REVIEW-FLAGGED.
- **Holiday hours** are `holiday_hours: "?"`. **No venue is dropped for unknown hours.** It gets
  `hours_vary` plus a typical window, and is kept.
- Every factual field must quote the fetched page verbatim or it is dropped (TASTE.md hard rules 1–2,
  enforced in code).

## Where this lives

`hyperlo.ca/PHX/` is the map, built from the dwntwn.la engine:
`node <dwntwn-la>/engine/build-view.js <dwntwn-la>/index.html PHX/view.json PHX`, with `scope: phx`.
`PHX/curation/` is this pipeline. The map is unlisted (`noindex` + `robots.txt`). The first copy of this
work is on the `Ai.Web-Full-Library-` session branch. This folder is now the one to edit.

**Preview map (2026-11-28):** `PHX/data/events.json` holds the 123 candidates that already geocode, as
**unverified** rows (`status: auto`). The other 151 have no street address yet; they stay in
`data/out/` with `needs_geocode` until GroundControl quotes an address from each venue's own page. Re-run
`to-dwntwn.py` and then `publish-phx.py` after each approval round.

## Status — 2026-11-27 (first pass, Claude research)

| zone | candidates | music + nightlife | chains | borderline |
|---|---|---|---|---|
| Downtown Phoenix | 96 | 37 | 4 | 26 |
| Midtown Phoenix | 24 | 2 | 1 | 9 |
| Warehouse District | 11 | 7 | 0 | 6 |
| Downtown Tempe (ASU) | 43 | 18 | 2 | 18 |
| Old Town Scottsdale | 66 | 26 | 1 | 29 |
| Glendale / Westgate | 34 | 7 | 12 | 23 |
| **total** | **274** | | **20** | **95** |

78 curators. 23 rejects (closed or not open), including Bar Smith, Monarch Theatre, Shady Park, Darkstar,
Low Key Piano Bar, Gordon Biersch Westgate, Flanker and VAI Resort (not open yet).

**Caveat:** this session's network blocked direct page fetches (phoenixnewtimes.com, dtphx.org,
theinfatuation.com, phoenixmag.com, experiencescottsdale.com, downtowntempe.com), so every candidate comes
from search-result evidence. `data/out/` is therefore a **preview** (`status: auto`, `curation_confidence:
unverified`, no coordinates) until GroundControl fetches each page on the Mac and Adam approves. Thin spots
for `mine-curators.js` to fill: Midtown music and nightlife, the Warehouse District, the Downtown Phoenix Inc.
directory, the New Times "100 best bars" list, film, theater, fitness and record shops. Downtown also has a
house/techno club gap since Bar Smith and Monarch closed.
