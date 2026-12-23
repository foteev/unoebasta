import { JSDOM } from 'jsdom';
import { parseCsv, cleanUrl } from './csv.mjs';

import { normalize, titleMatch, authorMatch, titlesFor, allAuthors, queryVariants } from './matching.mjs';
export { normalize, titleMatch, authorMatch } from './matching.mjs';
import { archiveItems } from './archive-search.mjs';
export const PROVIDER_VERSION = 2;
const matchesTitle = (w, lang, title) => titlesFor(w, lang).some(t => titleMatch(t, title));
const dedupe = rows => [...new Map(rows.map(c => [c.url, c])).values()];
const json = r => { try { return JSON.parse(r.body); } catch { throw new Error(`Invalid JSON from ${r.url}`); } };
const hostKey = url => new URL(url).hostname.replace(/^www\./, '');
const list = value => Array.isArray(value) ? value : value && typeof value === 'object' ? Object.values(value) : [];
const LANGUAGE = { en: 'English', pl: 'Polish', ru: 'Russian', es: 'Spanish' };
const baseCandidate = (w, lang, response, values) => ({ qid: w.qid, title: w.titles[lang], form: w.form, lang,
  authors: w.authors, isfdb_title_id: w.isfdb || null, fantlab_work_id: w.fantlab || null,
  source_checked_at: response.checked_at, metadata_url: response.url,
  match: { title: 'exact', author: 'confirmed' }, review: { status: 'pending' }, ...values });

let pgCatalog;
async function gutenberg(w, lang, http) {
  const r = await http.get('https://www.gutenberg.org/cache/epub/feeds/pg_catalog.csv');
  if (pgCatalog?.body !== r.body) pgCatalog = { body: r.body, rows: parseCsv(r.body) };
  const rows = pgCatalog.rows;
  if (!rows.length || !('Text#' in rows[0]) || !('Authors' in rows[0])) throw new Error('Gutenberg catalog schema changed');
  const candidates = rows.filter(b => /^\d+$/.test(b['Text#']) && b.Type === 'Text' && b.Language.split(/[,;]\s*/).includes(lang)
    && matchesTitle(w, lang, b.Title.split('\n')[0]) && allAuthors(w, b.Authors.split(';'), lang))
    .map(b => baseCandidate(w, lang, r, { title: b.Title.split('\n')[0], site: 'Project Gutenberg', url: `https://www.gutenberg.org/ebooks/${b['Text#']}`,
      proposed_kind: 'full', proposed_tier: 't2us', notes: 'Catalog match only. Open the ebook and verify the target work, completeness and US rights statement.' }));
  return { candidates, scope: 'Project Gutenberg metadata catalog: exact title, author and language' };
}

async function librivox(w, lang, http) {
  const titles = titlesFor(w, lang), candidates = []; let incomplete = titles.length > 8;
  for (const title of titles.slice(0, 8)) {
    const url = new URL('https://librivox.org/api/feed/audiobooks/');
    url.search = new URLSearchParams({ title, format: 'json', extended: '1', limit: '500' }).toString();
    let r;
    try { r = await http.get(url.href); }
    catch (e) {
      let body; try { body = JSON.parse(e.body); } catch { /* not an API response */ }
      if (e.status === 404 && body?.error === 'Audiobooks could not be found') continue;
      throw e;
    }
    const body = json(r);
    if (!('books' in body)) {
      if (body.error && /no results|not found|no audiobooks found/i.test(String(body.error))) continue;
      throw new Error('LibriVox schema changed or API returned an error');
    }
    const books = list(body.books); incomplete ||= books.length >= 500;
    candidates.push(...books.filter(b => matchesTitle(w, lang, b.title) && normalize(b.language) === normalize(LANGUAGE[lang])
      && allAuthors(w, list(b.authors).map(a => `${a.first_name || ''} ${a.last_name || ''}`), lang))
      .filter(b => b.url_librivox).map(b => baseCandidate(w, lang, r, { title: b.title, site: 'LibriVox', url: cleanUrl(b.url_librivox),
        proposed_kind: 'audio', proposed_tier: 't2us', notes: 'Human reading. Verify complete recording, author and the applicable public-domain status on the episode page.' })));
  }
  return { candidates: dedupe(candidates), scope: `LibriVox: ${Math.min(titles.length, 8)} title variants, all authors and ${lang} language`, incomplete };
}

