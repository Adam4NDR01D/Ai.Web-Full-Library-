#!/bin/bash
# Phoenix bulk curation on GroundControl (local Ollama). Double-click on the Mac, or run from Terminal.
# Claude credits used: zero — every model call goes to http://127.0.0.1:11434.
set -euo pipefail
cd "$(dirname "$0")"

echo "== GroundControl check"
if ! curl -s --max-time 3 "${OLLAMA_HOST:-http://127.0.0.1:11434}/api/tags" >/dev/null; then
  echo "Ollama is not answering. Start it (open the Ollama app, or: ollama serve), then re-run."; exit 1
fi
ollama list 2>/dev/null | grep -E "qwen3:30b-a3b|qwen2.5:14b" || {
  echo "Neither qwen3:30b-a3b nor qwen2.5:14b is pulled. Run: ollama pull qwen3:30b-a3b  (or set CURATE_MODEL)"; exit 1; }

echo "== 1/3 mine curators → append candidates (evidence-gated)"
node tools/mine-curators.js

echo "== 2/3 draft every todo zone (Downtown → Midtown → Warehouse → Tempe → Scottsdale → Glendale)"
node tools/curate-zone.js --all

echo "== 3/3 done. Review proposals/*.md, tick the rows you want, then for each file:"
echo "     node tools/approve-zone.js proposals/<zone>-<date>.md"
echo "     python3 tools/to-dwntwn.py          # approved seed → data/out/ (DWNTWN.LA format, geocoded)"
open proposals 2>/dev/null || true
