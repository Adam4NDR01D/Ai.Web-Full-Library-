#!/usr/bin/env node
/**
 * phoenix/tools/mine-curators.js — curator discovery → candidate list (runs on GroundControl)
 *
 * Reads the scrape list phoenix/data/curators.json, fetches every source link of every curator whose
 * `ingest` is html / rss / calendar-html, and asks the local model which VENUES the page names inside
 * the curator's zones. Evidence gate: a venue is kept only when its quote is found verbatim in the
 * fetched text AND the quote contains the venue name. New names are appended to
 * phoenix/data/candidates/<zone>.json with acquired_via "curator-mine" and a cited_by entry; names
 * already in the file just gain the extra citation. Instagram / newsletter curators are skipped
 * (manual follow; listed in the run summary).
 *
 *   node tools/mine-curators.js                      # every curator
 *   node tools/mine-curators.js --zone downtown-tempe
 *   node tools/mine-curators.js --dry-run
 */
'use strict';
const L = require('./lib');
const { fs, path, TODAY, norm } = L;
const ROOT = path.resolve(__dirname, '..');
const ZONES = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'zones.json'), 'utf8')).zones;
const CUR = path.join(ROOT, 'data', 'curators.json');
const CAND_DIR = path.join(ROOT, 'data', 'candidates');
const ARGV = process.argv.slice(2);
const DRY = ARGV.includes('--dry-run');
const ZONE_ARG = (() => { const i = ARGV.indexOf('--zone'); return i >= 0 ? ARGV[i + 1] : null; })();
const zoneByName = (n) => ZONES.find((z) => z.key === n || norm(z.name) === norm(n) || norm(z.name).startsWith(norm(n)));

function schema(categories, zoneNames) {
  return { type: 'object', properties: { venues: { type: 'array', items: { type: 'object', properties: {
    name: { type: 'string' }, zone: { type: 'string', enum: zoneNames }, category: { type: 'string', enum: categories },
    quote: { type: 'string' } }, required: ['name', 'zone', 'quote'] } } }, required: ['venues'] };
}

async function extract(model, categories, page, zones) {
  const names = zones.map((z) => z.name);
  const sys = [
    'You list the standing VENUES (restaurants, bars, cafés, music rooms, galleries, theaters, shops, parks…) a web page names.',
    'Only venues inside these zones: ' + zones.map((z) => z.name + ' (' + z.edges + ')').join('; ') + '.',
    'For each: "name" exactly as the page spells it, "zone", a best-guess "category", and "quote": a span of at least 12',
    'characters copied CHARACTER FOR CHARACTER from the page that CONTAINS the venue name. A venue whose quote is not found',
    'verbatim in the page is discarded by the program. Do not list events, people, dishes or venues outside the zones.',
  ].join('\n');
  const res = await L.ollama('/api/chat', {
    model, stream: false, think: false, format: schema(categories, names), options: { temperature: 0, num_ctx: 16384 },
    messages: [{ role: 'system', content: sys }, { role: 'user', content: 'PAGE url: ' + page.url + '\n\n' + page.text.slice(0, 14000) }],
  });
  try { return JSON.parse(res.message.content).venues || []; } catch (e) { return []; }
}

(async function main() {
  const tp = process.env.TASTE_PATH || (() => { const d = process.env.CURATION_DIR || L.discoverCurationDir().dir; return d && path.join(d, 'TASTE.md'); })();
  const categories = tp && fs.existsSync(tp) ? L.readTaste(tp).categories
    : ['coffee', 'food', 'music', 'nightlife', 'happyhour', 'comedy', 'market', 'fitness', 'art', 'immersive', 'massage', 'film', 'theater', 'community', 'workshop', 'sports', 'dispensary', 'vista', 'openmic'];
  const curators = JSON.parse(fs.readFileSync(CUR, 'utf8')).curators;
  const model = await L.pickModel();
  console.log('mine-curators ' + TODAY + ' — ' + curators.length + ' curators, model ' + model);
  const manual = [], stats = {};
  for (const c of curators) {
    const zones = (c.zones || []).map(zoneByName).filter(Boolean).filter((z) => !ZONE_ARG || z.key === ZONE_ARG || norm(z.name) === norm(ZONE_ARG));
    if (!zones.length) continue;
    if (!/html|rss|calendar/.test(c.ingest || '')) { manual.push(c.name + ' (' + (c.ingest || '?') + ')'); continue; }
    const { pages, blocked } = await L.fetchPages((c.source_links || []).slice(0, 6));
    blocked.forEach((b) => console.log('  ! ' + c.name + ': ' + b.url + ' — ' + b.error));
    for (const page of pages) {
      const gate = L.makeGate([page]);
      let found = [];
      try { found = await extract(model, categories, page, zones); } catch (e) { console.log('  ! model: ' + e.message); continue; }
      for (const v of found) {
        const z = zoneByName(v.zone);
        if (!z || !v.name || !norm(v.quote).includes(norm(v.name)) || !gate(v.quote, page.url).ok) continue;
        const f = path.join(CAND_DIR, z.key + '.json');
        const file = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : { zone: z.key, candidates: [] };
        const hit = file.candidates.find((x) => norm(x.name) === norm(v.name));
        const cite = { curator: c.name, url: page.url, quote: v.quote };
        if (hit) { if (!(hit.cited_by || []).some((x) => x.url === page.url)) (hit.cited_by = hit.cited_by || []).push(cite); }
        else {
          file.candidates.push({ name: v.name, category: v.category || '', zone: z.name, address: '', website: '', cited_by: [cite], chain: false, acquired_via: 'curator-mine', notes: 'mined ' + TODAY });
          stats[z.key] = (stats[z.key] || 0) + 1;
        }
        if (!DRY) fs.writeFileSync(f, JSON.stringify(file, null, 1));
      }
      console.log('  ' + c.name + ' — ' + page.url + ': ' + found.length + ' named');
    }
  }
  console.log('\nnew candidates by zone:', stats);
  if (manual.length) console.log('manual-follow curators (not scraped):\n  - ' + manual.join('\n  - '));
})().catch((e) => { console.error('✗ ' + e.message); process.exit(1); });
