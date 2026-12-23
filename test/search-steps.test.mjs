import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SEARCH_STEPS, addStep, loadSteps, saveSteps, searchProgress, workProgress } from '../scripts/lib/search-steps.mjs';
import { emptyResearch, checkKey, searchQuery, freshCheck, recordCheck, addLead, withoutLink } from '../scripts/lib/research.mjs';
import { runSearch, selectWorks } from '../scripts/lib/search.mjs';
import { PROVIDERS } from '../scripts/lib/providers.mjs';
import { issueOf, matchesBook, matchesIssue } from '../scripts/lib/archive-search.mjs';
import { checkAccess } from '../scripts/lib/source-access.mjs';
import { catalogLinkOrder } from '../src/components/catalog.mjs';

const NOW = '2026-12-22T10:00:00Z', DAY = 86400000;
const later = days => new Date(Date.parse(NOW) + days * DAY).toISOString();
const temp = t => { const p = mkdtempSync(join(tmpdir(), 'unoebasta-steps-')); t.after(() => rmSync(p, { recursive: true, force: true })); return p; };
const none = () => Object.fromEntries(['en', 'pl', 'ru', 'es'].map(l => [l, { full: false, audio: false, fragment: false }]));
const work = (qid, changes = {}) => ({ qid, title: 'The Bird Catcher', form: 'novella', latest: 2002, authors: ['S. P. Somtow'], authorQids: ['Q9'],
  titles: { en: 'The Bird Catcher', pl: '', ru: '', es: '' }, urls: [], knownLinks: [], availability: none(), ...changes });
const catalog = works => ({ works, history: [], fingerprint: 'fixture', data: { authors: {} } });
const step = (changes = {}) => ({ qid: 'Q1', step: 'author', result: 'nothing', tried: ['https://example.org/stories'], evidence: 'Opened the list of free stories; the work is not on it', checked_at: NOW, ...changes });

test('a step needs the exact searches and what was seen', () => {
  for (const bad of [{ tried: [] }, { tried: [' '] }, { evidence: 'nothing found' }, { step: 'internet' }, { result: 'not_found' }, { qid: 'x' }, { tried: ['https://example.org/?api_key=x'] }]) assert.throws(() => addStep([], step(bad)));
  assert.equal(addStep([], step()).step, 'author');
});

test('a work is fully searched only after every step; blocked, too few or old searches do not count', t => {
  const steps = [], at = () => workProgress('Q1', steps, NOW);
  addStep(steps, step({ step: 'web', tried: ['bird catcher excerpt'] })); assert.ok(at().next.includes('web'));
  addStep(steps, step({ step: 'web', tried: ['bird catcher read online'] })); assert.ok(at().done.includes('web'));
  for (const s of SEARCH_STEPS.slice(1)) addStep(steps, step({ step: s.id }));
  assert.equal(at().complete, true);
  addStep(steps, step({ step: 'audio', result: 'blocked', checked_at: later(0.1) })); assert.deepEqual(workProgress('Q1', steps, later(1)).next, ['audio']);
  assert.equal(workProgress('Q1', steps, later(200)).complete, false);
  const path = join(temp(t), 'steps.jsonl'); assert.deepEqual(loadSteps(path), []); saveSteps(path, steps); assert.deepEqual(loadSteps(path), steps);
});

test('progress lists works without a link, least searched first', () => {
  const linked = work('Q3'); linked.availability.ru.audio = true;
  const p = searchProgress([work('Q1'), work('Q2'), linked], [step()], { now: NOW });
  assert.deepEqual(p.works.map(w => w.qid), ['Q2', 'Q1']); assert.equal(p.untouched, 1); assert.equal(p.partly, 1); assert.equal(p.complete, 0);
  assert.equal(withoutLink(linked), false);
});