async function google(w, lang, http) {
  if (!http.googleBooksConfigured) {
    const error = new Error('Google Books needs GOOGLE_BOOKS_API_KEY; set it in the environment or repository Actions secrets');
    error.code = 'CONFIGURATION_REQUIRED'; throw error;
  }
  const variants = queryVariants(w, lang), candidates = []; let incomplete = variants.truncated;
  for (const query of variants.queries) {
    const url = new URL('https://www.googleapis.com/books/v1/volumes');
    url.search = new URLSearchParams({ q: `intitle:"${query.title.replaceAll('"', '')}" ${query.authors.map(a => `inauthor:"${a.replaceAll('"', '')}"`).join(' ')}`,
      langRestrict: lang, printType: 'books', maxResults: '40', projection: 'full' }).toString();
    const r = await http.get(url.href), body = json(r);
    if (body.error || !Number.isFinite(body.totalItems)) throw new Error('Google Books API error or schema changed');
    incomplete ||= body.totalItems > 40;
    candidates.push(...(body.items || []).filter(b => b.volumeInfo?.language === lang && matchesTitle(w, lang, b.volumeInfo.title)
      && allAuthors(w, b.volumeInfo.authors || [], lang) && ['ALL_PAGES', 'PARTIAL'].includes(b.accessInfo?.viewability))
      .filter(b => /^[\w-]+$/.test(b.id)).map(b => baseCandidate(w, lang, r, { title: b.volumeInfo.title, site: 'Google Books', url: `https://books.google.com/books?id=${b.id}`,
        proposed_kind: 'fragment', proposed_tier: 'frag', country: b.accessInfo.country || 'unknown', viewability: b.accessInfo.viewability,
        pub: `${b.volumeInfo.publisher || ''} ${b.volumeInfo.publishedDate || ''}`.trim(),
        notes: 'Preview depends on country. Open visible pages and check that the target story is actually present; a collection preview is insufficient.' })));
  }
  let scope = `Google Books: first 40 results for each of ${variants.queries.length} title/author variants in ${lang}`;
  if (w.form !== 'novel') {
    const inside = await googleCollections(w, lang, http);
    candidates.push(...inside); scope += '; collections and anthologies that mention the story title and the author';
  }
  return { candidates: dedupe(candidates), scope, incomplete };
}

// A short story has no volume of its own: look for the author's collections, then for anthologies that name both.
const mentions = (text, phrase) => ` ${normalize(text)} `.includes(` ${normalize(phrase)} `);
async function googleCollections(w, lang, http) {
  const { queries } = queryVariants(w, lang), first = queries[0], found = [];
  if (!first) return found;
  const title = first.title.replaceAll('"', ''), author = first.authors[0].replaceAll('"', '');
  for (const [q, own] of [[`"${title}" inauthor:"${author}"`, true], [`"${title}" "${author}"`, false]]) {
    const url = new URL('https://www.googleapis.com/books/v1/volumes');
    url.search = new URLSearchParams({ q, langRestrict: lang, printType: 'books', maxResults: '20', projection: 'full' }).toString();
    const r = await http.get(url.href), body = json(r);
    if (body.error || !Number.isFinite(body.totalItems)) throw new Error('Google Books API error or schema changed');
    for (const b of body.items || []) {
      const v = b.volumeInfo || {}, text = `${b.searchInfo?.textSnippet || ''} ${v.description || ''}`.replace(/<[^>]+>/g, ' ');
      if (!/^[\w-]+$/.test(b.id) || v.language !== lang || !['ALL_PAGES', 'PARTIAL'].includes(b.accessInfo?.viewability) || matchesTitle(w, lang, v.title)) continue;
      const byAuthor = allAuthors(w, v.authors || [], lang);
      if (!mentions(text, title) || (own ? !byAuthor : !byAuthor && !mentions(text, author.split(' ').at(-1)))) continue;
      found.push(baseCandidate(w, lang, r, { title: w.titles[lang] || title, site: 'Google Books', url: `https://books.google.com/books?id=${b.id}`,
        proposed_kind: 'fragment', proposed_tier: 'frag', country: b.accessInfo.country || 'unknown', viewability: b.accessInfo.viewability,
        pub: `${v.title || ''}; ${v.publisher || ''} ${v.publishedDate || ''}`.trim(), match: { title: 'in contents', author: byAuthor ? 'confirmed' : 'unconfirmed' },
        notes: `Collection lead: "${v.title}" mentions the story. Open the preview and find the story's own pages; a visible table of contents is not enough.` }));
    }
  }
  return dedupe(found).slice(0, 6);
}

