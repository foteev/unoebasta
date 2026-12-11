import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FOUND_FIELDS, parseCsv, toCsv, validateFound, sourceUrlKey } from '../scripts/lib/csv.mjs';
import { readTable, loadCatalog } from '../scripts/lib/catalog.mjs';
import { mergeFound } from '../scripts/lib/merge-found.mjs';
import { importPending } from '../scripts/import-pending.mjs';
import { coverageTotals } from '../scripts/lib/coverage-totals.mjs';
import { pageAccessIssue } from '../scripts/lib/link-access.mjs';
import { assertSourceScope, SOURCE_REVIEWS } from '../scripts/lib/source-reviews.mjs';
import { CachedHttp, HttpError, hash } from '../scripts/lib/http.mjs';
import { PROVIDERS, titleMatch, authorMatch } from '../scripts/lib/providers.mjs';
import { loadState, runSearch, reviewCandidate, approvedRows, selectWorks } from '../scripts/lib/search.mjs';
import { accessProbe, archiveAccess, archiveId, youtubeAccess, knigavuheAccess, applyAccess, checkAccess } from '../scripts/lib/source-access.mjs';

const instant = '2026-11-02T12:00:00Z';
const row = changes => ({ ...Object.fromEntries(FOUND_FIELDS.map(k => [k, ''])), qid: 'Q1', title: 'Red Planet', form: 'novel', lang: 'en', kind: 'full',
  site: 'Publisher', url: 'https://example.org/red', tier: 't2', words: '1000', pub: 'Magazine', evidence: 'Opened and checked full story and author', checked_at: instant, ...changes });
const data = () => ({ works: { Q1: ['Red Planet', 0, 0, ['Q9'], 1, 0, 1949] }, authors: { Q9: ['Robert A. Heinlein'] }, ex: {} });
const source = entries => `const READ = {\n${Object.entries(entries).map(([k, v]) => `  ${k}: ${JSON.stringify(v)},`).join('\n')}\n};\nconst CHANGELOG = [];`;
const work = () => ({ qid: 'Q1', title: 'Red Planet', form: 'novel', latest: 1950, titles: { en: 'Red Planet', pl: '', ru: '', es: '' }, authors: ['Robert A. Heinlein'], urls: [],
  availability: { en: { full: false, audio: false, fragment: false } } });
const catalog = () => ({ works: [work()], history: [], fingerprint: 'test' });
const temp = t => { const dir = mkdtempSync(join(tmpdir(), 'unoebasta-')); t.after(() => rmSync(dir, { recursive: true, force: true })); return dir; };
const metadata = body => ({ url: 'https://example.org/api', final_url: 'https://example.org/api', body: typeof body === 'string' ? body : JSON.stringify(body), checked_at: instant });

test('CSV round trip supports BOM, quoted newlines, commas, CRLF; malformed rows fail', () => {
  const rows = [row({ evidence: 'Line one, "checked"\nLine two' })];
  assert.deepEqual(parseCsv('\uFEFF' + toCsv(rows).replaceAll('\n', '\r\n'))[0].evidence, rows[0].evidence.replaceAll('\n', '\r\n'));
  assert.throws(() => parseCsv('a,b\n1\n'), /columns/);
  assert.throws(() => parseCsv('a,a\n1,2'), /Duplicate/);
  assert.throws(() => parseCsv('a\n"unfinished'), /Unclosed/);
  assert.throws(() => validateFound(row({ url: 'javascript:alert(1)' })), /HTTP/);
  assert.throws(() => validateFound(row({ evidence: 'CANDIDATE match only' })), /review/);
});

test('import adds links to existing works, keeps metadata and is idempotent', () => {
  const entry = { w: 5000, tier: 't2', pub: 'Original', note: 'keep', added: '2020-01-01T00:00:00Z', links: [{ kind: 'full', url: 'https://example.org/old', site: 'Original' }] };
  const r = row({ kind: 'audio', words: '', url: 'https://example.org/audio?utm_source=test' });
  const first = mergeFound(source({ Q1: entry }), data(), [r], { now: instant });
  const result = readTable(first.source).Q1;
  assert.equal(result.links.length, 2); assert.equal(result.note, 'keep'); assert.equal(result.w, 5000); assert.equal(result.pub, 'Original');
  assert.equal(result.added, entry.added); assert.equal(result.links[1].added, instant);
  assert.equal(result.links[1].url, 'https://example.org/audio'); assert.equal(first.stats.updated, 1);
  const again = mergeFound(first.source, first.data, [r], { now: '2027-01-01T00:00:00Z' });
  assert.equal(again.source, first.source); assert.deepEqual(again.data, first.data); assert.equal(again.stats.links, 0);
});