test('works without any link are searched first, and missing titles do not use the batch limit', async t => {
  const linked = work('Q1', { titles: { en: 'A', ru: 'А' } }), bare = work('Q2', { titles: { en: 'B', ru: 'Б' } }), untitled = work('Q3');
  linked.availability.en.full = true;
  assert.deepEqual(selectWorks(catalog([linked, untitled, bare]), { lang: 'ru' }).map(w => w.qid), ['Q2', 'Q1', 'Q3']);
  const calls = [], summary = await runSearch({ catalog: catalog([untitled, linked, bare]), state: { version: 1, checks: {}, candidates: {} }, statePath: join(temp(t), 'state.json'),
    research: emptyResearch(), providers: ['google'], kind: 'fragment', lang: 'ru', limit: 1, now: () => NOW,
    registry: { google: { kinds: ['fragment'], languages: ['ru'], search: async w => { calls.push(w.qid); return { candidates: [], scope: 'Exact query' }; } } } });
  assert.deepEqual(calls, ['Q2']); assert.equal(summary.works, 1); assert.equal(summary.needs_title, 1);
});

test('a closed magazine archive is not searched again after a week, an inconclusive answer is', () => {
  const r = emptyResearch(), w = work('Q1');
  const check = (provider, status) => ({ qid: 'Q1', lang: 'en', kind: provider === 'google' ? 'fragment' : 'full', provider, check_key: checkKey(w, 'en', provider, 'full'), query: searchQuery(w, 'en', provider, 'full'), status, scope: 'Exact title', checked_at: NOW });
  recordCheck(r, check('escapepod', 'not_found')); recordCheck(r, check('podcastle', 'inconclusive'));
  assert.ok(freshCheck(r, checkKey(w, 'en', 'escapepod', 'full'), later(100))); assert.equal(freshCheck(r, checkKey(w, 'en', 'escapepod', 'full'), later(200)), undefined);
  assert.equal(freshCheck(r, checkKey(w, 'en', 'podcastle', 'full'), later(8)), undefined);
});

test('an address a reviewer rejected on any lead is not offered again', async t => {
  const r = emptyResearch(), url = 'https://example.org/homonym';
  const lead = addLead(r, { qid: 'Q1', lang: 'en', kind: 'full', source: 'publisher', hint: 'Same title', origin: 'test', target: { url } }, NOW);
  lead.decisions = [{ candidate_id: 'x', url, status: 'rejected', checked_at: NOW, evidence: 'Another author' }]; lead.status = 'rejected';
  const state = { version: 1, checks: {}, candidates: {} };
  const summary = await runSearch({ catalog: catalog([work('Q1')]), state, statePath: join(temp(t), 'state.json'), research: r, providers: ['escapepod'], kind: 'full', now: () => NOW,
    registry: { escapepod: { kinds: ['full'], languages: ['en'], search: async w => ({ scope: 'Exact title', candidates: [{ qid: w.qid, lang: 'en', title: w.title, form: w.form, authors: w.authors, site: 'S', url, proposed_kind: 'full', notes: 'n', match: {} }] }) } } });
  assert.equal(summary.candidates, 0); const check = Object.values(state.checks)[0];
  assert.equal(check.status, 'not_found'); assert.match(check.scope, /1 result\(s\) already rejected/);
});

const wweSearch = (title, author) => `<h2>Search Results Returned: 2</h2>
  <div><p class="searchtitle"><a href="novel.asp?id=1">${title}</a></p><p class="searchauthor"><a href="author.asp?ID=2">Someone Else</a></p></div>
  <div><p class="searchtitle"><a href="novel.asp?id=23624">${title}</a></p><p class="searchauthor"><a href="author.asp?ID=3">${author}</a></p></div>`;