// Worlds Without End lists award winners, including short fiction. Its pages hold publisher excerpts and
// "Read the full story for free at …" links, so it finds copies whose own sites have no search.
const WWE = 'https://www.worldswithoutend.com/';
const clean = el => (el?.textContent || '').replace(/\s+/g, ' ').trim();
async function worldswithoutend(w, lang, http) {
  const titles = titlesFor(w, lang), candidates = [], pages = new Map();
  for (const title of titles.slice(0, 4)) {
    const url = new URL('searchwwe.asp', WWE); url.searchParams.set('st', title);
    const r = await http.get(url.href), dom = new JSDOM(r.body), d = dom.window.document;
    try {
      if (!/Search Results/i.test(d.body.textContent)) throw new Error('Unrecognized Worlds Without End search layout');
      for (const p of d.querySelectorAll('p.searchtitle')) {
        const link = p.querySelector('a[href*="novel.asp"]'), id = link?.getAttribute('href').match(/id=(\d+)/i)?.[1];
        let author = p.nextElementSibling;
        if (!author?.matches('p.searchauthor')) author = p.parentElement.querySelector('p.searchauthor');
        const names = [...(author?.querySelectorAll('a') || [])].map(clean);
        if (id && matchesTitle(w, lang, clean(link)) && allAuthors(w, names.length ? names : clean(author).split(/\s*(?:,|;|&|\band\b)\s*/), lang)) pages.set(id, clean(link));
      }
    } finally { dom.window.close(); }
  }
  for (const [id, title] of [...pages].slice(0, 4)) {
    const page = `${WWE}novel.asp?ID=${id}`, r = await http.get(page);
    const start = r.body.indexOf('<!-- EXCERPT -->'), end = r.body.indexOf('<!-- REVIEWS -->', start);
    if (start < 0 || end < 0) throw new Error(`Unrecognized Worlds Without End book page ${id}`);
    const synopsis = Math.max(0, r.body.indexOf('<!-- SYNOPSIS -->')); // the menus above it link to other books
    const dom = new JSDOM(r.body.slice(synopsis, start)), excerpt = new JSDOM(r.body.slice(start, end));
    try {
      const words = clean(excerpt.window.document.body).split(' ').length;
      if (words >= 120) candidates.push(baseCandidate(w, lang, r, { title, site: 'Worlds Without End', url: page, proposed_kind: 'fragment', only_kind: 'fragment', proposed_tier: 'frag',
        notes: `Excerpt of about ${words} words on the page. Check that it is the story's own text and see the copyright line under it.` }));
      for (const a of dom.window.document.querySelectorAll('p a[href^="http"]')) {
        const sentence = clean(a.closest('p'));
        if (!/\b(?:read|listen)\b.*\bfree\b/i.test(sentence) || hostKey(a.href) === hostKey(WWE)) continue;
        const audio = /\blisten\b/i.test(sentence) && !/\bread\b/i.test(sentence), kind = audio ? 'audio' : 'full', url = cleanUrl(a.href);
        candidates.push(baseCandidate(w, lang, r, { title, site: hostKey(url), url, proposed_kind: kind, only_kind: kind, proposed_tier: 'external',
          notes: `Worlds Without End says: "${sentence.slice(0, 160)}". Open the address. If the page is gone, look for a saved copy at https://web.archive.org/web/2012/${url}` }));
      }
    } finally { dom.window.close(); excerpt.window.close(); }
  }
  return { candidates: dedupe(candidates), scope: `Worlds Without End: title search and ${Math.min(pages.size, 4)} matching book pages (excerpt and free-copy links)`, incomplete: titles.length > 4 };
}