test('import handles languages independently and upgrades audio-only metadata', () => {
  const old = { tier: 't2us', pub: 'Audio', links: [{ kind: 'audio', site: 'LibriVox', url: 'https://example.org/audio' }] };
  const rs = [row(), row({ lang: 'es', title: 'Planeta rojo', url: 'https://example.org/es', words: '1200' })];
  const result = mergeFound(source({ Q1: old }), data(), rs, { now: instant });
  const entry = readTable(result.source).Q1;
  assert.equal(entry.links.length, 3); assert.equal(entry.w, 1000); assert.equal(entry.tier, 't2');
  assert.equal(entry.links[2].lang, 'es'); assert.equal(result.data.t_es.Q1, 'Planeta rojo');
});

test('external recordings preserve unknown permission and do not relabel existing publisher text', () => {
  const old = { tier: 't2', pub: 'Publisher', links: [{ kind: 'full', site: 'Publisher', url: 'https://example.org/en' }] };
  const audio = row({ kind: 'audio', tier: 'external', words: '', lang: 'ru', title: 'Планета', url: 'https://www.youtube.com/watch?v=recording' });
  const result = mergeFound(source({ Q1: old }), data(), [audio], { now: instant });
  const entry = readTable(result.source).Q1;
  assert.equal(entry.tier, 't2'); assert.equal(entry.pub, old.pub);
  assert.equal(entry.links[1].rights, 'unknown'); assert.equal(entry.links[1].verification, 'metadata');
  assert.equal(entry.links[1].checked_at, instant); assert.equal(entry.links[1].evidence, audio.evidence);
  assert.equal(mergeFound(result.source, result.data, [audio]).source, result.source);
  assert.throws(() => validateFound({ ...audio, license: 'CC BY 4.0' }), /unverified/);
  const onlyAudio = readTable(mergeFound(source({}), data(), [audio]).source).Q1;
  assert.equal(onlyAudio.tier, 'external'); assert.equal(onlyAudio.links[0].rights, 'unknown');
});

test('universal import keeps publisher and multiple external sites without adding alternative word counts', () => {
  const rows = [
    row({site:'Community',tier:'external',url:'https://community.example/story',words:'1600',evidence:'Opened matching story; permission unknown'}),
    row({site:'Clarkesworld',url:'https://clarkesworldmagazine.com/story',words:'1000'}),
    row({site:'Narrator One',kind:'audio',tier:'external',words:'',url:'https://www.youtube.com/watch?v=one',evidence:'Matching metadata only; permission unknown'}),
    row({site:'Narrator Two',kind:'audio',tier:'external',words:'',url:'https://audio.example/story',evidence:'Matching player sampled; permission unknown'})
  ];
  const first=mergeFound(source({}),data(),parseCsv(toCsv(rows))), entry=readTable(first.source).Q1;
  assert.equal(entry.links.length,4);assert.equal(entry.w,1000);assert.equal(entry.tier,'t2');
  assert.equal(entry.links[0].site,'Clarkesworld');
  for(const link of entry.links.slice(1)){assert.equal(link.rights,'unknown');assert.equal(link.checked_at,instant);assert.ok(link.evidence);assert.equal(link.verification,link.kind==='audio'?'metadata':'page');}
  assert.equal(mergeFound(first.source,first.data,rows).source,first.source);
  const parts=[row({site:'One',part:'1',url:'https://one.example/1',words:'400'}),row({site:'One',part:'2',url:'https://one.example/2',words:'600'}),row({site:'Other',url:'https://other.example/story',words:'1800'})];
  assert.equal(readTable(mergeFound(source({}),data(),parts).source).Q1.w,1000);
  assert.throws(()=>mergeFound(source({}),data(),[...parts,row({site:'Broken',part:'2',url:'https://broken.example/2'})]),/incomplete/);
});

test('universal CSV intake imports external full texts and audio in all four languages', () => {
  const rows=['en','pl','ru','es'].flatMap(lang=>['full','audio'].map(kind=>row({lang,kind,tier:'external',site:'Unlisted public portal',url:`https://public.example/${lang}/${kind}`,words:kind==='full'?'1200':'',evidence:'Opened author/title/language; accessible page; permission unknown; audio metadata only'})));
  const first=mergeFound(source({}),data(),parseCsv(toCsv(rows))),entry=readTable(first.source).Q1;
  assert.equal(entry.links.length,8);assert.equal(entry.tier,'external');assert.equal(entry.w,1200);
  for(const lang of ['en','pl','ru','es'])for(const kind of ['full','audio']){
    const link=entry.links.find(l=>(l.lang||'en')===lang&&l.kind===kind);
    assert.equal(link.rights,'unknown');assert.equal(link.verification,kind==='audio'?'metadata':'page');assert.equal(link.checked_at,instant);
  }
  assert.equal(mergeFound(first.source,first.data,rows).source,first.source);
});