test('Worlds Without End: right author only; excerpt and free-copy link become separate candidates', async () => {
  const asked = [], http = { get: async url => {
    asked.push(url);
    return { url, checked_at: NOW, body: url.includes('searchwwe') ? wweSearch('The Bird Catcher', 'S. P. Somtow')
      : `<p>Read free samples at <a href="https://ads.test/">Ads</a></p><!-- SYNOPSIS --><p>Also in <a href="https://shop.test/">a book</a>.</p><p>Read the full story for free at <a href="http://somtow.net/bird.html">the author's website</a>.</p><!-- EXCERPT --><h3>Excerpt</h3><p>${'word '.repeat(200)}</p><!-- REVIEWS -->` };
  } };
  const { candidates } = await PROVIDERS.worldswithoutend.search(work('Q1'), 'en', http);
  assert.deepEqual(candidates.map(c => [c.only_kind, c.url]), [['fragment', 'https://www.worldswithoutend.com/novel.asp?ID=23624'], ['full', 'http://somtow.net/bird.html']]);
  assert.equal(asked.length, 2); assert.match(candidates[1].notes, /web\.archive\.org\/web\/2012\/http:\/\/somtow\.net/);
  const empty = { get: async url => ({ url, checked_at: NOW, body: url.includes('searchwwe') ? wweSearch('The Bird Catcher', 'S. P. Somtow') : '<!-- SYNOPSIS --><!-- EXCERPT --><p>No excerpt currently exists for this novel.</p><!-- REVIEWS -->' }) };
  assert.equal((await PROVIDERS.worldswithoutend.search(work('Q1'), 'en', empty)).candidates.length, 0);
  await assert.rejects(PROVIDERS.worldswithoutend.search(work('Q1'), 'en', { get: async url => ({ url, body: '<p>Maintenance</p>' }) }), /Unrecognized/);
});

test('Google Books: short fiction is also looked up inside collections, novels are not', async () => {
  const volume = (id, title, authors, description, viewability = 'PARTIAL') => ({ id, volumeInfo: { title, authors, language: 'en', description }, accessInfo: { viewability, country: 'PL' } });
  const items = [volume('own', "Dragon's Fin Soup", ['S. P. Somtow'], 'Includes "The Bird Catcher".'), volume('silent', 'Other Tales', ['S. P. Somtow'], 'Seven stories.'),
    volume('closed', 'Opus 50', ['S. P. Somtow'], 'The Bird Catcher', 'NO_PAGES'), volume('anthology', 'The Museum of Horrors', ['Dennis Etchison'], 'The Bird Catcher by Somtow and others')];
  const queries = [], http = { googleBooksConfigured: true, get: async url => { const q = new URL(url).searchParams.get('q'); queries.push(q); return { url, checked_at: NOW, body: JSON.stringify(q.startsWith('intitle:') ? { totalItems: 0 } : { totalItems: items.length, items }) }; } };
  const { candidates, scope } = await PROVIDERS.google.search(work('Q1'), 'en', http);
  assert.deepEqual(candidates.map(c => [c.url.split('=')[1], c.match.author]), [['own', 'confirmed'], ['anthology', 'unconfirmed']]);
  assert.match(scope, /collections/); assert.match(candidates[0].notes, /own pages/); assert.equal(queries.length, 3);
  queries.length = 0; await PROVIDERS.google.search(work('Q1', { form: 'novel' }), 'en', http); assert.equal(queries.length, 1);
});

test('archive copies count, but follow every other source of the same level', () => {
  const l = (url, rest = {}) => ({ url, kind: 'full', ...rest }), sorted = [l('https://web.archive.org/web/2012/http://a.test/'), l('https://archive.org/details/x', { access: 'borrow' }), l('https://mirror.test/', { grade: 2 }), l('https://publisher.test/')].sort(catalogLinkOrder);
  assert.deepEqual(sorted.map(x => new URL(x.url).hostname), ['publisher.test', 'web.archive.org', 'mirror.test', 'archive.org']);
  assert.ok(catalogLinkOrder(l('https://notarchive.org/'), l('https://archive.org/details/x')) < 0);
});

test('an address rule does not overrule a reader who opened the copy', async () => {
  const url = 'https://www.everand.com/read/1/x', read = { Q1: { links: [{ kind: 'full', url }] } }, review = { qid: 'Q1', lang: 'en', url, allowed_kinds: ['full'], status: 'scope_confirmed', checked_at: NOW };
  const access = async reviews => (await checkAccess(read, {}, { reviews }))[0];
  assert.equal((await access([])).observed.access, 'subscription');
  const confirmed = await access([review]); assert.equal(confirmed.observed, null); assert.match(confirmed.error, /reader confirmed/);
  assert.equal((await access([{ ...review, access: 'open' }])).observed.access, 'open');
});