const MAGAZINES = {
  clarkesworld: ['Clarkesworld', 'https://clarkesworldmagazine.com/'],
  escapepod: ['Escape Pod', 'https://escapepod.org/'],
  podcastle: ['PodCastle', 'https://podcastle.org/'],
  pseudopod: ['PseudoPod', 'https://pseudopod.org/']
};
const episodeTitle = s => s.replace(/^\s*(?:Escape\s*Pod|PodCastle|PseudoPod|EP|PC|PP)\s*(?:Flash\s*on\s*the\s*Borderlands\s*)?\d+[\w.]*\s*[:–—-]\s*/i, '').trim();
async function magazine(provider, w, lang, http) {
  const [site, origin] = MAGAZINES[provider], titles = titlesFor(w, lang), links = [];
  for (const title of titles.slice(0, 8)) {
    const url = new URL(origin); url.searchParams.set('s', title);
    const r = await http.get(url.href), dom = new JSDOM(r.body), doc = dom.window.document;
    try {
      if (doc.querySelector('title')?.textContent.match(/just a moment|access denied|captcha/i)) throw new Error('Search blocked by challenge page');
      const found = [...doc.querySelectorAll('h1 a[href], h2 a[href], h3 a[href], .post_title a[href], .entry-title a[href]')]
        .filter(a => matchesTitle(w, lang, episodeTitle(a.textContent))).map(a => new URL(a.getAttribute('href'), origin).href)
        .filter(u => hostKey(u) === hostKey(origin) && !new URL(u).search);
      const recognized = found.length || doc.querySelector('article, .post, .search-results, .no-results') || /nothing found|no results|no posts/i.test(doc.body.textContent);
      if (!recognized) throw new Error('Unrecognized magazine search layout');
      links.push(...found);
    } finally { dom.window.close(); }
  }
  const candidates = [];
  for (const u of [...new Set(links)].slice(0, 10)) {
    const page = await http.get(u), detail = new JSDOM(page.body), d = detail.window.document;
    try {
      const headline = [...d.querySelectorAll('h1, h2.post_title, [itemprop="headline"]')].find(el => matchesTitle(w, lang, episodeTitle(el.textContent)));
      if (!headline) throw new Error(`Cannot confirm title at ${u}`);
      const names = provider === 'clarkesworld' ? [...d.querySelectorAll('.byline, .entry-author, [rel="author"], meta[name="author"]')].map(el => el.getAttribute('content') || el.textContent) : [d.querySelector('.author_name')?.textContent || ''];
      const confirmed = allAuthors(w, names, lang);
      const canonical = d.querySelector('link[rel="canonical"]')?.href;
      const final = canonical && hostKey(canonical) === hostKey(origin) ? canonical : page.final_url;
      const audio = !!d.querySelector('audio, .podcast_player, .podcast_wrapper, a[href$=".mp3"]');
      candidates.push(baseCandidate(w, lang, page, { title: episodeTitle(headline.textContent), site, url: cleanUrl(final), proposed_kind: audio ? 'audio' : 'full', proposed_tier: 't2',
        match: { title: 'exact', author: confirmed ? 'confirmed' : 'unconfirmed' },
        notes: 'Exact title on publisher page. Manually check author credit, story versus review/excerpt, completeness, language, rights and human narration. HTTP 200 does not prove full access.' }));
    } finally { detail.window.close(); }
  }
  return { candidates, scope: `${site}: first search page and up to 10 exact-title pages`, incomplete: titles.length > 8 || links.length > 10 };
}

async function archive(w, lang, http) {
  const { items, scope, incomplete } = await archiveItems(w, lang, http);
  return { scope, incomplete, candidates: items.map(x => baseCandidate(w, lang, x.response, { site: 'Internet Archive', url: `https://archive.org/details/${x.id}`,
    proposed_kind: 'full', only_kind: 'full', proposed_tier: 'external', match: { title: 'container', author: 'unconfirmed' },
    notes: `${x.access === 'open' ? 'Open item' : 'Free loan with an account'}, "${x.title}": ${x.why}. Open the reader, search inside for the title and note the first and last page. For an open scan read the last lines too. Quote any copyright notice in the evidence.` })) };
}

export const PROVIDERS = {
  archive: { kinds: ['full'], languages: ['en'], search: archive },
  gutenberg: { kinds: ['full'], languages: ['en', 'pl', 'ru', 'es'], search: gutenberg },
  librivox: { kinds: ['audio'], languages: ['en', 'pl', 'ru', 'es'], search: librivox },
  worldswithoutend: { kinds: ['full', 'audio', 'fragment'], languages: ['en'], search: worldswithoutend },
  google: { kinds: ['fragment'], languages: ['en', 'pl', 'ru', 'es'], search: google },
  ...Object.fromEntries(Object.keys(MAGAZINES).map(id => [id, { kinds: ['full', 'audio'], languages: ['en'], search: (w, l, h) => magazine(id, w, l, h) }]))
};