test('multipart sets must be complete, unique and remain idempotent', () => {
  const rs = [row({ part: '1', url: 'https://example.org/1' }), row({ part: '2', url: 'https://example.org/2' })];
  assert.throws(() => mergeFound(source({}), data(), rs.slice(1)), /incomplete/);
  assert.throws(() => mergeFound(source({}), data(), [...rs, row({ part: '1', url: 'https://example.org/other' })]), /conflicting/);
  const first = mergeFound(source({}), data(), rs);
  assert.equal(readTable(first.source).Q1.w, 2000);
  assert.equal(mergeFound(first.source, first.data, rs).source, first.source);
});

test('fragment and archive handling does not mutate data on a no-op', () => {
  const r = row({ kind: 'fragment', tier: 'frag', words: '', lang: 'ru', title: 'Красная планета', url: 'https://www.litres.ru/book/one/chitat-onlayn/' });
  const first = mergeFound(source({}), data(), [r], { now: instant });
  assert.equal(first.data.ex.Q1.lr, '/book/one/chitat-onlayn/');
  assert.deepEqual(mergeFound(first.source, first.data, [r], { now: '2027-01-01T00:00:00Z' }).data, first.data);
  const snapshot = row({ url: 'https://web.archive.org/web/20010101/https://example.org/story', archive: 'yes' });
  assert.equal(mergeFound(source({}), data(), [snapshot]).stats.links, 0);
  assert.equal(mergeFound(source({}), data(), [snapshot], { archive: true }).stats.links, 1);
  assert.throws(() => mergeFound(source({}), data(), [row({ lang: 'xx' })]), /language/);
});

test('merged findings from PRs 20 and 22 are all published and repeat imports change nothing', () => {
  const root = new URL('..', import.meta.url), actualSource = readFileSync(new URL('src/index.html', root), 'utf8');
  const actualData = JSON.parse(readFileSync(new URL('data/awards.json', root), 'utf8')), read = readTable(actualSource);
  const rows = ['2026-11-04-pr-flow-five-works.csv', '2026-11-04-thirty-work-search.csv']
    .flatMap(file => parseCsv(readFileSync(new URL('data/found/' + file, root), 'utf8')));
  for (const r of rows) {
    if (r.kind === 'fragment') {
      const x = actualData.ex[r.qid] || {};
      const urls = [...(x.o || []).filter(o => (o.l || 'en') === r.lang).map(o => o.u)];
      for (const [field, lang, host] of [['r', 'en', 'reactormag.com'], ['lr', 'ru', 'www.litres.ru'], ['lg', 'pl', 'www.legimi.pl']]) {
        if (x[field] && lang === r.lang) urls.push(new URL(x[field], 'https://' + host).href);
      }
      assert.ok(urls.some(u => sourceUrlKey(u) === sourceUrlKey(r.url)), `${r.qid}: missing ${r.lang} fragment`);
    } else {
      const link = read[r.qid]?.links.find(l => sourceUrlKey(l.url) === sourceUrlKey(r.url) && l.kind === r.kind && (l.lang || 'en') === r.lang);
      assert.ok(link, `${r.qid}: missing ${r.lang} ${r.kind}`);
      if (r.tier === 'external') {
        assert.equal(link.rights, 'unknown'); assert.equal(link.evidence, r.evidence); assert.equal(link.checked_at, r.checked_at);
        assert.equal(link.verification, r.kind === 'audio' ? 'metadata' : 'page');
      }
    }
  }
  const again = mergeFound(actualSource, actualData, rows, { now: '2027-01-01T00:00:00Z' });
  assert.equal(again.source, actualSource); assert.deepEqual(again.data, actualData);
  assert.equal(again.stats.links, 0); assert.equal(again.stats.fragments, 0); assert.equal(again.stats.titles, 0);
});

test('HTTP success cache works offline, errors are not cached, corrupted cache is recoverable', async t => {
  const dir = temp(t); let calls = 0;
  const http = new CachedHttp({ dir, pause: async () => {}, fetchImpl: async () => { calls++; return new Response('metadata'); } });
  await http.get('https://example.org/a'); await http.get('https://example.org/a'); assert.equal(calls, 1);
  const offline = new CachedHttp({ dir, pause: async () => {}, fetchImpl: async () => { throw new Error('DNS failed'); } });
  assert.equal((await offline.get('https://example.org/a')).body, 'metadata');
  await assert.rejects(offline.get('https://example.org/b'), /DNS/);
  writeFileSync(join(dir, hash('https://example.org/a') + '.json'), 'broken JSON');
  const recovery = new CachedHttp({ dir, pause: async () => {}, fetchImpl: async () => new Response('recovered') });
  assert.equal((await recovery.get('https://example.org/a')).body, 'recovered');
});

