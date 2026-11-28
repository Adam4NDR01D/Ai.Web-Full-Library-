# Curation Queue — Phoenix metro (hyperlo.ca/PHX)

Status values: `todo` → `proposed` (GroundControl drafted rows) → `approved` (rows merged into data/seed-phx.json).
`node tools/curate-zone.js` takes the first `todo` row, top to bottom (`--all` runs every `todo`). Edit freely; keep the table shape.

| zone | key | status | last run | rows proposed | rows approved |
|---|---|---|---|---|---|
| Downtown Phoenix | `downtown-phoenix` | todo | — | 0 | 0 |
| Midtown Phoenix | `midtown-phoenix` | todo | — | 0 | 0 |
| Warehouse District | `warehouse-district` | todo | — | 0 | 0 |
| Downtown Tempe (ASU) | `downtown-tempe` | todo | — | 0 | 0 |
| Old Town Scottsdale | `old-town-scottsdale` | todo | — | 0 | 0 |
| Glendale / Westgate (game day) | `glendale-westgate` | todo | — | 0 | 0 |
| Uptown / Melrose | `uptown-melrose` | todo | — | 0 | 0 |
| Grand Ave / Roosevelt | `grand-ave` | todo | — | 0 | 0 |
| Arcadia / Biltmore | `arcadia-biltmore` | todo | — | 0 | 0 |
| Downtown Mesa | `downtown-mesa` | todo | — | 0 | 0 |
| Downtown Chandler | `downtown-chandler` | todo | — | 0 | 0 |

_Zones 7–11 added 2026-11-28 (Adam). Curators seeded (local-first: 12 guide pages, `data/research/zones-7-11.json`); `mine-curators.js` turns them into candidates on GroundControl, then `curate-zone.js --all` drafts them after zones 1–6._
