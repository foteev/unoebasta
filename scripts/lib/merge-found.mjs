import { cleanUrl, sourceUrlKey, validateFound } from './csv.mjs';
import { readTable, replaceReadEntry } from './catalog.mjs';
import { assertSourceScope, sourceReview } from './source-reviews.mjs';
import { catalogFromArchive, catalogLinkOrder, catalogUsable } from '../../src/components/catalog.mjs';

const RANK = ['Clarkesworld', 'Lightspeed', 'Uncanny', 'Apex', 'Asimov', 'Analog', 'Strange Horizons', 'Reactor', 'GigaNotoSaurus', 'Escape Pod', 'WIRED', 'Baen'];
const rank = s => { const i = RANK.findIndex(r => s.includes(r)); return i < 0 ? RANK.length : i; };
const siteName = s => s.replace(/\s*\(Wayback\)\s*$/i, '');
const key = r => JSON.stringify([r.kind, r.lang || 'en', +r.part || '', sourceUrlKey(r.url)]);
const groups = (rows, getKey) => { const m = new Map(); for (const r of rows) { const k = getKey(r); if (!m.has(k)) m.set(k, []); m.get(k).push(r); } return m; };

export function mergeFound(source, originalData, rows, { archive = false, now = new Date().toISOString() } = {}) {
  assertSourceScope(rows);
  rows.forEach(validateFound); // Validate everything before changing either file.
  const data = structuredClone(originalData), read = readTable(source), changed = new Map();
  const stats = { added: 0, updated: 0, links: 0, fragments: 0, titles: 0, none: 0, skipped: [] };
  for (const [qid, all] of groups(rows, r => r.qid)) {
    const raw = data.works[qid];
    if (!raw) { stats.skipped.push(`${qid}: not in awards.json`); continue; }
    stats.none += all.filter(r => r.kind === 'none').length;
    const ok = all.filter(r => r.kind !== 'none' && (archive || r.archive !== 'yes'));
    if (all.some(r => r.archive === 'yes') && !archive) stats.skipped.push(`${qid}: Wayback requires --archive`);
    for (const r of ok) {
      const known = (r.lang === 'pl' && raw[1]) || (r.lang === 'ru' && raw[2]) || data['t_' + r.lang]?.[qid];
      const title = r.title.replace(/\s*[([][^()[\]]*[)\]]\s*$/, '').trim();
      if (r.lang !== 'en' && !known && title && title !== raw[0]) { (data['t_' + r.lang] ||= {})[qid] = title; stats.titles++; }
      if (r.kind !== 'fragment') continue;
      const x = (data.ex ||= {})[qid] ||= {}, u = cleanUrl(r.url), parsed = new URL(u);
      const shorthand = [['reactormag.com', 'en', 'r'], ['litres.ru', 'ru', 'lr'], ['legimi.pl', 'pl', 'lg']]
        .find(([host, lang]) => (parsed.hostname === host || parsed.hostname.endsWith('.' + host)) && lang === r.lang);
      if (shorthand && !x[shorthand[2]]) { x[shorthand[2]] = parsed.pathname + parsed.search + parsed.hash; stats.fragments++; }
      else if (!(shorthand && sourceUrlKey(new URL(x[shorthand[2]], parsed.origin).href) === sourceUrlKey(u))) {
        const list = x.o ||= [];
        if (!list.some(o => sourceUrlKey(o.u) === sourceUrlKey(u) && (o.l || 'en') === r.lang)) { list.push({ u, s: r.site, l: r.lang }); stats.fragments++; }
      }
    }
    const entry = structuredClone(read[qid] || { links: [] }), before = entry.links.length;
    const hadFull = entry.links.some(l => l.kind === 'full' && catalogUsable(l)); // a closed copy does not set the work's tier
    const selected = [];
    const candidates = ok.filter(r => ['full', 'audio'].includes(r.kind))
      .sort((a, b) => (+a.grade || 1) - (+b.grade || 1) || catalogFromArchive(a) - catalogFromArchive(b) || (a.tier === 'external') - (b.tier === 'external') || rank(a.site) - rank(b.site));
    for (const rs of groups(candidates, r => `${r.lang}|${r.kind}|${siteName(r.site)}`).values()) {
      // Keep every reviewed site, with multipart validation scoped to that site/language/kind.
      const site = rs[0].site;
      const chosen = rs.slice().sort((a, b) => (+a.part || 0) - (+b.part || 0));
      const combined = [...entry.links.filter(l => l.kind === chosen[0].kind && (l.lang || 'en') === chosen[0].lang && l.site === siteName(site)), ...chosen];
      if (combined.some(r => r.part)) {
        if (combined.some(r => !r.part)) throw new Error(`${qid}: cannot mix numbered and unnumbered parts for ${site}`);
        const parts = new Map();
        for (const r of combined) {
          if (parts.has(+r.part) && cleanUrl(parts.get(+r.part)) !== cleanUrl(r.url)) throw new Error(`${qid}: conflicting part ${r.part}`);
          parts.set(+r.part, r.url);
        }
        const max = Math.max(...parts.keys());
        if (max > 100 || Array.from({ length: max }, (_, i) => i + 1).some(p => !parts.has(p))) throw new Error(`${qid}: incomplete multipart source ${site}`);
      }
      for (const r of chosen) {
        if (entry.links.some(l => key(l) === key(r))) continue;
        const link = { kind: r.kind, url: cleanUrl(r.url), site: siteName(r.site) };
        const review = sourceReview(r);
        if (review?.access && review.access !== 'open') link.access = review.access;
        if (r.tier === 'external') Object.assign(link, { tier: 'external', rights: 'unknown', verification: r.kind === 'full' ? 'page' : 'metadata', evidence: r.evidence, checked_at: r.checked_at });
        if (read[qid]) link.added = now;
        if (r.archive === 'yes') link.archive = true;
        if (r.part) link.part = +r.part;
        if (r.lang !== 'en') link.lang = r.lang;
        if (r.grade) link.grade = +r.grade;
        else if (siteName(r.site).toLowerCase().includes('zanotowane') || link.url.includes('zanotowane.pl')) link.grade = 2;
        if (r.kind === 'full' && /(^|\.)baen\.com$/.test(new URL(r.url).hostname)) link.downloads = true;
        entry.links.push(link); selected.push(r);
      }
    }
    if (entry.links.length === before) continue;
    entry.links.sort(catalogLinkOrder);
    const texts = selected.filter(r => r.kind === 'full'), main = texts.find(r => r.lang === 'en') || texts[0] || selected[0];
    if (!read[qid] || (!hadFull && texts.length)) {
      const words = main.part ? texts.filter(r => r.lang === main.lang && siteName(r.site) === siteName(main.site) && r.part).reduce((n, r) => n + (+r.words || 0), 0) : +main.words || 0;
      if (words) entry.w = words;
      entry.tier = main.tier; entry.pub = main.pub.split(';')[0].trim();
      if (main.license) entry.license = main.license; else delete entry.license;
      if (selected.some(r => r.kind === 'full' && /(^|\.)baen\.com$/.test(new URL(r.url).hostname))) entry.note = 'note_baen';
    }
    if (!read[qid]) entry.added = now;
    changed.set(qid, entry); stats.links += entry.links.length - before;
    if (read[qid]) stats.updated++; else stats.added++;
  }
  for (const [qid, entry] of changed) {
    const line = `  ${qid}: ${JSON.stringify(entry).replaceAll('<', '\\u003c')},`;
    if (read[qid]) source = replaceReadEntry(source, qid, entry);
    else {
      const match = source.match(/\r?\n\};\r?\nconst CHANGELOG/);
      if (!match) throw new Error('READ end not found');
      const end = match.index;
      const nl = match[0].startsWith('\r\n') ? '\r\n' : '\n';
      source = source.slice(0, end) + nl + line + source.slice(end);
    }
  }
  if (stats.fragments) data.ex_at = now.slice(0, 10);
  return { source, data, stats };
}