test('HTTP 429 honors Retry-After; 404 is not retried; same URL requests coalesce', async t => {
  const pauses = []; let calls = 0;
  const http = new CachedHttp({ dir: temp(t), pause: async ms => pauses.push(ms), fetchImpl: async () => ++calls === 1 ? new Response('', { status: 429, headers: { 'Retry-After': '2' } }) : new Response('ok') });
  await Promise.all([http.get('https://example.org/a'), http.get('https://example.org/a')]);
  assert.equal(calls, 2); assert.ok(pauses.includes(2000));
  let misses = 0;
  const other = new CachedHttp({ dir: temp(t), pause: async () => {}, fetchImpl: async () => { misses++; return new Response('', { status: 404 }); } });
  await assert.rejects(other.get('https://example.org/missing'), e => e.status === 404); assert.equal(misses, 1);
});

test('Google key goes only to the Books API header and stays out of cache and errors', async t => {
  const dir = temp(t), secret = 'mock-google-credential', requests = [];
  const http = new CachedHttp({ dir, googleBooksApiKey: secret, pause: async () => {}, retries: 0,
    fetchImpl: async (url, options) => { requests.push({ url, options }); return new Response('reflected ' + secret); } });
  const result = await http.get('https://www.googleapis.com/books/v1/volumes?q=example');
  assert.equal(requests[0].options.headers['x-goog-api-key'], secret); assert.equal(requests[0].options.redirect, 'error');
  assert.equal(requests[0].url.includes(secret), false); assert.equal(JSON.stringify(result).includes(secret), false);
  for (const f of readdirSync(dir)) assert.equal(readFileSync(join(dir, f), 'utf8').includes(secret), false);
  await http.get('https://example.org/story'); await http.get('https://www.googleapis.com/other/v1/items');
  assert.equal(requests[1].options.headers['x-goog-api-key'], undefined); assert.equal(requests[2].options.headers['x-goog-api-key'], undefined);
  const broken = new CachedHttp({ dir, googleBooksApiKey: secret, retries: 0, pause: async () => {}, fetchImpl: async () => { throw new DOMException('failure ' + secret, 'AbortError'); } });
  await assert.rejects(broken.get('https://www.googleapis.com/books/v1/volumes?q=error'), e => !e.message.includes(secret));
});

test('HTTP timeout preserves AbortError without mutating its read-only message', async t => {
  const http = new CachedHttp({ dir: temp(t), timeout: 5, retries: 0, pause: async () => {},
    fetchImpl: (_url, { signal }) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new DOMException('Aborted request', 'AbortError')))) });
  await assert.rejects(http.get('https://example.org/slow'), e => e.name === 'AbortError' && e.message === 'Aborted request');
});

test('exact titles and authors reject homonyms and misleading fuzzy matches', () => {
  assert.equal(titleMatch('Gold', 'Golden'), false); assert.equal(titleMatch('Angel', 'The Angel Pattern'), false);
  assert.equal(titleMatch('L’Été', "L'ete"), true);
  assert.equal(authorMatch('Robert A. Heinlein', 'William John Locke'), false);
  assert.equal(authorMatch('Arthur C. Clarke', 'Clarke, Arthur C.'), true);
});

test('LibriVox parses dictionary results and rejects same-title wrong-author records', async () => {
  const wrong = { title: 'Red Planet', language: 'English', url_librivox: 'https://librivox.org/wrong/', authors: [{ first_name: 'William John', last_name: 'Locke' }] };
  const right = { ...wrong, url_librivox: 'https://librivox.org/right/', authors: [{ first_name: 'Robert A.', last_name: 'Heinlein' }] };
  const http = { get: async () => metadata({ books: { 19: wrong, 20: right } }) };
  const result = await PROVIDERS.librivox.search(work(), 'en', http);
  assert.equal(result.candidates.length, 1); assert.equal(result.candidates[0].url, right.url_librivox);
  assert.equal(result.candidates[0].review.status, 'pending');
});

