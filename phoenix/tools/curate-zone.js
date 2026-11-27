#!/usr/bin/env node
/**
 * phoenix/tools/curate-zone.js — Phoenix metro curation runner (runs on GroundControl / local Ollama)
 *
 * The Phoenix twin of dwntwn-la `tools/curate-hood.js` (branch claude/curation-runner). Same contract:
 *   - TASTE.md is passed to the model VERBATIM (the DWNTWN.LA taste is not changed), followed by the
 *     Phoenix overlay phoenix/config/TASTE-PHX.md (zones, Glendale game-day gate, chains, hours).
 *   - Every factual field must carry a verbatim quote + the URL it came from; a field whose quote is not
 *     found in the fetched text of that URL is DROPPED (makeGate, copied verbatim into lib.js).
 *   - Output is a PROPOSAL file for Adam to tick. This script never writes the seed.
 *
 * What differs from LA: Phoenix has no scraped store yet, so candidates come from
 * phoenix/data/candidates/<zone>.json (curator-sourced; built by Claude research + mine-curators.js).
 * `address` may therefore come from the model too — but only with a verbatim quote (TASTE-PHX §P6).
 * lat/lng stay null; to-dwntwn.py geocodes downstream.
 *
 * Usage (from the phoenix/ folder):
 *   node tools/curate-zone.js                         # first `todo` zone in config/QUEUE-PHX.md
 *   node tools/curate-zone.js --zone downtown-phoenix # force a zone (key or name)
 *   node tools/curate-zone.js --all                   # every `todo` zone, priority order
 *   node tools/curate-zone.js --limit 5               # first N candidates only (smoke test)
 *   node tools/curate-zone.js --dry-run               # draft + summary, write nothing
 *
 * Env:
 *   CURATION_DIR  folder with TASTE.md (default: autodiscovered Drive "Project Status/curation")
 *   TASTE_PATH    explicit path to TASTE.md (overrides CURATION_DIR)
 *   CURATE_MODEL  Ollama model (default qwen3:30b-a3b, fallback qwen2.5:14b)
 *   OLLAMA_HOST   default http://127.0.0.1:11434
 *
 * Built 2026-11-27.
 */
'use strict';

const L = require('./lib');
const { fs, path, TODAY, slug, norm } = L;

const ROOT        = path.resolve(__dirname, '..');
const ZONES_PATH  = path.join(ROOT, 'config', 'zones.json');
const OVERLAY     = path.join(ROOT, 'config', 'TASTE-PHX.md');
const QUEUE_PATH  = path.join(ROOT, 'config', 'QUEUE-PHX.md');
const CAND_DIR    = path.join(ROOT, 'data', 'candidates');
const SEED_PATH   = path.join(ROOT, 'data', 'seed-phx.json');      // READ ONLY here
const PROPOSAL_DIR = path.join(ROOT, 'proposals');

const ARGV = process.argv.slice(2);
const arg = (f) => { const i = ARGV.indexOf(f); return i >= 0 ? ARGV[i + 1] : null; };
const DRY_RUN = ARGV.includes('--dry-run');
const ALL     = ARGV.includes('--all');
const ZONE_ARG = arg('--zone');
const LIMIT   = Number(arg('--limit') || 0) || 0;

function safeWrite(file, data) {
  const abs = path.resolve(file);
  if (abs === path.resolve(SEED_PATH)) throw new Error('REFUSING to write the seed — use tools/approve-zone.js');
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, data);
  return abs;
}

// ─── config ───────────────────────────────────────────────────────────────────
function tastePath() {
  if (process.env.TASTE_PATH) return process.env.TASTE_PATH;
  const dir = process.env.CURATION_DIR || L.discoverCurationDir().dir;
  if (dir && fs.existsSync(path.join(dir, 'TASTE.md'))) return path.join(dir, 'TASTE.md');
  const local = path.join(ROOT, 'config', 'TASTE.md');            // offline copy, if Adam drops one in
  return fs.existsSync(local) ? local : null;
}
const zones = () => JSON.parse(fs.readFileSync(ZONES_PATH, 'utf8')).zones;
const findZone = (z) => zones().find((x) => x.key === z || norm(x.name) === norm(z) || norm(x.name).startsWith(norm(z)));

