# Phoenix Hyperlocal — research brief (shared by every research agent)

Today is 2026-11-27. You are sourcing inputs for a hip, curated local map of the Phoenix metro
(audience: locals, visitors, and film/TV crew). The map's taste: an elite local concierge, culture
critic, sports fan and nightlife guru who knows the hidden gems, industry favourites and cultural hubs
locals actually cherish — NOT tourist traps. Standing places only (venues), not dated events.

## Your two jobs

1. **Curators** — find WHO writes about / posts about your zone(s): publications, named writers,
   newsletters, Instagram/TikTok accounts, neighbourhood groups, BIDs/district associations, venue
   calendars, podcasts, Reddit communities. Every curator needs at least one `source_links` URL you
   actually saw (search result or fetched page) proving they cover the zone. Note how a scraper could
   ingest them (`rss`, `html`, `instagram-manual`, `newsletter`, `calendar-html`, `api`).
2. **Candidate venues** — the places those curators rate. For each: name, taxonomy category, zone,
   street address and official website IF a page you saw states them, and `cited_by` (curator + the
   article/post URL that mentions it). Do NOT verify hours — a local model does that later.
   Aim for breadth across every taxonomy key that applies, with extra depth (8–12+) in `music` and
   `nightlife` spanning genres (house, techno, jazz, hip hop, Latin, punk/metal, country, soul, DJ bars,
   vinyl/record shops), and note best nights if a source says so.

## Hard rules
- **Never invent.** No venue, address, URL, handle or writer you did not see in a source. If unsure,
  leave the field empty ("") and say why in `notes`.
- If a source says a place is **permanently closed**, put it in `rejects`, not candidates.
- **Chains:** include a chain ONLY if it is genuinely standout (e.g. Yard House — strong menu, hundreds
  of taps). Mark every multi-location brand `"chain": true` with a `chain_note` on why it earns a spot.
  Local mini-chains (2–5 Arizona-only locations, e.g. a local group's second spot) → `chain: false` but
  mention it in `notes`.
- **Borderline** picks (touristy, uncertain fit, outside the zone edge, uncertain status) → set
  `borderline_note`.
- Unknown hours are fine. Never drop a venue because you could not find hours.
- Report sources you could not reach in `blocked_sources` with the actual error.

## Taxonomy keys (use only these)
coffee, food (cuisine required — give your best cited cuisine), music (genres), nightlife (genres or []),
happyhour, comedy, market, fitness, art, immersive, massage, film, theater, community, workshop, sports,
dispensary, vista (murals/landmarks/sunset photo ops), openmic

## Zones (approximate boxes; a venue just outside an edge → borderline_note)
1. Downtown Phoenix — 7th Ave to 7th St, McDowell Rd south to Jefferson St (incl. Roosevelt Row,
   Evans Churchill, the core, CityScape, Footprint Center, Chase Field edge).
2. Midtown Phoenix — Central Ave corridor, McDowell Rd north to Indian School Rd, ~7th Ave to 7th St
   (Phoenix Art Museum, Heard Museum, Park Central, Encanto edge).
3. Warehouse District — south of Jefferson to the rail tracks / Lincoln St, ~7th Ave to 7th St
   (Chase Field neighbourhood; the old produce warehouses).
4. Downtown Tempe (ASU) — Mill Ave district, Tempe Town Lake south to Apache Blvd, ~Priest Dr to Rural Rd.
5. Old Town Scottsdale — Camelback Rd south to Osborn Rd, ~68th St to Miller/Hayden Rd
   (Entertainment District, Arts District, 5th Ave, Fashion Square edge).
6. Glendale / Westgate (game-day zone) — State Farm Stadium, Desert Diamond Arena, Westgate
   Entertainment District, Loop 101 at Glendale Ave–Bethany Home. LOOSER gate here: game-day bars,
   pre/post-game food, sports bars and standout chains that locals from across the valley actually use.

## Output — write ONE JSON file (path given in your prompt), exactly this shape:
```json
{
  "agent": "<your label>",
  "generated": "2026-11-27",
  "curators": [
    {"name": "", "type": "publication|writer|newsletter|instagram|tiktok|neighborhood-group|bid|venue-calendar|podcast|reddit|other",
     "zones": ["Downtown Phoenix"], "handle_or_url": "", "source_links": ["https://..."],
     "coverage": "what they cover", "ingest": "rss|html|instagram-manual|newsletter|calendar-html|api",
     "paywall": false, "active": "yes|unclear", "notes": ""}
  ],
  "candidates": [
    {"name": "", "category": "", "also": [], "zone": "", "address": "", "website": "",
     "cuisine": "", "genres": [], "best_nights": "",
     "cited_by": [{"curator": "", "url": ""}],
     "chain": false, "chain_note": "", "borderline_note": "", "notes": ""}
  ],
  "rejects": [{"name": "", "zone": "", "why": "", "url": ""}],
  "blocked_sources": [{"url": "", "error": ""}]
}
```
Validate the file parses as JSON before you finish (e.g. `python3 -m json.tool <file> > /dev/null`).
Your final message: 5–10 lines — counts per zone, the strongest curators, anything blocked. No dumps.