test('only the specific LibriVox empty-result 404 counts as no matches', async () => {
  const failure = body => ({ get: async () => { const e = new HttpError('HTTP 404', 404); e.body = body; throw e; } });
  const result = await PROVIDERS.librivox.search(work(), 'en', failure('{"error":"Audiobooks could not be found"}'));
  assert.deepEqual(result.candidates, []);
  await assert.rejects(PROVIDERS.librivox.search(work(), 'en', failure('<h1>Not Found</h1>')), /404/);
});

test('Google Books uses ALL_PAGES and PARTIAL with country, never auto-approves', async () => {
  const item = { id: 'abc-1', volumeInfo: { title: 'Red Planet', authors: ['Robert A. Heinlein'], language: 'en' }, accessInfo: { viewability: 'ALL_PAGES', country: 'US' } };
  const http = { googleBooksConfigured: true, get: async () => metadata({ totalItems: 2, items: [item, { ...item, id: 'abc-2', accessInfo: { viewability: 'NO_PAGES' } }] }) };
  const { candidates } = await PROVIDERS.google.search(work(), 'en', http);
  assert.equal(candidates.length, 1); assert.equal(candidates[0].country, 'US'); assert.equal(candidates[0].proposed_kind, 'fragment');
});

test('missing Google key is explicit, makes no request, and retries after configuration', async t => {
  const statePath = join(temp(t), 'state.json'), state = loadState(statePath); let requests = 0;
  const http = { googleBooksConfigured: false, get: async () => { requests++; return metadata({ totalItems: 0 }); } };
  const options = { catalog: catalog(), state, statePath, http, providers: ['google'], lang: 'en', kind: 'fragment', now: () => instant };
  let result = await runSearch(options);
  assert.equal(result.configuration_required, 1); assert.equal(result.errors, 0); assert.equal(requests, 0);
  assert.equal(Object.values(state.checks)[0].status, 'configuration_required');
  assert.deepEqual(approvedRows(state, catalog()), []);
  http.googleBooksConfigured = true; result = await runSearch(options);
  assert.equal(result.checked, 1); assert.equal(result.resumed, 0); assert.equal(requests, 1);
  assert.equal(Object.values(state.checks)[0].status, 'not_found');
});

test('Gutenberg official metadata matches author, title and language', async () => {
  const body = 'Text#,Type,Title,Language,Authors\n1,Text,Red Planet,en,"Locke, William John"\n2,Text,Red Planet,en,"Heinlein, Robert A."\n3,Text,Red Planet,es,"Heinlein, Robert A."\n';
  const result = await PROVIDERS.gutenberg.search(work(), 'en', { get: async () => metadata(body) });
  assert.equal(result.candidates.length, 1); assert.equal(result.candidates[0].url, 'https://www.gutenberg.org/ebooks/2');
});

test('magazine parser checks exact page title, keeps uncertain author for manual review', async () => {
  const pages = ['<article><h2><a href="https://escapepod.org/episode/">Escape Pod 123: Red Planet</a></h2><h2><a href="/other/">Red Planet Returns</a></h2></article>',
    '<h2 class="post_title">Escape Pod 123: Red Planet</h2><div class="podcast_wrapper"></div><h4 class="author_name">William John Locke</h4>'];
  const result = await PROVIDERS.escapepod.search(work(), 'en', { get: async u => ({ ...metadata(pages.shift()), final_url: u }) });
  assert.equal(result.candidates.length, 1); assert.equal(result.candidates[0].match.author, 'unconfirmed');
  assert.equal(result.candidates[0].review.status, 'pending');
});

test('checkpoint resumes completed searches and retries failures; errors never export as none', async t => {
  const statePath = join(temp(t), 'state.json'), state = loadState(statePath); let calls = 0;
  const registry = { fake: { kinds: ['full'], languages: ['en'], search: async () => { calls++; if (calls === 1) throw new HttpError('rate limit', 429); return { candidates: [], scope: 'Test exact query' }; } } };
  const options = { catalog: catalog(), state, statePath, registry, providers: ['fake'], lang: 'en', kind: 'full', now: () => instant };
  assert.equal((await runSearch(options)).errors, 1); assert.equal(Object.values(state.checks)[0].status, 'blocked');
  assert.equal((await runSearch(options)).checked, 1); assert.equal(Object.values(loadState(statePath).checks)[0].status, 'not_found');
  assert.equal((await runSearch(options)).resumed, 1); assert.equal(calls, 2); assert.deepEqual(approvedRows(state, catalog()), []);
});

