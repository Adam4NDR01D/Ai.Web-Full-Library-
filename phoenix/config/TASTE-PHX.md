# TASTE-PHX.md — Phoenix metro overlay (read AFTER TASTE.md)

**What this is.** A short overlay the Phoenix runner (`phoenix/tools/curate-zone.js`) appends after the
verbatim `TASTE.md` (Drive → Project Status → curation). **It does not change the taste.** The taxonomy,
schema, hard rules and voice in TASTE.md apply unchanged. This file only points them at the Phoenix
metro and records Adam's Phoenix-specific rules from the 2026-11-27 brief.

**Created:** 2026-11-27

---

## P1. AUDIENCE + GOAL

Locals, visitors and crew. A super cool, hip local map covering most of the Phoenix metro. Same
"elite local concierge" voice as TASTE.md §4.

## P2. ZONES (priority order) — bounding boxes live in `phoenix/config/zones.json`

| # | zone | gate |
|---|---|---|
| 1 | Downtown Phoenix | standard |
| 2 | Midtown Phoenix | standard |
| 3 | Warehouse District | standard |
| 4 | Downtown Tempe (ASU) | standard |
| 5 | Old Town Scottsdale | standard |
| 6 | Glendale / Westgate (stadium) | **game-day** |

TASTE.md hard rule 5 (respect the bounding box) applies per zone: a venue outside its zone box is
**flagged** (`needs_review: true`, `review_note: "outside <zone> box"`), not silently included or dropped.

## P3. THE GATES

- **standard (zones 1–5):** TASTE.md exactly as written — hidden gems, industry favourites, cultural hubs
  locals cherish; not tourist traps.
- **game-day (zone 6, Glendale / Westgate):** looser. This zone is used by locals from across the Valley on
  game and concert days, not just tourists. Keep: pre/post-game food, game-day and sports bars,
  tailgate-adjacent spots, standout chains (P4). Still apply hard rules 1–7 (never invent, cite or flag).
  Every Glendale row gets `needs_review: true` + `review_note: "Glendale Q&A pass"` because Adam runs a
  separate Q&A pass on this zone after the first run.

## P4. CHAINS

Include a chain **only if it is standout** (e.g. Yard House: strong menu, hundreds of taps).
Every multi-location brand carries **`chain: true`** and `needs_review: true` with a `review_note` naming
why it earns a pin. Nothing with `chain: true` is auto-approved; it goes on Adam's flagged list.
Arizona-only groups with a handful of locations are not "chains" for this rule; note them in `_note`.

## P5. HOURS

- `hours_weekly` per TASTE.md §2. **Holiday hours may stay `"?"`** (`holiday_hours: "?"`).
- **Never drop a venue for unknown hours.** No quotable hours → leave `hours_weekly` out, set
  `confidence: "likely"` or `"unverified"`, and keep the row.

## P6. ADDRESS (runner note — Phoenix has no geocoded store yet)

In LA the runner copies `address` / `lat` / `lng` from the store. Phoenix has no store, so:
`address` may come from (a) the candidate file (a curator page stated it) or (b) the venue's own page,
**with a verbatim quote** — same evidence gate as every other field. `lat` / `lng` stay `null` in the
proposal and are filled downstream by `phoenix/tools/to-dwntwn.py` against the US Census geocoder
(TASTE.md §2: "leave lat/lng null … geocoded downstream"). The model never supplies coordinates.

## P7. CURATOR DISCOVERY

Curators per zone live in `phoenix/data/curators.json` (the scrape list). `phoenix/tools/mine-curators.js`
fetches each curator URL and asks the local model to list the venues it names; a venue is kept only when
its name appears verbatim in the fetched text. New names append to the zone's candidate file as
`acquired_via: "curator-mine"`.
