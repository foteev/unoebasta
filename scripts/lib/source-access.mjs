// Who can open each catalog text and recording, and the order of a work's links from best to worst.
// A probe that cannot tell (a timeout, a bot check, a region block) returns null: the stored value stays and a person checks.
import { CATALOG_ACCESS, catalogLinkOrder, catalogUsable } from '../../src/components/catalog.mjs';
import { readTable, replaceReadEntry } from './catalog.mjs';
import { sourceUrlKey } from './csv.mjs';
import { sourceReview, SOURCE_REVIEWS } from './source-reviews.mjs';

const hostOf = url => { try { return new URL(url).hostname.toLowerCase(); } catch { return ''; } };
const onHost = (url, host) => { const h = hostOf(url); return h === host || h.endsWith('.' + host); };

// Paid plans, known from the address alone. Scribd /document/ pages are user uploads with a guest view, so they are not here.
const SUBSCRIPTION = [
  [url => onHost(url, 'everand.com'), 'Everand subscription'],
  [url => onHost(url, 'scribd.com') && /^\/(book|audiobook)\//.test(new URL(url).pathname), 'Scribd subscription'],
];

export function archiveId(url) {
  if (!onHost(url, 'archive.org') || hostOf(url) === 'web.archive.org') return null; // Wayback copies are pages, not items
  const [route, id] = new URL(url).pathname.split('/').filter(Boolean);
  return ['details', 'download', 'stream', 'embed'].includes(route) && id ? decodeURIComponent(id) : null;
}

// archive.org answers {} for an identifier it does not know. `inlibrary` is the lending library: any free account can
// borrow a copy. A restricted item outside it opens only for readers with a print disability. To re-check this rule,
// compare with is_lendable at https://archive.org/services/loans/loan/?action=availability&identifier=<id>.
export function archiveAccess(item) {
  if (item && typeof item === 'object' && !Object.keys(item).length) return { access: 'gone', why: 'no such item on archive.org' };
  if (item?.is_dark) return { access: 'gone', why: 'item withdrawn' };
  const m = item?.metadata;
  if (!m) return null; // an error body or another answer: a person checks
  if (String(m['access-restricted-item']) !== 'true') return { access: 'open', why: '' };
  const collections = [].concat(m.collection || []);
  if (collections.includes('inlibrary')) return { access: 'borrow', why: 'lending library: free account, limited copies' };
  if (collections.includes('printdisabled')) return { access: 'print_disabled', why: 'print-disabled collection only' };
  return null;
}

export function youtubeWatchUrl(url) {
  const host = hostOf(url);
  let id = '';
  if (host === 'youtu.be') id = new URL(url).pathname.slice(1);
  else if (host === 'youtube.com' || host.endsWith('.youtube.com')) id = new URL(url).searchParams.get('v') || '';
  return /^[\w-]{11}$/.test(id) ? `https://www.youtube.com/watch?v=${id}` : null;
}

// oEmbed refuses videos whose owner turned off embedding, so it cannot tell a removed video. The watch page can.
export function youtubeAccess(html) {
  const status = String(html).match(/"playabilityStatus":\{"status":"([A-Z_]+)"(?:,"reason":"([^"]*)")?/);
  if (!status) return null; // a consent or bot-check page
  if (status[1] === 'OK') return { access: 'open', why: '' };
  if (status[1] === 'ERROR') return { access: 'gone', why: status[2] || 'video unavailable' };
  return null; // LOGIN_REQUIRED, UNPLAYABLE: an age gate, a region block or a bot check
}

export function knigavuheAccess(html) {
  if (/class="book_blocked"/.test(html)) return { access: 'gone', why: 'blocked at the rights holder’s request' };
  if (/class="book_player"/.test(html)) return { access: 'open', why: '' };
  return null; // not a book page: a challenge or an error screen
}

// How to check one address: a rule needs no request; a probe names the address to fetch and how to read the answer.
export function accessProbe(url) {
  const rule = SUBSCRIPTION.find(([test]) => test(url));
  if (rule) return { source: 'rule', result: { access: 'subscription', why: rule[1] } };
  const id = archiveId(url);
  if (id) return { source: 'archive.org', fetch: `https://archive.org/metadata/${encodeURIComponent(id)}`, parse: body => archiveAccess(JSON.parse(body)) };
  const watch = youtubeWatchUrl(url);
  if (watch) return { source: 'youtube', fetch: watch, parse: youtubeAccess };
  if (onHost(url, 'knigavuhe.org')) return { source: 'knigavuhe', fetch: url, parse: knigavuheAccess };
  return null;
}

// A person opened this copy, so an address rule must not overrule them. A review with `access` decides the level;
// a confirmed review without it leaves the stored level alone and puts the link on the hand-check list.
export function reviewedAccess(row, reviews = SOURCE_REVIEWS) {
  const review = sourceReview({ qid: row.q, lang: row.lang, url: row.url }, reviews);
  if (!review || (review.allowed_kinds && !review.allowed_kinds.includes(row.kind))) return null;
  const day = String(review.checked_at || '').slice(0, 10);
  if (review.access) return { observed: { access: review.access, why: `reader check ${day}` } };
  return review.status === 'scope_confirmed' ? { observed: null, error: `a reader confirmed this copy on ${day}; open it again and set "access" in data/source-reviews.json` } : null;
}

const sameLink = (l, r) => l.kind === r.kind && (l.lang || 'en') === r.lang && (+l.part || 0) === (+r.part || 0) && sourceUrlKey(l.url) === sourceUrlKey(r.url);

// One row per text and recording in READ. `observed` is null when nothing could tell; `error` says why.
export async function checkAccess(read, http, { qids = null, reviews = SOURCE_REVIEWS } = {}) {
  const rows = [];
  for (const [q, entry] of Object.entries(read)) {
    if (qids && !qids.includes(q)) continue;
    for (const l of entry.links || []) {
      if (!['full', 'audio'].includes(l.kind)) continue;
      rows.push({ q, kind: l.kind, lang: l.lang || 'en', part: l.part || '', site: l.site || hostOf(l.url), url: l.url, stored: l.access || 'open', probe: accessProbe(l.url) });
    }
  }
  await Promise.all(rows.map(async row => {
    const { probe } = row;
    if (!probe) return Object.assign(row, { source: '', observed: null }, reviewedAccess(row, reviews));
    row.source = probe.source;
    if (probe.result) { Object.assign(row, reviewedAccess(row, reviews) || { observed: probe.result }); return; }
    try {
      row.observed = probe.parse((await http.get(probe.fetch)).body);
      if (!row.observed) row.error = 'the page did not say';
    } catch (e) {
      // A missing page is gone; any other failure (timeout, 403, 429, 5xx) is for a person to check.
      row.observed = [404, 410].includes(e.status) ? { access: 'gone', why: `HTTP ${e.status}` } : null;
      if (!row.observed) row.error = e.message || String(e);
    }
  }));
  for (const row of rows) delete row.probe;
  return rows;
}

export const accessChanges = rows => rows.filter(r => r.observed && r.observed.access !== r.stored);

// Saves each observed level on its link (open removes the field) and orders the works' links best first: every work,
// or only `qids` when given. Only works whose links change are rewritten.
export function applyAccess(source, rows, { qids = null } = {}) {
  const read = readTable(source), changed = [];
  for (const [q, entry] of Object.entries(read)) {
    if (qids && !qids.includes(q)) continue;
    let dirty = false;
    for (const r of rows) {
      if (r.q !== q || !r.observed || r.observed.access === r.stored) continue;
      const link = entry.links.find(l => sameLink(l, r));
      if (!link) continue;
      if (r.observed.access === 'open') delete link.access; else link.access = r.observed.access;
      dirty = true;
    }
    const sorted = entry.links.slice().sort(catalogLinkOrder);
    if (sorted.some((l, i) => l !== entry.links[i])) { entry.links = sorted; dirty = true; }
    if (dirty) { source = replaceReadEntry(source, q, entry); changed.push(q); }
  }
  return { source, changed };
}

// A language and kind whose every link is closed to most readers: the search should look there for a better source.
export function closedSources(read, rows = []) {
  const observed = new Map(rows.filter(r => r.observed).map(r => [JSON.stringify([r.q, r.kind, r.lang, +r.part || 0, sourceUrlKey(r.url)]), r.observed.access]));
  const accessOf = (q, l) => observed.get(JSON.stringify([q, l.kind, l.lang || 'en', +l.part || 0, sourceUrlKey(l.url)])) || l.access || 'open';
  const out = [];
  for (const [q, entry] of Object.entries(read)) {
    const groups = new Map();
    for (const l of entry.links || []) {
      if (!['full', 'audio'].includes(l.kind)) continue;
      const key = `${l.lang || 'en'}|${l.kind}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({ ...l, access: accessOf(q, l) });
    }
    for (const [key, links] of groups) {
      if (links.some(catalogUsable)) continue;
      const [lang, kind] = key.split('|'), best = links.sort(catalogLinkOrder)[0];
      out.push({ q, lang, kind, access: best.access, site: best.site, url: best.url });
    }
  }
  return out;
}

const cell = v => String(v ?? '').replace(/\|/g, '\\|').replace(/\s+/g, ' ');
export function accessReport(rows, read) {
  const count = Object.fromEntries(CATALOG_ACCESS.map(a => [a, 0]));
  for (const r of rows) if (r.observed) count[r.observed.access]++;
  const changes = accessChanges(rows), unsure = rows.filter(r => r.source && !r.observed), closed = closedSources(read, rows);
  const md = [`## Source access: ${rows.length} texts and recordings`, '',
    'Probes: archive.org item metadata, YouTube watch pages and knigavuhe pages; Everand and Scribd books by address. Other sites are not probed here; scripts/check-links.mjs checks that they answer.', '',
    `- checked: ${rows.filter(r => r.observed).length} (${CATALOG_ACCESS.map(a => `${a} ${count[a]}`).join(', ')})`,
    `- not probed (no probe for the site): ${rows.filter(r => !r.source).length}`,
    `- changed since the catalog was written: ${changes.length}`,
    `- to check by hand: ${unsure.length}`,
    `- languages and kinds with no usable source: ${closed.length}`, ''];
  if (changes.length) md.push('### Changed', '| QID | kind | lang | site | was | now | why | url |', '|---|---|---|---|---|---|---|---|',
    ...changes.map(r => `| ${r.q} | ${r.kind} | ${r.lang} | ${cell(r.site)} | ${r.stored} | ${r.observed.access} | ${cell(r.observed.why)} | ${r.url} |`), '');
  if (unsure.length) md.push('### To check by hand', '| QID | kind | lang | site | reason | url |', '|---|---|---|---|---|---|',
    ...unsure.map(r => `| ${r.q} | ${r.kind} | ${r.lang} | ${cell(r.site)} | ${cell(r.error)} | ${r.url} |`), '');
  if (closed.length) md.push('### No usable source: search for a better one', '| QID | lang | kind | best now | site | url |', '|---|---|---|---|---|---|',
    ...closed.map(c => `| ${c.q} | ${c.lang} | ${c.kind} | ${c.access} | ${cell(c.site)} | ${c.url} |`), '');
  return md.join('\n');
}