test('review/export requires explicit evidence, kind, rights tier and word count', () => {
  const c = { id: 'abc', ...row(), proposed_kind: 'full', review: { status: 'pending' } }, state = { candidates: { abc: c } };
  assert.deepEqual(approvedRows(state, catalog()), []);
  assert.throws(() => reviewCandidate(state, 'abc', { evidence: 'Opened' }), /kind/);
  assert.throws(() => reviewCandidate(state, 'abc', { evidence: 'Opened', kind: 'full', tier: 't2' }), /words/);
  reviewCandidate(state, 'abc', { evidence: 'Opened; author and full text verified at publisher', kind: 'full', tier: 't2', words: '1500', checkedAt: instant });
  assert.equal(approvedRows(state, catalog()).length, 1);
  const covered = catalog(); covered.works[0].urls.push(c.url); assert.deepEqual(approvedRows(state, covered), []);
  reviewCandidate(state, 'abc', { reject: true, evidence: 'Actually an excerpt' }); assert.deepEqual(approvedRows(state, catalog()), []);
});

test('legacy negatives do not block new sources; unknown translation titles remain actionable', () => {
  const c = catalog(); c.history.push(row({ kind: 'none', url: '' }));
  assert.equal(selectWorks(c).length, 1); assert.equal(selectWorks(c, { retrySearched: true }).length, 1);
  assert.equal(selectWorks(c, { lang: 'es' }).length, 1);
  c.history = []; c.works[0].availability.en.full = true;
  assert.equal(selectWorks(c, { kind: 'audio' }).length, 1); assert.equal(selectWorks(c, { kind: 'full' }).length, 0);
});

test('current catalog and historical CSVs load without remote coverage.csv', () => {
  const c = loadCatalog(fileURLToPath(new URL('..', import.meta.url)));
  c.history.forEach(validateFound);
  assert.ok(c.works.length >= 656); assert.ok(c.history.length >= 177); assert.ok(c.works.every(w => w.authors.length));
});


test('source review separates a complete story inside a sample from a sample of a paid book', () => {
  const url='https://www.legimi.pl/ebook-wydech-ted-chiang,b610123.html';
  assert.doesNotThrow(()=>assertSourceScope([{qid:'Q467388',lang:'pl',kind:'full',url:url+'#sample_section'}]));
  assert.doesNotThrow(()=>assertSourceScope([{qid:'Q16747517',lang:'pl',kind:'fragment',url}]));
  assert.throws(()=>assertSourceScope([{qid:'Q16747517',lang:'pl',kind:'full',url}]),/source review excludes full/);
  assert.throws(()=>assertSourceScope([{qid:'Q467388',lang:'pl',kind:'audio',url}]),/source review excludes audio/);
});

test('reviewed unavailable sources cannot return through old findings or a different anchor', () => {
  const bad=SOURCE_REVIEWS.find(r=>r.status==='unavailable_reader');
  assert.throws(()=>assertSourceScope([{...bad,kind:'fragment',url:bad.url+'#read'}]),/source review excludes fragment/);
  const deadAudio=SOURCE_REVIEWS.find(r=>r.status==='broken_player');
  assert.throws(()=>assertSourceScope([{...deadAudio,kind:'audio'}]),/player resource returns HTTP 404/);
  assert.doesNotThrow(()=>assertSourceScope([{...bad,kind:'none',url:''}]));
  const source=readFileSync(new URL('../src/index.html',import.meta.url),'utf8'),data=JSON.parse(readFileSync(new URL('../data/awards.json',import.meta.url),'utf8'));
  const catalog=loadCatalog(fileURLToPath(new URL('..',import.meta.url)));
  for(const w of catalog.works)assert.doesNotThrow(()=>assertSourceScope(w.knownLinks.filter(l=>!catalog.history.some(h=>h.qid===w.qid&&h.url===l.url)).map(l=>({...l,qid:w.qid}))));
  for(const r of SOURCE_REVIEWS.filter(r=>r.status==='unavailable_reader'))assert.notEqual(data.ex?.[r.qid]?.lr,new URL(r.url).pathname);
  assert.ok(!readTable(source)[deadAudio.qid].links.some(l=>l.kind==='audio'&&sourceUrlKey(l.url)===sourceUrlKey(deadAudio.url)));
});

test('source anchors are retained for reading but do not create duplicate findings on repeat import', () => {
  const first=mergeFound(source({}),data(),[row({kind:'fragment',tier:'frag',words:'',lang:'pl',url:'https://www.legimi.pl/ebook-example,b123.html#sample_section'})]);
  assert.equal(first.data.ex.Q1.lg,'/ebook-example,b123.html#sample_section');
  const again=mergeFound(first.source,first.data,[row({kind:'fragment',tier:'frag',words:'',lang:'pl',url:'https://www.legimi.pl/ebook-example,b123.html'})]);
  assert.deepEqual(again.data,first.data);assert.equal(again.stats.fragments,0);
});