const item = (identifier, title, more = {}) => ({ identifier, title, creator: '', date: '', ...more });
const LOAN = { 'access-restricted-item': 'true', collection: ['inlibrary', 'printdisabled'] }, CLOSED = { 'access-restricted-item': 'true', collection: ['printdisabled'] };
test('archive.org: books and magazine issues named by ISFDB, with their access, best first', async () => {
  const row = (title, date, people, format = 'pb') => `<tr><td><a>${title}</a></td><td>${date}</td><td>${people}</td><td>Pub</td><td>1</td><td>$1</td><td>200</td><td><div>${format}<span class="tooltiptext">note</span></div></td></tr>`;
  const isfdb = `<table class="publications"><tr><th>Title</th></tr>${row('The Museum of Horrors', '2001-10-00', 'ed. Dennis Etchison')}${row('Interzone, August 1993', '1993-08-00', '')}${row('The Museum of Horrors', '2003-10-00', 'ed. Dennis Etchison')}${row('Tales on Tape', '2004-01-00', 'S. P. Somtow', 'audio cassette')}</table>`;
  const asked = [], http = { get: async url => {
    if (url.startsWith('https://isfdb')) return { url, checked_at: NOW, body: isfdb };
    const q = new URL(url).searchParams.get('q'); asked.push(q);
    const docs = q.includes('museum') ? [item('museum1', 'The museum of horrors', { creator: 'Etchison, Dennis', ...LOAN }), item('museum2', 'The museum of horrors', { creator: 'Etchison, Dennis', ...CLOSED }), item('wax', 'Museum of horrors in wax', { date: '1950-01-01T00:00:00Z' })]
      : q.includes('interzone') ? [item('iz74', 'Interzone 074 (1993 08)'), item('iz75', 'Interzone 075 (1993 09)')] : [];
    return { url, checked_at: NOW, body: JSON.stringify({ response: { docs } }) };
  } };
  const { candidates, scope } = await PROVIDERS.archive.search({ ...work('Q1', { form: 'novella' }), isfdb: '99' }, 'en', http);
  assert.deepEqual(candidates.map(c => c.url), ['https://archive.org/details/iz74', 'https://archive.org/details/museum1']);
  assert.match(candidates[0].notes, /^Open item.*Interzone, August 1993/); assert.match(candidates[1].notes, /^Free loan/);
  assert.equal(asked.length, 3); assert.match(scope, /1 item\(s\) only for readers with a print disability/);
  assert.equal(candidates[0].match.author, 'unconfirmed'); assert.equal(candidates[0].only_kind, 'full');
  await assert.rejects(PROVIDERS.archive.search(work('Q1'), 'en', { get: async url => ({ url, body: '<h1>Sorry</h1>' }) }), /Unrecognized/);
});
test('archive.org: magazine issues are recognised by name, year and month', () => {
  const fits = (issue, title) => matchesIssue(issueOf(issue), { title });
  assert.ok(fits("Asimov's Science Fiction, December 1994", "Asimov's n18n14 (1994 12)"));
  assert.ok(!fits("Asimov's Science Fiction, December 1994", "Asimov's n18n13 (1994 11)"));
  assert.ok(fits('The Magazine of Fantasy Science Fiction, October-November 2001', 'Fantasy & Science Fiction v101n04&05 (2001 10&11)'));
  assert.ok(fits('Fantasy Tales v4n8, Summer 1981', 'Fantasy Tales #08v04 (1981 Summer)'));
  const book = (title, people, year = 2006) => ({ title, people, year }), dated = (title, creator = '') => ({ title, creator, date: '2007-01-01' });
  assert.ok(!matchesBook(book('Impossible Stories', ['Zoran Zivkovic']), dated('The producers : alchemists of the impossible')));
  assert.ok(matchesBook(book('Impossible Stories', ['Zoran Zivkovic']), dated('Impossible stories / Zivkovic')));
  assert.ok(!matchesBook(book('Hot Blood', ['Jeff Gelb'], 1989), dated('Hot blood : an unrelated novel', 'Smith, A.')));
  assert.equal(issueOf('The Hugo Winners, Volume Two'), null); assert.equal(issueOf('Down and Out in the Year 2000'), null);
});