// QUEUE-PHX.md: | zone | key | status | last run | rows proposed | rows approved |
function readQueue() {
  const lines = fs.readFileSync(QUEUE_PATH, 'utf8').split('\n');
  const rows = [];
  lines.forEach((line, idx) => {
    if (!/^\s*\|/.test(line)) return;
    const cells = line.split('|').slice(1, -1).map((c) => c.trim());
    if (cells.length < 3 || /^[-:\s]+$/.test(cells[0]) || /^zone$/i.test(cells[0])) return;
    rows.push({ idx, cells, key: cells[1].replace(/`/g, ''), status: cells[2].toLowerCase() });
  });
  return { lines, rows };
}
function writeQueueRow(q, row, patch) {
  const cells = row.cells.slice();
  Object.entries(patch).forEach(([c, v]) => { cells[Number(c)] = String(v); });
  q.lines[row.idx] = '| ' + cells.join(' | ') + ' |';
  safeWrite(QUEUE_PATH, q.lines.join('\n'));
}

function loadCandidates(zone) {
  const f = path.join(CAND_DIR, zone.key + '.json');
  if (!fs.existsSync(f)) return [];
  const j = JSON.parse(fs.readFileSync(f, 'utf8'));
  return Array.isArray(j) ? j : (j.candidates || []);
}
function seededNames() {
  if (!fs.existsSync(SEED_PATH)) return new Set();
  const rows = JSON.parse(fs.readFileSync(SEED_PATH, 'utf8')).rows || [];
  return new Set(rows.map((r) => norm(r.name)));
}

// ─── model I/O ────────────────────────────────────────────────────────────────
const EV = (type) => ({ type: 'object', properties: { value: type, quote: { type: 'string' }, url: { type: 'string' } }, required: ['value', 'quote', 'url'] });

function draftSchema(categories) {
  const cat = { type: 'string', enum: categories };
  return {
    type: 'object',
    properties: {
      category: EV(cat),
      also: { type: 'array', items: EV(cat) },
      address: EV({ type: 'string' }),
      cuisine: EV({ type: 'string' }),
      genres: { type: 'array', items: EV({ type: 'string' }) },
      hours: { type: 'array', items: { type: 'object', properties: {
        day: { type: 'string', enum: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] },
        value: { type: 'string' }, quote: { type: 'string' }, url: { type: 'string' } },
        required: ['day', 'value', 'quote', 'url'] } },
      hours_note: EV({ type: 'string' }),
      website: EV({ type: 'string' }),
      vibe: EV({ type: 'string' }),
      standout: EV({ type: 'string' }),
      best_nights: EV({ type: 'string' }),
      game_day: EV({ type: 'string' }),
      skip_reason: { type: 'string' },
    },
    required: ['category'],
  };
}

function systemPrompt(taste, overlay, zone) {
  return [
    'You are drafting one row of structured data for a live neighbourhood map. Not an article.',
    '',
    'The curation rules, taxonomy and row schema you must follow are below, verbatim:',
    '', '=== BEGIN TASTE.md ===', taste.text, '=== END TASTE.md ===',
    '', '=== BEGIN TASTE-PHX.md (Phoenix overlay) ===', overlay, '=== END TASTE-PHX.md ===',
    '',
    'THIS RUN: zone "' + zone.name + '" (' + zone.edges + '), gate: ' + zone.gate + '.',
    zone.gate === 'game-day'
      ? 'GAME-DAY GATE: keep game-day bars, pre/post-game food, sports bars and standout chains locals use. If a page states proximity to State Farm Stadium / Desert Diamond Arena or game-day hours, return it as "game_day" with a quote.'
      : 'STANDARD GATE: the TASTE.md voice exactly — hidden gems and places locals cherish, not tourist traps.',
    '',
    'HOW YOU MUST ANSWER — this is enforced by the program, not a request:',
    '1. Every field you return is an object { value, quote, url }.',
    '2. "quote" MUST be a span of at least 12 characters copied CHARACTER FOR CHARACTER out of the',
    '   page text supplied to you, and "url" MUST be the URL that text came from.',
    '3. The program searches the fetched page text for your quote. If the quote is not found, the',
    '   field is DELETED and the row ships without it. A paraphrase, a summary, a reformatted time or',
    '   a plausible guess is therefore worse than leaving the field out: it is thrown away either way.',
    '4. Do NOT return a field you cannot quote. Omit it. There is no penalty for omitting.',
    '5. Do NOT return latitude, longitude or curated_id. "address" is allowed ONLY with a verbatim quote',
    '   of the full street address as the page prints it.',
    '6. "hours" is an array of per-day entries; each day needs its OWN quote. Quote the hours exactly',
    '   as the page writes them. Unknown hours are fine — omit them; the venue is kept regardless.',
    '7. "vibe", "standout" and "best_nights" are held to the same standard as the facts: include one',
    '   only if a page itself says it, with a quote. A critic\'s article about the place counts as a page.',
    '8. If this place should not be a standing map pin at all (a one-off event, permanently closed,',
    '   clearly outside the zone), say so in "skip_reason" and return only "category" plus that.',
  ].join('\n');
}

function userPrompt(cand, pages, zone) {
  const head = [
    'TARGET ZONE: ' + zone.name, "TODAY'S DATE: " + TODAY, '',
    'VENUE: ' + cand.name,
    'Curator notes (NOT quotable, context only): category guess "' + (cand.category || '?') + '"' +
      (cand.address ? ', address per curator "' + cand.address + '"' : '') +
      (cand.cited_by && cand.cited_by.length ? ', cited by ' + cand.cited_by.map((c) => c.curator).join('; ') : '') + '.',
    cand.chain ? 'NOTE: this is a multi-location chain. Keep it only if a page shows why it is standout.' : '',
    '', 'PAGE TEXT YOU MAY QUOTE — nothing else is quotable:',
  ].filter(Boolean).join('\n');
  const budget = 10000;
  const per = Math.max(1200, Math.floor(budget / Math.max(1, pages.length)));
  // Pages about many venues (curator lists): centre the excerpt on this venue's name.
  const bodies = pages.map((p, i) => {
    let t = p.text;
    const at = t.toLowerCase().indexOf(cand.name.toLowerCase());
    if (t.length > per && at > per / 3) t = t.slice(Math.max(0, at - Math.floor(per / 3)));
    return '\n----- PAGE ' + (i + 1) + ' url: ' + p.url + ' -----\n' + t.slice(0, per);
  }).join('\n');
  return head + (pages.length ? bodies : '\n(no page could be fetched — return only skip_reason)');
}

async function draft(model, taste, overlay, cand, pages, zone) {
  const body = {
    model, stream: false, think: false, format: draftSchema(taste.categories),
    options: { temperature: 0, num_ctx: 16384 },
    messages: [{ role: 'system', content: systemPrompt(taste, overlay, zone) }, { role: 'user', content: userPrompt(cand, pages, zone) }],
  };
  let res;
  try { res = await L.ollama('/api/chat', body); }
  catch (e) { if (/think/i.test(e.message)) { delete body.think; res = await L.ollama('/api/chat', body); } else throw e; }
  const content = (res.message && res.message.content) || '';
  try { return JSON.parse(content); } catch (e) { return { _parse_error: content.slice(0, 300) }; }
}

// ─── build the row, gating every field ────────────────────────────────────────
function buildRow(cand, raw, gate, zone) {
  const dropped = [], kept = [], flags = [];
  const row = {
    curated_id: null, name: cand.name, category: null, also: [],
    address: '', address_source: '', hood: zone.name.replace(/\s*\(.*\)\s*/g, ''), zone: zone.key, city: (zone.city_tokens || [''])[0],
    lat: null, lng: null, location_visibility: 'public', images: [],
    website: '', source_url: '', cited_by: cand.cited_by || [],
    holiday_hours: '?', chain: !!cand.chain,
    confidence: 'unverified', last_checked: TODAY, acquired_via: cand.acquired_via || 'curated',
  };
  const take = (name, ev, apply) => {
    if (!ev || ev.value === undefined || ev.value === null || ev.value === '') return;
    const v = gate(ev.quote, ev.url);
    const shown = Array.isArray(ev.value) ? ev.value.join(', ') : String(ev.value);
    if (!v.ok) { dropped.push({ field: name, value: shown, why: v.why }); return; }
    apply(ev.value, v.url);
    kept.push({ field: name, value: shown, quote: ev.quote, url: v.url });
  };

  take('category', raw.category, (v) => { row.category = v; });
  (raw.also || []).forEach((ev, i) => take('also[' + i + ']', ev, (v) => { if (v !== row.category && !row.also.includes(v)) row.also.push(v); }));
  take('address', raw.address, (v, url) => { row.address = v; row.address_source = url; });
  take('cuisine', raw.cuisine, (v) => { row.cuisine = v; });
  (raw.genres || []).forEach((ev, i) => take('genres[' + i + ']', ev, (v) => { row.genres = row.genres || []; if (!row.genres.includes(v)) row.genres.push(v); }));
  (raw.hours || []).forEach((ev) => {
    if (!ev || !ev.day) return;
    take('hours.' + ev.day, ev, (v, url) => {
      row.hours_weekly = row.hours_weekly || {};
      row.hours_weekly[ev.day] = v;
      row.hours_verified = row.hours_verified || { on: TODAY, via: url, kind: 'own-site', evidence: ev.quote };
    });
  });
  take('hours_note', raw.hours_note, (v) => { row.hours_note = v; });
  take('website', raw.website, (v) => { row.website = v; });
  take('vibe', raw.vibe, (v) => { row.vibe = v; });
  take('standout', raw.standout, (v) => { row.standout = v; });
  take('best_nights', raw.best_nights, (v) => { row.best_nights = v; });
  take('game_day', raw.game_day, (v) => { row.game_day = v; });

  // Fallbacks that keep the row (never drop a venue): curator-stated address / website, flagged as such.
  if (!row.address && cand.address) { row.address = cand.address; row.address_source = 'curator (not re-confirmed on a fetched page)'; flags.push('address from curator only'); }
  if (!row.website && cand.website) row.website = cand.website;
  if (!row.category && cand.category) { row.category = cand.category; flags.push('category is the curator guess (no quotable evidence)'); }
  if (!row.cuisine && cand.cuisine && row.category === 'food') { row.cuisine = cand.cuisine; flags.push('cuisine is the curator guess'); }
  if ((!row.genres || !row.genres.length) && cand.genres && cand.genres.length && /music|nightlife/.test(row.category || '')) { row.genres = cand.genres; flags.push('genres are the curator guess'); }

  const ev = kept.find((k) => k.field.startsWith('hours.')) || kept.find((k) => k.field === 'address') || kept.find((k) => k.field === 'category') || kept[0];
  if (ev) row.source_url = ev.url;
  if (row.source_url && row.hours_weekly && Object.keys(row.hours_weekly).length >= 5) row.confidence = 'verified';
  else if (row.source_url) row.confidence = 'likely';

  row.curated_id = 'phx-' + zone.key.split('-')[0] + '-' + slug(row.name);

  // review flags (TASTE-PHX P2–P4)
  const review = [];
  if (row.chain) review.push('chain' + (cand.chain_note ? ': ' + cand.chain_note : ''));
  if (cand.borderline_note) review.push('borderline: ' + cand.borderline_note);
  if (zone.gate === 'game-day') review.push('Glendale Q&A pass');
  review.push(...flags);
  if (review.length) { row.needs_review = true; row.review_note = review.join(' | '); }

  const incomplete = [];
  if (!row.category) incomplete.push('category');
  if (row.category === 'food' && !row.cuisine) incomplete.push('cuisine (required on food)');
  if (/^(music|nightlife)$/.test(row.category || '') && !(row.genres && row.genres.length)) incomplete.push('genres (required on music/nightlife)');
  if (!row.hours_weekly) incomplete.push('hours_weekly (kept anyway — TASTE-PHX P5)');
  if (!row.source_url) incomplete.push('source_url (no fetched page backed a field → unverified)');
  if (!row.address) incomplete.push('address');
  return { row, kept, dropped, incomplete };
}

// ─── proposal file (same shape curate-approve.js / approve-zone.js read) ──────
const cell = (s) => String(s == null ? '' : s).replace(/\|/g, '\\|').replace(/\n+/g, ' ').slice(0, 300);

function renderProposal(ctx) {
  const P = [];
  P.push('# Curation proposal — ' + ctx.zone.name + ' — ' + TODAY, '');
  P.push('Drafted by `phoenix/tools/curate-zone.js` on GroundControl (' + ctx.model + '). **Nothing here is live.**', '');
  P.push('**To approve:** put an `x` in the approve checkbox under each venue you want, edit its JSON freely, then run:', '');
  P.push('```', 'node tools/approve-zone.js ' + path.relative(ROOT, ctx.outPath), '```', '');
  P.push('| | |', '|---|---|');
  P.push('| zone | ' + ctx.zone.name + ' — ' + ctx.zone.edges + ' |');
  P.push('| gate | ' + ctx.zone.gate + ' |');
  P.push('| candidates in file / already seeded / drafted | ' + ctx.total + ' / ' + ctx.seeded + ' / ' + ctx.drafted.length + ' |');
  P.push('| taste | ' + ctx.tastePath + ' + config/TASTE-PHX.md |');
  P.push('| pages fetched / unreachable | ' + ctx.pagesFetched + ' / ' + ctx.blockedCount + ' |', '');
  const flagged = ctx.drafted.filter((d) => d.row.needs_review);
  P.push('- **' + ctx.drafted.filter((d) => !d.skip_reason && !d.incomplete.length).length + '** complete',
    '- **' + ctx.drafted.filter((d) => !d.skip_reason && d.incomplete.length).length + '** incomplete (kept; read before ticking)',
    '- **' + ctx.drafted.filter((d) => d.skip_reason).length + '** the model argues are not standing venues',
    '- **' + flagged.length + '** flagged for review (chains, borderline, Glendale Q&A)', '', '---', '');
  ctx.drafted.forEach((d, i) => {
    P.push('## ' + (i + 1) + '. ' + d.cand.name, '', '- [ ] approve', '');
    if (d.row.needs_review) P.push('> **Review:** ' + d.row.review_note, '');
    if (d.skip_reason) P.push('> **Model says skip:** ' + d.skip_reason, '');
    if (d.incomplete.length) P.push('> **Incomplete:** ' + d.incomplete.join('; '), '');
    if (d.parse_error) P.push('> **Unparseable model output:** `' + cell(d.parse_error) + '`', '');
    if (d.cand.cited_by && d.cand.cited_by.length) { P.push('**Cited by**'); d.cand.cited_by.forEach((c) => P.push('- ' + c.curator + ' — ' + c.url)); P.push(''); }
    if (d.pages.length) { P.push('**Pages fetched**'); d.pages.forEach((p) => P.push('- ' + p.url + ' (' + p.text.length + ' chars)')); P.push(''); }
    if (d.blocked.length) { P.push('**Unreachable**'); d.blocked.forEach((b) => P.push('- ' + b.url + ' — ' + b.error)); P.push(''); }
    if (d.kept.length) {
      P.push('**Evidence** (quote found verbatim in the fetched text)', '', '| field | value | quote | source |', '|---|---|---|---|');
      d.kept.forEach((k) => P.push('| `' + k.field + '` | ' + cell(k.value) + ' | ' + cell('"' + k.quote + '"') + ' | ' + k.url + ' |'));
      P.push('');
    }
    if (d.dropped.length) {
      P.push('**Dropped — claimed but not backed**', '', '| field | claimed | why |', '|---|---|---|');
      d.dropped.forEach((k) => P.push('| `' + k.field + '` | ' + cell(k.value) + ' | ' + cell(k.why) + ' |'));
      P.push('');
    }
    P.push('```json', JSON.stringify(d.row, null, 2), '```', '', '---', '');
  });
  if (!ctx.drafted.length) P.push('_No candidates left to draft for this zone._');
  return P.join('\n') + '\n';
}

// ─── one zone ─────────────────────────────────────────────────────────────────
async function runZone(zone, model, taste, overlay, tp, queue) {
  const all = loadCandidates(zone);
  const seeded = seededNames();
  const seen = new Set();
  const cands = all.filter((c) => {
    const k = norm(c.name);
    if (!k || seeded.has(k) || seen.has(k)) return false;
    seen.add(k); return true;
  });
  console.log('\n▶ ' + zone.name + ' — ' + all.length + ' candidates, ' + cands.length + ' to draft (gate ' + zone.gate + ')');
  if (!cands.length) { console.log('  nothing to draft — zone stays `todo` (add candidates or run tools/mine-curators.js).'); return; }
  const todo = LIMIT ? cands.slice(0, LIMIT) : cands;
  const drafted = []; let pagesFetched = 0, blockedCount = 0;
  for (let i = 0; i < todo.length; i++) {
    const cand = todo[i];
    process.stdout.write('  [' + (i + 1) + '/' + todo.length + '] ' + cand.name + ' … ');
    const urls = [...new Set([cand.website, ...(cand.cited_by || []).map((c) => c.url)].filter((u) => /^https?:\/\//.test(u || '')))].slice(0, 5);
    const { pages, blocked } = await L.fetchPages(urls);
    pagesFetched += pages.length; blockedCount += blocked.length;
    let raw = {}, err = null;
    if (pages.length) { try { raw = await draft(model, taste, overlay, cand, pages, zone); } catch (e) { err = e.message; } }
    const b = buildRow(cand, raw || {}, L.makeGate(pages), zone);
    if (!pages.length) b.incomplete.unshift('no page could be fetched');
    drafted.push({ cand, pages, blocked, ...b,
      skip_reason: raw && raw.skip_reason ? String(raw.skip_reason) : (err ? 'model error: ' + err : ''),
      parse_error: raw && raw._parse_error ? raw._parse_error : '' });
    console.log(pages.length + ' page(s), ' + b.kept.length + ' kept, ' + b.dropped.length + ' dropped' + (b.row.needs_review ? ', FLAG' : ''));
  }
  const outPath = path.join(PROPOSAL_DIR, zone.key + '-' + TODAY + '.md');
  const md = renderProposal({ zone, outPath, total: all.length, seeded: all.length - cands.length, drafted, model, pagesFetched, blockedCount, tastePath: tp });
  if (DRY_RUN) { console.log('  --dry-run: would write ' + path.relative(ROOT, outPath)); return; }
  safeWrite(outPath, md);
  safeWrite(outPath.replace(/\.md$/, '.json'), JSON.stringify({ zone: zone.key, generated: TODAY, model,
    rows: drafted.map((d) => ({ ...d.row, _skip_reason: d.skip_reason || undefined, _incomplete: d.incomplete })) }, null, 1));
  console.log('  wrote ' + path.relative(ROOT, outPath) + ' (+ .json)');
  const qrow = queue.rows.find((r) => r.key === zone.key);
  if (qrow) writeQueueRow(queue, qrow, { 2: 'proposed', 3: TODAY, 4: String(drafted.length) });
}

(async function main() {
  console.log('curate-zone ' + TODAY + ' — Phoenix metro (proposes only; never writes data/seed-phx.json)');
  const tp = tastePath();
  if (!tp) { console.error('✗ TASTE.md not found. Set CURATION_DIR or TASTE_PATH, or copy it to phoenix/config/TASTE.md.'); process.exit(1); }
  const taste = L.readTaste(tp);
  const overlay = fs.readFileSync(OVERLAY, 'utf8');
  console.log('  taste: ' + tp + ' (' + taste.categories.length + ' categories) + TASTE-PHX.md');
  const queue = readQueue();
  let targets;
  if (ZONE_ARG) { const z = findZone(ZONE_ARG); if (!z) { console.error('✗ unknown zone ' + ZONE_ARG); process.exit(1); } targets = [z]; }
  else {
    const todo = queue.rows.filter((r) => r.status === 'todo').map((r) => findZone(r.key)).filter(Boolean);
    targets = ALL ? todo : todo.slice(0, 1);
  }
  if (!targets.length) { console.log('  nothing is `todo` in config/QUEUE-PHX.md — done.'); return; }
  const model = await L.pickModel();
  console.log('  model: ' + model + ' @ ' + L.OLLAMA_HOST);
  for (const z of targets) await runZone(z, model, taste, overlay, tp, queue);
  console.log('\n  next: tick rows in proposals/*.md, then node tools/approve-zone.js proposals/<file>.md');
})().catch((e) => { console.error('\n✗ ' + e.message); process.exit(1); });