test('content diagnostics catch successful missing-reader pages without mistaking upsells for paywalls', () => {
  assert.equal(pageAccessIssue('https://www.litres.ru/book/a/chitat-onlayn/','<h1>Read online</h1><div>Что-то пошло не так</div><span>Нет в продаже</span>'),'unavailable_reader');
  assert.equal(pageAccessIssue('https://publisher.example/fiction/story','<article>Story prose</article><h2>Buy the book</h2>'),'');
  assert.equal(pageAccessIssue('https://www.legimi.pl/ebook.html','<h1>Buy ebook and audiobook</h1><div id="sample_section">Story sample</div>'),'');
  assert.equal(pageAccessIssue('https://www.legimi.pl/ebook.html','<h1>Buy ebook and audiobook</h1>'),'missing_sample');
  assert.equal(pageAccessIssue('https://example.com/story','<title>Site Unavailable</title><p>Unable to access this site.</p>'),'placeholder_page');
  assert.equal(pageAccessIssue('https://www.litres.ru/book/a/chitat-onlayn/','<script>"Что-то пошло не так Нет в продаже"</script><p>Available narrative</p>'),'');
});

test('import-pending imports each new file once, isolates a failing file and the totals match the page counters', () => {
  const a = row({ url: 'https://example.org/a' }), b = row({ url: 'https://example.org/b', lang: 'ru', kind: 'audio', tier: 'external', words: '' , evidence: 'Opened the player page and checked the recording title' });
  const files = [{ name: 'a.csv', text: toCsv([a]) }, { name: 'bad.csv', text: toCsv([{ ...a, url: 'javascript:alert(1)' }]) }, { name: 'b.csv', text: toCsv([b]) }];
  const first = importPending(source({}), data(), files);
  assert.equal(first.report.find(r => r.name === 'a.csv').stats.links, 1);
  assert.match(first.report.find(r => r.name === 'bad.csv').error, /HTTP/);
  assert.equal(first.report.find(r => r.name === 'b.csv').stats.links, 1, 'a failing file does not stop the next one');
  assert.deepEqual(Object.keys(readTable(first.source).Q1.links.reduce((m, l) => ({ ...m, [l.kind + (l.lang || 'en')]: 1 }), {})).sort(), ['audioru', 'fullen']);
  const again = importPending(first.source, first.data, [files[0], files[2]]);
  assert.deepEqual(again.report, [], 'a second run reports nothing new');
  const cov = [{ en: 'full', pl: 'none', ru: 'none', es: 'none', audio: '' }, { en: 'part', pl: 'none', ru: 'none', es: 'none', audio: '' },
    { en: 'none', pl: 'none', ru: 'none', es: 'none', audio: '', audio_ru: 'yes' }, { en: 'none', pl: 'none', ru: 'none', es: 'none', audio: '' }];
  assert.deepEqual(coverageTotals(cov), { works: 4, withLink: 3, withoutLink: 1, full: 1, audio: 1 });
});

test('Mobile shelf workflow triggers on every runtime source', () => {
  const wf = readFileSync(new URL('../.github/workflows/mobile-shelf.yml', import.meta.url), 'utf8');
  for (const p of ['src/index.html', 'src/components/**', 'src/styles/**', 'scripts/build-web.mjs']) {
    assert.equal(wf.split(p).length - 1, 2, p + ' must be in both pull_request and push paths');
  }
});

