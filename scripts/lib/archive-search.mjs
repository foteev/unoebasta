// Short fiction is mostly found inside something else: an anthology, a collection, the magazine that first printed it.
// ISFDB lists those books and issues; archive.org is then asked for each of them. A hit is only a candidate:
// a person opens the reader and checks the pages. Archive copies are accepted and listed below better sources.
import { JSDOM } from 'jsdom';
import { normalize, titleMatch, titlesFor } from './matching.mjs';

export const ISFDB_MIRROR = 'https://isfdb.stoecker.eu/cgi-bin/title.cgi?'; // isfdb.org itself refuses scripts
const SEARCH = 'https://archive.org/advancedsearch.php';
const MAX_BOOKS = 10, MAX_CANDIDATES = 6;
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const SEASONS = ['spring', 'summer', 'autumn', 'fall', 'winter'];
// How uploaders name the magazines, when it is not simply the magazine's title.
const MAGAZINE_WORDS = [[/asimov/i, ['asimov*']], [/analog/i, ['analog']], [/fantasy\W+(?:and\W+)?science fiction/i, ['fantasy', 'science', 'fiction']], [/twilight zone/i, ['twilight', 'zone']]];
const surname = name => normalize(name).split(' ').at(-1);
const words = value => normalize(value).split(' ').filter(Boolean);
const FILLER = new Set(['the', 'a', 'an', 'of', 'and', 'in', 'on', 'from', 'for', 'by', 'to', 's', 'other', 'stories', 'volume', 'vol', 'no', 'edition']);
const keyWords = title => words(title).filter(x => !FILLER.has(x));
const text = el => (el?.textContent || '').replace(/\s+/g, ' ').trim();

export function parsePublications(html) {
  const dom = new JSDOM(html);
  try {
    const d = dom.window.document;
    if (!d.querySelector('table.publications') && !/Publications/.test(d.body.textContent)) throw new Error('Unrecognized ISFDB title page');
    d.querySelectorAll('.tooltiptext, sup.mouseover').forEach(x => x.remove());
    return [...d.querySelectorAll('table.publications tr')].map(tr => [...tr.querySelectorAll('td')].map(text)).filter(c => c.length >= 6)
      .map(c => ({ title: c[0], year: +(c[1].match(/^\d{4}/)?.[0] || 0), people: c[2].replace(/^ed\.\s*/i, '').split(/\s*,\s*/).filter(Boolean), format: c[7] || '' }))
      .filter(p => p.title && !/audio|ebook|digital/i.test(p.format));
  } finally { dom.window.close(); }
}
// "Asimov's Science Fiction, December 1994" -> an issue; anything else is a book.
export function issueOf(title) {
  const m = title.match(/^(.+?),\s*(?:Mid-)?([A-Z][a-z]+)(?:\s*[-–/]\s*[A-Z][a-z]+)?\s+(\d{4})$/); if (!m) return null;
  const when = m[2].toLowerCase(), month = MONTHS.indexOf(when) + 1;
  if (!month && !SEASONS.includes(when)) return null;
  const known = MAGAZINE_WORDS.find(([re]) => re.test(m[1]));
  return { magazine: known ? known[1] : keyWords(m[1]).filter(x => !/^v?\d/.test(x)), year: m[3], when, month: month ? String(month).padStart(2, '0') : '' };
}
const query = q => { const u = new URL(SEARCH); u.searchParams.set('q', `mediatype:texts AND (${q})`);
  for (const f of ['identifier', 'title', 'creator', 'date', 'access-restricted-item', 'collection']) u.searchParams.append('fl[]', f);
  u.searchParams.set('rows', '40'); u.searchParams.set('output', 'json'); return u.href; };
export const itemAccess = d => String(d['access-restricted-item']) !== 'true' ? 'open' : [].concat(d.collection || []).includes('inlibrary') ? 'borrow' : 'print_disabled';

