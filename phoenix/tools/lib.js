/**
 * phoenix/tools/lib.js — shared plumbing for the Phoenix curation runners.
 *
 * Copied VERBATIM from dwntwn-la `tools/curate-hood.js` (branch claude/curation-runner, bf6cd3e):
 * discoverCurationDir, readTaste, fetchUrl, htmlToText, fetchPages, quoteNorm, makeGate, ollama, pickModel.
 * Keep them in step with that file; the evidence gate is the part that matters.
 */
'use strict';

const fs    = require('fs');
const path  = require('path');
const os    = require('os');
const http  = require('http');
const https = require('https');

const OLLAMA_HOST    = (process.env.OLLAMA_HOST || 'http://127.0.0.1:11434').replace(/\/+$/, '');
const MODEL_WANTED   = process.env.CURATE_MODEL || 'qwen3:30b-a3b';
const MODEL_FALLBACK = 'qwen2.5:14b';
const TODAY = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Phoenix' });

const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const norm = (s) => String(s || '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();

// Google Drive mounts its account folder as GoogleDrive-<the signed-in address>, which differs per
// machine and per account, so it is discovered rather than written down.
function discoverCurationDir() {
  const base = path.join(os.homedir(), 'Library', 'CloudStorage');
  const tried = [];
  let drives = [];
  try { drives = fs.readdirSync(base).filter((d) => /^GoogleDrive-/i.test(d)); } catch (e) { /* no Drive on this box */ }
  for (const d of drives) {
    let roots = [];
    try {
      roots = fs.readdirSync(path.join(base, d))
        .filter((r) => /^My Drive$/i.test(r) || /^Shared drives$/i.test(r) || /^Other computers$/i.test(r));
    } catch (e) { continue; }
    for (const r of roots) {
      const direct = path.join(base, d, r, 'Project Status', 'curation');
      tried.push(direct);
      if (fs.existsSync(direct)) return { dir: direct, tried };
      if (/^Shared drives$/i.test(r)) {                       // one level deeper: each shared drive
        let subs = [];
        try { subs = fs.readdirSync(path.join(base, d, r)); } catch (e) { continue; }
        for (const s of subs) {
          const p = path.join(base, d, r, s, 'Project Status', 'curation');
          tried.push(p);
          if (fs.existsSync(p)) return { dir: p, tried };
        }
      }
    }
  }
  return { dir: null, tried };
}

// ─── TASTE.md ─────────────────────────────────────────────────────────────────
// Re-read every run. The taxonomy table in §1 is the live category list: adding a row there is how
// a new category gets allowed, so it is parsed, not hardcoded.
function readTaste(TASTE_PATH) {
  const text = fs.readFileSync(TASTE_PATH, 'utf8');
  const keys = [];
  const taxoStart = text.search(/THE TAXONOMY/i);
  const section = taxoStart >= 0 ? text.slice(taxoStart) : text;
  const end = section.search(/\n##\s/);
  const taxo = end > 0 ? section.slice(0, end) : section;
  const re = /^\|\s*`([a-z_]+)`\s*\|/gm;
  let m;
  while ((m = re.exec(taxo))) if (!keys.includes(m[1])) keys.push(m[1]);
  if (!keys.length) throw new Error('TASTE.md: could not parse a taxonomy table from ' + TASTE_PATH);
  return { text, categories: keys };
}


// ─── fetching ─────────────────────────────────────────────────────────────────
function fetchUrl(url, { timeout = 20000, maxBytes = 3000000, depth = 0 } = {}) {
  return new Promise((resolve) => {
    if (depth > 5) return resolve({ ok: false, url, error: 'too many redirects' });
    let lib;
    try { lib = new URL(url).protocol === 'http:' ? http : https; }
    catch (e) { return resolve({ ok: false, url, error: 'bad url' }); }
    const req = lib.get(url, {
      timeout,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
      },
    }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        return resolve(fetchUrl(new URL(res.headers.location, url).href, { timeout, maxBytes, depth: depth + 1 }));
      }
      if (res.statusCode >= 400) { res.resume(); return resolve({ ok: false, url, error: 'HTTP ' + res.statusCode }); }
      let body = '', bytes = 0;
      res.setEncoding('utf8');
      res.on('data', (c) => {
        bytes += Buffer.byteLength(c);
        if (bytes <= maxBytes) body += c; else req.destroy();
      });
      res.on('end', () => resolve({ ok: true, url, status: res.statusCode, body }));
    });
    req.on('timeout', () => { req.destroy(); resolve({ ok: false, url, error: 'timeout' }); });
    req.on('error', (e) => resolve({ ok: false, url, error: e.code || e.message }));
  });
}