test('src/index.html keeps the layout merge-found and build-web rely on', () => {
  const s = readFileSync(new URL('../src/index.html', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  assert.match(s, /\n\};\nconst CHANGELOG/);                // merge-found: READ end
  assert.match(s, /^  Q\d+: \{.*\},$/m);                    // merge-found: one-line entries
  assert.match(s, /<script>\n'use strict';/);              // build-web: runtime extraction
  assert.ok(s.includes('<style>\n__SITE_CSS__</style>'));  // build-web: public shell stylesheet
});

test('access probes classify archive.org, YouTube and knigavuhe answers conservatively', () => {
  assert.equal(archiveAccess({}).access, 'gone');
  assert.equal(archiveAccess({ metadata: { 'access-restricted-item': 'true', collection: ['inlibrary', 'printdisabled'] } }).access, 'borrow');
  assert.equal(archiveAccess({ metadata: { 'access-restricted-item': true, collection: 'printdisabled' } }).access, 'print_disabled');
  assert.equal(archiveAccess({ metadata: { 'access-restricted-item': 'true', collection: ['other'] } }), null);
  assert.equal(archiveAccess({ metadata: {} }).access, 'open');
  assert.equal(archiveId('https://web.archive.org/web/2020/https://archive.org/details/x'), null);
  assert.equal(archiveId('https://archive.org/download/short_story_roulette/a.pdf'), 'short_story_roulette');
  assert.equal(youtubeAccess('"playabilityStatus":{"status":"ERROR","reason":"Video unavailable"}').access, 'gone');
  assert.equal(youtubeAccess('"playabilityStatus":{"status":"LOGIN_REQUIRED","reason":"Sign in"}'), null);
  assert.equal(youtubeAccess('<html>consent</html>'), null);
  assert.equal(knigavuheAccess('<div class="book_blocked">').access, 'gone');
  assert.equal(knigavuheAccess('<div class="book_player">').access, 'open');
  assert.equal(knigavuheAccess('<title>Just a moment</title>'), null);
  assert.equal(accessProbe('https://www.scribd.com/document/1/x'), null);
  assert.equal(accessProbe('https://www.scribd.com/book/1/x').result.access, 'subscription');
  assert.equal(accessProbe('https://youtu.be/abcdefghijk').fetch, 'https://www.youtube.com/watch?v=abcdefghijk');
});

test('checkAccess marks 404 gone and leaves 403 and unreadable pages for a person', async () => {
  const read = { Q1: { links: [{ kind: 'full', url: 'https://archive.org/details/a' }, { kind: 'full', url: 'https://archive.org/details/b' },
    { kind: 'audio', url: 'https://knigavuhe.org/book/c/' }, { kind: 'full', url: 'https://example.org/d' }] } };
  const http = { get: async url => { if (url.endsWith('/a')) throw new HttpError('HTTP 404', 404); if (url.endsWith('/b')) throw new HttpError('HTTP 403', 403); return { body: '<title>Just a moment</title>' }; } };
  const rows = await checkAccess(read, http);
  assert.deepEqual(rows.map(r => r.observed?.access ?? null), ['gone', null, null, null]);
  assert.ok(rows[1].error && rows[2].error);
  assert.equal(rows[3].source, '');
});

test('applyAccess saves levels, orders best first, keeps CRLF, rewrites only changed works and is idempotent', () => {
  const src = source({ Q1: { links: [{ kind: 'full', url: 'https://archive.org/details/a' }, { kind: 'full', url: 'https://x.org/b', grade: 2 }] },
    Q2: { links: [{ kind: 'full', url: 'https://y.org/c' }] } }).replaceAll('\n', '\r\n');
  const rows = [{ q: 'Q1', kind: 'full', lang: 'en', part: '', url: 'https://archive.org/details/a', stored: 'open', observed: { access: 'print_disabled' } }];
  const first = applyAccess(src, rows);
  assert.deepEqual(first.changed, ['Q1']);
  assert.deepEqual(readTable(first.source).Q1.links.map(l => l.access || 'open'), ['open', 'print_disabled']);
  assert.ok(first.source.includes('\r\n  Q2: '));
  const again = applyAccess(first.source, rows.map(r => ({ ...r, stored: 'print_disabled' })));
  assert.deepEqual(again.changed, []);
  assert.equal(again.source, first.source);
  const unordered = source({ Q1: { links: [{ kind: 'full', url: 'https://archive.org/details/a' }] },
    Q2: { links: [{ kind: 'full', url: 'https://x.org/b', grade: 2 }, { kind: 'full', url: 'https://y.org/c' }] } });
  const scoped = applyAccess(unordered, rows, { qids: ['Q1'] });
  assert.deepEqual(scoped.changed, ['Q1']);
  assert.ok(scoped.source.includes(unordered.split('\n').find(line => line.startsWith('  Q2: '))));
});

test('an open text imported onto a work with only a closed copy updates the work tier and licence', () => {
  const entry = { w: 3000, tier: 'external', pub: 'Old', links: [{ kind: 'full', url: 'https://archive.org/details/a', site: 'Internet Archive', tier: 'external', access: 'print_disabled' }] };
  const r = row({ url: 'https://example.org/cc', tier: 't1', license: 'CC BY 4.0', words: '2900' });
  const out = readTable(mergeFound(source({ Q1: entry }), data(), [r], { now: instant }).source).Q1;
  assert.equal(out.tier, 't1');
  assert.equal(out.license, 'CC BY 4.0');
  assert.equal(out.links[0].url, 'https://example.org/cc');
});

test('closed copies keep the language on the search list but stay known', () => {
  const w = loadCatalog(fileURLToPath(new URL('..', import.meta.url))).works.find(w => w.qid === 'Q60788562');
  assert.equal(w.availability.en.full, false);
  assert.ok(w.urls.some(u => u.includes('archive.org/details/1989annualworlds0000unse')));
});