export function matchesIssue(issue, d) {
  const t = words(d.title), has = x => x.endsWith('*') ? t.some(w => w.startsWith(x.slice(0, -1))) : t.includes(x);
  return issue.magazine.every(has) && t.includes(issue.year) && (t.includes(issue.when) || t.includes(issue.when.slice(0, 3))
    || !!issue.month && t.some((w, i) => i && t[i - 1] === issue.year && +w === +issue.month));
}
export function matchesBook(book, d) {
  const t = words(d.title), need = keyWords(book.title), year = +(String(d.date || '').match(/\d{4}/)?.[0] || 0), people = words([].concat(d.creator || []).join(' '));
  // One telling word ("Impossible Stories") fits too many books: then the whole title must open the item's title.
  const named = need.length > 1 ? need.every(x => t.includes(x)) : ` ${normalize(d.title)} `.replace(/^ (?:the|an?) /, ' ').startsWith(` ${normalize(book.title)} `.replace(/^ (?:the|an?) /, ' '));
  return need.length > 0 && named && (book.people.some(p => people.includes(surname(p))) || !!year && !!book.year && Math.abs(year - book.year) <= 1);
}

export async function archiveItems(w, lang, http) {
  const found = new Map(), author = surname(w.authors[0]), isfdb = w.isfdb || w.qid.match(/^T(\d+)$/)?.[1];
  const titles = titlesFor(w, lang).slice(0, 4); let closed = 0, asked = 0;
  const ask = async (q, accept, why) => {
    const r = await http.get(query(q)); let docs; asked++;
    try { docs = JSON.parse(r.body).response.docs; } catch { throw new Error('Unrecognized archive.org search answer'); }
    if (!Array.isArray(docs)) throw new Error('Unrecognized archive.org search answer');
    for (const d of docs) {
      if (!d.identifier || found.has(d.identifier) || !accept(d)) continue;
      const access = itemAccess(d); if (access === 'print_disabled') closed++;
      found.set(d.identifier, { id: d.identifier, title: String(d.title), access, why, response: r });
    }
  };
  for (const title of titles) {
    const phrase = title.replace(/["\\]/g, ' ');
    const near = keyWords(title).length > 1 ? author : normalize(w.authors[0]); // "Echo" and a common surname meet in many texts
    await ask(`(title:"${phrase}" AND creator:${author}) OR description:"${phrase} ${near}"~4`,
      d => !titleMatch(d.title, title) || words([].concat(d.creator || []).join(' ')).includes(author), `its title or contents list names "${title}"`);
  }
  let books = [];
  if (w.form !== 'novel' && isfdb) {
    const seen = new Set();
    books = parsePublications((await http.get(ISFDB_MIRROR + isfdb)).body).filter(p => { const k = normalize(p.title); return keyWords(p.title).length && /^[\x20-\x7e’‘]+$/.test(p.title) && !titles.some(t => titleMatch(t, p.title)) && !seen.has(k) && seen.add(k); });
    for (const book of books.slice(0, MAX_BOOKS)) {
      const issue = issueOf(book.title);
      if (issue && !issue.magazine.length) continue;
      await ask(issue ? `title:(${issue.magazine.join(' AND ')}) AND title:${issue.year} AND title:(${[issue.month, issue.when].filter(Boolean).join(' OR ')})` : `title:(${keyWords(book.title).slice(0, 8).join(' AND ')})`,
        d => issue ? matchesIssue(issue, d) : matchesBook(book, d), `ISFDB lists the work in "${book.title}"${book.year && !issue ? ` (${book.year})` : ''}`);
    }
  }
  const rank = { open: 0, borrow: 1 }, readable = [...found.values()].filter(x => x.access in rank).sort((a, b) => rank[a.access] - rank[b.access]);
  return { items: readable.slice(0, MAX_CANDIDATES), scope: `archive.org: ${asked} searches by title, contents list and ${Math.min(books.length, MAX_BOOKS)} of ${books.length} books and issues from ISFDB; ${closed} item(s) only for readers with a print disability`,
    incomplete: books.length > MAX_BOOKS || readable.length > MAX_CANDIDATES };
}