// ─── page text: strip to text, keep JSON-LD ───────────────────────────────────
function htmlToText(html) {
  let out = '';
  // JSON-LD first and verbatim — the most quotable source of hours and addresses.
  const ld = [...String(html).matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
  for (const m of ld) {
    const blob = m[1].trim();
    try { out += '\n[JSON-LD]\n' + JSON.stringify(JSON.parse(blob)) + '\n'; }
    catch (e) { out += '\n[JSON-LD]\n' + blob + '\n'; }
  }
  const body = String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6]|section)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'").replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&[a-z]+;/gi, ' ')
    .replace(/[ \t ]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n');
  return (out + '\n' + body).trim();
}

async function fetchPages(urls) {
  const pages = [], blocked = [];
  for (const u of urls) {
    const res = await fetchUrl(u);
    if (!res.ok) { blocked.push({ url: u, error: res.error }); continue; }
    const text = htmlToText(res.body);
    if (!text || text.length < 80) { blocked.push({ url: u, error: 'no usable text (js_rendered?)' }); continue; }
    pages.push({ url: u, text });
  }
  return { pages, blocked };
}

// ─── the evidence gate ────────────────────────────────────────────────────────
// Hard rules 1 + 2, enforced rather than asked for: a field survives only when its quote is really
// in the text we really fetched.
const quoteNorm = (s) => String(s || '')
  .replace(/[‘’ʼ]/g, "'").replace(/[“”]/g, '"')
  .replace(/[‐-―−]/g, '-')
  .replace(/\s+/g, ' ').trim().toLowerCase();

function makeGate(pages) {
  const index = new Map();
  pages.forEach((p) => index.set(p.url, quoteNorm(p.text)));
  return function check(quote, url) {
    const q = quoteNorm(quote);
    if (q.length < 12) return { ok: false, why: 'quote too short to verify (<12 chars)' };
    if (url && index.has(url)) {
      if (index.get(url).includes(q)) return { ok: true, url };
      const other = [...index.entries()].find(([, t]) => t.includes(q));   // right quote, wrong page
      if (other) return { ok: true, url: other[0], moved: true };
      return { ok: false, why: 'quote not found in the fetched text of ' + url };
    }
    const found = [...index.entries()].find(([, t]) => t.includes(q));
    if (found) return { ok: true, url: found[0], moved: true };
    return { ok: false, why: url ? 'url was never fetched: ' + url : 'no url given' };
  };
}


// ─── Ollama ───────────────────────────────────────────────────────────────────
function ollama(pathname, payload) {
  return new Promise((resolve, reject) => {
    const u = new URL(OLLAMA_HOST + pathname);
    const lib = u.protocol === 'http:' ? http : https;
    const data = payload ? Buffer.from(JSON.stringify(payload)) : null;
    const req = lib.request({
      hostname: u.hostname, port: u.port, path: u.pathname, method: payload ? 'POST' : 'GET',
      headers: data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {},
      timeout: 600000,
    }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => body += c);
      res.on('end', () => {
        if (res.statusCode >= 400) return reject(new Error('ollama ' + res.statusCode + ': ' + body.slice(0, 400)));
        try { resolve(JSON.parse(body)); } catch (e) { reject(new Error('ollama: bad JSON: ' + body.slice(0, 200))); }
      });
    });
    req.on('timeout', () => { req.destroy(); reject(new Error('ollama: timeout')); });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

async function pickModel() {
  let tags;
  try { tags = await ollama('/api/tags'); }
  catch (e) { throw new Error('Ollama is not answering at ' + OLLAMA_HOST + ' (' + e.message + '). Start it, then re-run.'); }
  const have = (tags.models || []).map((m) => m.name);
  const hit = (want) => have.find((n) => n === want || n.startsWith(want + ':') || n.replace(/:latest$/, '') === want);
  const first = hit(MODEL_WANTED);
  const chosen = first || hit(MODEL_FALLBACK);
  if (!chosen) {
    throw new Error('neither ' + MODEL_WANTED + ' nor ' + MODEL_FALLBACK + ' is pulled. Installed: ' +
      (have.join(', ') || '(none)') + '. Run `ollama pull ' + MODEL_WANTED + '`, or set CURATE_MODEL.');
  }
  if (!first) console.log('  ! ' + MODEL_WANTED + ' not installed — falling back to ' + chosen);
  return chosen;
}


module.exports = {
  fs, path, os, OLLAMA_HOST, MODEL_WANTED, MODEL_FALLBACK, TODAY, slug, norm,
  discoverCurationDir, readTaste, fetchUrl, htmlToText, fetchPages, quoteNorm, makeGate, ollama, pickModel,
};
