#!/usr/bin/env node
/**
 * phoenix/tools/approve-zone.js — merge the ticked rows of a Phoenix proposal into data/seed-phx.json
 *
 * The ONLY script that writes the Phoenix seed (mirrors dwntwn-la tools/curate-approve.js).
 * Reads proposals/<zone>-<date>.md, takes every section ticked `- [x] approve`, parses its ```json
 * block, upserts by curated_id, bumps _updated, sets the zone's QUEUE-PHX.md row to `approved`.
 *
 *   node tools/approve-zone.js proposals/downtown-phoenix-2026-11-28.md [--dry-run]
 */
'use strict';
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
const SEED = path.join(ROOT, 'data', 'seed-phx.json');
const QUEUE = path.join(ROOT, 'config', 'QUEUE-PHX.md');
const TODAY = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Phoenix' });
const ARGV = process.argv.slice(2), DRY = ARGV.includes('--dry-run'), FILE = ARGV.find((a) => !a.startsWith('--'));
if (!FILE) { console.error('usage: node tools/approve-zone.js <proposals/file.md> [--dry-run]'); process.exit(1); }
const md = fs.readFileSync(path.resolve(FILE), 'utf8');
const zoneName = ((md.match(/^#\s+Curation proposal\s+[—-]\s+(.+?)\s+[—-]\s+\d{4}-\d{2}-\d{2}\s*$/m) || [])[1] || '').trim();

const approved = [], problems = [];
md.split(/\n(?=##\s+\d+\.\s)/).slice(1).forEach((chunk) => {
  const title = (chunk.match(/^##\s+\d+\.\s+(.*)$/m) || [])[1] || '(untitled)';
  if (!/^\s*-\s*\[\s*[xX]\s*\]\s*approve/m.test(chunk)) return;
  const block = (chunk.match(/```json\s*\n([\s\S]*?)\n```/) || [])[1];
  if (!block) return problems.push(title + ': ticked but no ```json block');
  try {
    const row = JSON.parse(block);
    if (!row.curated_id) return problems.push(title + ': no curated_id');
    approved.push(row);
  } catch (e) { problems.push(title + ': JSON does not parse — ' + e.message); }
});
if (problems.length) { console.error('✗ nothing written:\n  - ' + problems.join('\n  - ')); process.exit(1); }

const seed = fs.existsSync(SEED) ? JSON.parse(fs.readFileSync(SEED, 'utf8')) : { _doc: 'Approved Phoenix rows (TASTE.md v3 schema + TASTE-PHX fields). Written only by tools/approve-zone.js.', rows: [] };
let added = 0, replaced = 0;
for (const row of approved) {
  row.approved_on = TODAY;
  const i = seed.rows.findIndex((r) => r.curated_id === row.curated_id);
  if (i >= 0) { seed.rows[i] = row; replaced++; } else { seed.rows.push(row); added++; }
}
seed._updated = TODAY;
console.log('approve-zone: ' + zoneName + ' — ' + approved.length + ' ticked → +' + added + ' new, ' + replaced + ' replaced; seed now ' + seed.rows.length);
if (DRY) process.exit(0);
fs.writeFileSync(SEED, JSON.stringify(seed, null, 1));

if (zoneName && fs.existsSync(QUEUE)) {
  const lines = fs.readFileSync(QUEUE, 'utf8').split('\n').map((line) => {
    const cells = line.split('|').slice(1, -1).map((c) => c.trim());
    if (cells.length >= 6 && cells[0] === zoneName) {
      cells[2] = 'approved'; cells[5] = String((Number(cells[5]) || 0) + added);
      return '| ' + cells.join(' | ') + ' |';
    }
    return line;
  });
  fs.writeFileSync(QUEUE, lines.join('\n'));
}
