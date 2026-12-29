import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import { catalogRoutes, SITE } from '../scripts/lib/public-pages.mjs';
import { scopeByAward, validateAwards } from '../scripts/lib/awards.mjs';
import { publishedRead, readTable } from '../scripts/lib/catalog.mjs';
import { catalogEscape, catalogHasExcerpt, catalogUsable } from '../src/components/catalog.mjs';
import { translate } from '../src/components/i18n.mjs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const publishedTable = () => publishedRead(readTable(read('src/index.html')));
const registry = JSON.parse(read('data/award-registry.json'));
const data = { ...JSON.parse(read('data/awards.json')), registry };
const slugs = JSON.parse(read('data/catalog-slugs.json'));
const routes = catalogRoutes(data, slugs);
const web = new URL('../dist/web/', import.meta.url);
const editions = new Map(readdirSync(web, { recursive: true }).filter(path => /(?:^|[\\/])index\.html$/.test(path)).map(file => {
  const path = file.replaceAll('\\', '/').replace(/index\.html$/, '');
  return [SITE + path, readFileSync(new URL(file.replaceAll('\\', '/'), web), 'utf8')];
}));
const alternates = html => new Map([...html.matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)">/g)]
  .map(([, lang, url]) => [lang, url]));

test('work editions use catalog titles, prefer local sources and fall back to English links', () => {
  const moon = editions.get(SITE + 'pl/' + routes.work.Q1410482);
  assert.match(moon, /<h1>Luna to surowa pani<\/h1>/);
  assert.match(moon, /<title>Luna to surowa pani/);
  assert.match(moon, /CC BY-SA 4\.0/);
  const sources = moon.match(/<ul class="linklist">([\s\S]*?)<\/ul>/)[1];
  assert.match(sources, /^<li>[^<]*<a[^>]*>[^<]+ · polski · /i);
  const emet = routes.work.Q131472627;
  assert.ok(!editions.has(SITE + 'es/' + emet));
  assert.ok(!alternates(editions.get(SITE + emet)).has('es'));
  const award = editions.get(SITE + 'es/' + routes.award.wfa);
  assert.ok(award.includes(`href="../../../${emet}"`));
  assert.match(award, /lang="en">\(emet\)<\/span>/);
});

test('all generated editions have a unique canonical, one sitemap entry and reciprocal language links', () => {
  const sitemap = [...read('dist/web/sitemap.xml').matchAll(/<loc>([^<]+)<\/loc>/g)].map(([, url]) => url);
  assert.deepEqual(sitemap.slice().sort(), [...editions.keys()].sort());
  for (const [url, html] of editions) {
    const lang = html.match(/<html lang="([^"]+)"/)[1];
    assert.deepEqual([...html.matchAll(/<link rel="canonical" href="([^"]+)">/g)].map(([, target]) => target), [url]);
    const targets = alternates(html);
    assert.equal(targets.get(lang), url);
    assert.equal(targets.get('x-default'), targets.get('en'));
    for (const [code, target] of targets) {
      const peer = editions.get(target);
      assert.ok(peer, target);
      assert.deepEqual(alternates(peer), targets, url);
      if (code !== lang && code !== 'x-default') {
        assert.ok(peer.includes(`<html lang="${code}">`), target);
        const links = html.match(/<nav[^>]*id="page-languages">([\s\S]*?)<\/nav>/)?.[1];
        const link = [...(links || '').matchAll(/<a href="([^"]+)" hreflang="([^"]+)"/g)].find(match => match[2] === code);
        assert.ok(link, `${url} → ${code}`);
        assert.equal(new URL(link[1], url).href, target);
      }
    }
  }
});

test('all generated internal links and asset paths resolve', () => {
  const checked = new Set();
  for (const [page, html] of editions) {
    for (const [, value] of html.matchAll(/\b(?:href|src)="([^"]+)"/g)) {
      const target = new URL(value.replaceAll('&amp;', '&'), page);
      if (target.origin !== new URL(SITE).origin || checked.has(target.pathname)) continue;
      checked.add(target.pathname);
      if (target.pathname.endsWith('/')) assert.ok(editions.has(target.origin + target.pathname), `${page} → ${target}`);
      else assert.ok(existsSync(new URL('.' + target.pathname, web)), `${page} → ${target}`);
    }
  }
});

test('each generated edition has one valid JSON-LD graph for its page type', () => {
  for (const [url, html] of editions) {
    const path = url.slice(SITE.length).replace(/^(pl|ru|es)\//, '');
    const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
    assert.equal(blocks.length, 1, url);
    assert.ok(!blocks[0][1].includes('<'), url);
    const { '@context': context, '@graph': [entity, crumb, ...extra] } = JSON.parse(blocks[0][1]);
    assert.equal(context, 'https://schema.org');
    assert.equal(entity.url, url);
    assert.ok(entity.name, url);
    assert.deepEqual(extra, [], url);
    if (!path) {
      assert.equal(entity['@type'], 'WebSite');
      assert.equal(crumb, undefined);
      continue;
    }
    assert.equal(crumb['@type'], 'BreadcrumbList');
    assert.deepEqual(crumb.itemListElement.map(item => item.position), [1, 2]);
    assert.equal(crumb.itemListElement[1].item, url);
    assert.ok(editions.has(crumb.itemListElement[0].item));
    if (path.startsWith('work/')) {
      const id = path.match(/-([QT]\d+)\/$/)[1];
      const long = data.aw.some(([, category, , work]) => work === id && ['novel', 'novella'].includes(registry.categories[category].form));
      assert.equal(entity['@type'], long ? 'Book' : 'ShortStory');
      assert.equal(entity.sameAs, id.startsWith('Q') ? 'https://www.wikidata.org/wiki/' + id : undefined);
      assert.equal(entity.datePublished, data.works[id][6] ? String(data.works[id][6]) : undefined);
      assert.equal(entity.author.length, data.works[id][3].length);
      assert.ok(entity.author.every(author => author.name && editions.has(author.url)), url);
      assert.ok(Array.isArray(entity.alternateName) && entity.award.length, url);
      if (entity.image) assert.ok(existsSync(new URL(entity.image.slice(SITE.length), web)), url);
    } else if (path.startsWith('author/')) {
      assert.equal(entity['@type'], 'ProfilePage');
      assert.equal(entity.mainEntity['@type'], 'Person');
      assert.equal(entity.mainEntity.url, url);
    } else {
      assert.equal(entity['@type'], 'CollectionPage');
      assert.equal(entity.mainEntity['@type'], 'ItemList');
      assert.ok(entity.mainEntity.itemListElement.every(item => editions.has(item.url)), url);
    }
  }
});

test('Polish, Russian and Spanish static pages have localized UI labels', () => {
  for (const [url, html] of editions) {
    const [, lang, path] = url.slice(SITE.length).match(/^(pl|ru|es)\/(.*)$/) || [];
    if (!lang) continue;
    for (const [, key, label] of html.matchAll(/data-i18n="([^"]+)">([^<]+)</g)) {
      const expected = translate(lang, key);
      assert.notEqual(expected, translate('en', key), `${lang} ${key}`);
      assert.equal(label, catalogEscape(expected), url);
    }
    assert.doesNotMatch(html, /aria-label="(?:Language|Theme)"|<h[12]>(?:Read and listen|About this catalog)<\/h[12]>/);
    if (!path) assert.ok(html.includes(`>${catalogEscape(translate(lang, 'public_summary'))}</h2>`), url);
    if (path.startsWith('work/') && html.includes('class="linklist"')) {
      assert.ok(html.includes(`<h2>${catalogEscape(translate(lang, 'public_sources'))}</h2>`), url);
    }
    if (path.startsWith('award/')) assert.ok(html.includes(catalogEscape(registry.categories.N.name[lang])), url);
  }
});

test('a prefixed work uses the address language and preserves the saved preference on load', async () => {
  const path = Object.values(routes.work).find(path => editions.has(SITE + 'pl/' + path) && !editions.has(SITE + 'es/' + path));
  assert.ok(path);
  const url = SITE + 'pl/' + path;
  const dom = new JSDOM(editions.get(url), { url, runScripts: 'outside-only' });
  const { window } = dom;
  const run = script => vm.runInContext(script, dom.getInternalVMContext());
  try {
    window.localStorage.setItem('fantastic-prefs', JSON.stringify({ lang: 'ru' }));
    run(read('dist/web/catalog-app.js'));
    const $ = selector => window.document.querySelector(selector);
    const saved = () => JSON.parse(window.localStorage.getItem('fantastic-prefs')).lang;
    assert.equal(window.document.documentElement.lang, 'pl');
    assert.equal(saved(), 'ru');
    assert.equal(run('transferUrl()'), SITE + 'pl/');
    const fallback = run("catalogRoute('work', 'Q131472627')");
    assert.equal(new URL(fallback, url).href, SITE + routes.work.Q131472627);
    $('#lang-btn').click();
    $('[data-lang="es"]').click();
    for (let i = 0; i < 50 && window.document.documentElement.lang !== 'es'; i++) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.equal(window.document.documentElement.lang, 'es');
    assert.equal(window.location.href, url);
    assert.equal(saved(), 'es');
    assert.equal($('#fatal'), null);
  } finally {
    window.close();
  }
});

test('the homepage links directly to each generated award page and includes a static summary', () => {
  const home = read('dist/web/index.html');
  const directory = home.match(/<nav id="award-directory"[\s\S]*?<\/nav>/)?.[0];
  const summary = home.match(/<section id="catalog-summary"[\s\S]*?<\/section>/)?.[0];
  assert.ok(directory);
  assert.ok(summary);
  assert.match(summary, /unoebasta/);
  assert.match(summary, /Browse full catalog/);
  assert.match(summary, /Browse by author/);
  assert.match(home, /<title>Unoebasta · Award-Winning Sci-Fi and Fantasy to Read or Hear<\/title>/);
  for (const path of Object.values(routes.award)) {
    assert.ok(directory.includes(`href="./${path}"`), path);
    assert.ok(read('dist/web/' + path + 'index.html').includes(`rel="canonical" href="https://unoebasta.foteyev.pl/${path}"`));
  }
});

test('initial work HTML gives publication facts and separates full text, audio and excerpts', () => {
  const work = id => read('dist/web/' + routes.work[id] + 'index.html');
  const emet = work('Q131472627');
  assert.match(emet, /<title>\(emet\) by Lauren Ring · unoebasta<\/title>/);
  assert.match(emet, /<p class="wh-meta">Published 2021 · PodCastle 789 · About 7,877 words · About 39 min to read<\/p>/);
  assert.match(emet, /World Fantasy Award 2022<b>Short Fiction<\/b>/);
  assert.match(emet, />Full text · English · PodCastle<\/a>/);
  assert.match(emet, />Audio · English · PodCastle · 1:06:54<\/a>/);
  assert.match(work('Q1410482'), />Excerpt · Polish · Legimi<\/a>/);
  const pill = work('Q131245261');
  assert.match(pill, />Text · English · Escape Pod · Part 1<\/a>/);
  assert.doesNotMatch(work('T3514919'), /Published null/);
});

test('the published work path and the prize codes appear in the static artifact', () => {
  const workPath = routes.work.Q130213759;
  assert.equal(workPath, 'work/naomi-kritzer-better-living-through-algorithms-Q130213759/');
  assert.match(read('dist/web/' + workPath + 'index.html'), /<h1>Better Living Through Algorithms<\/h1>/);
  for (const award of Object.keys(registry.awards)) {
    const awardPath = routes.award[award];
    assert.match(read('dist/web/' + awardPath + 'index.html'), new RegExp('award=' + registry.awards[award].code));
    assert.ok(read('dist/web/sitemap.xml').includes('https://unoebasta.foteyev.pl/' + awardPath));
  }
  for (const path of Object.values(routes.author)) {
    assert.ok(read('dist/web/' + path + 'index.html').includes('<h1 id="author-name">'));
  }
});

test('public author cards link to every work with JavaScript disabled', () => {
  const author = 'Q210059';
  const page = read('dist/web/' + routes.author[author] + 'index.html');
  assert.match(page, /<span data-public-author="Q210059">Neil Gaiman<\/span>/);
  assert.ok(page.includes(`<link rel="canonical" href="https://unoebasta.foteyev.pl/${routes.author[author]}">`));
  const works = Object.entries(data.works).filter(([, w]) => w[3].includes(author)).map(([id]) => id);
  const linked = [...page.matchAll(/<a href="\.\.\/\.\.\/work\/[^\"]+" class="slip-open" data-work="([^\"]+)"/g)].map(match => match[1]);
  assert.deepEqual(linked.sort(), works.sort());
  assert.match(page, /<img class="cover cover-s" src="\.\.\/\.\.\/covers\/s\//);
  assert.match(page, /class="cover cover-s cover-t"/);
  assert.match(page, /<span class="award">[^<]+<b>[^<]+<\/b><\/span>/);
});

test('a new prize and category can be registered without changing code', () => {
  const sample = structuredClone(registry);
  sample.categories.FIC = { form: 'short story', name: { en: 'Fiction' } };
  sample.awards.fixture = { code: 'FIX', slug: 'fixture', name: { en: 'Fixture' }, categories: ['FIC'] };
  const winners = ['Q130213759', 'Q25349436'];
  const extended = { ...data, registry: sample, aw: [...data.aw, ...winners.map(q => ['fixture', 'FIC', 2026, q])] };
  validateAwards(sample, extended);
  assert.equal(catalogRoutes(extended, slugs).award.fixture, 'award/fixture-FIX/');
  const catalog = { data: extended, works: Object.keys(extended.works).map(qid => ({ qid })) };
  assert.deepEqual(scopeByAward(catalog, sample, 'fix').works.map(w => w.qid).sort(), winners.sort());
  assert.throws(() => scopeByAward(catalog, sample, 'WRONG'), /Unknown award code/);
  sample.awards.fixture.code = 'HUG';
  assert.throws(() => validateAwards(sample, extended), /Invalid award/);
});

test('World Fantasy Award keeps shared wins, existing work IDs and ISFDB-only routes', () => {
  const winners = data.aw.filter(([award]) => award === 'wfa');
  assert.equal(winners.length, 162);
  assert.deepEqual(winners.filter(([, category, year]) => category === 'N' && year === 1985).map(row => data.works[row[3]][0]).sort(), ['Bridge of Birds', 'Mythago Wood']);
  assert.ok(winners.some(([, , year, id]) => year === 2012 && id === 'Q27903111'));
  assert.equal(routes.work.T3406511, 'work/m-r-carey-once-was-willem-T3406511/');
  const page = read('dist/web/' + routes.award.wfa + 'index.html');
  assert.match(page, /Long Fiction/);
  assert.match(page, /Short Fiction/);
  assert.ok(page.includes(routes.work.T3406511));
  const catalog = { data, works: Object.keys(data.works).map(qid => ({ qid })) };
  assert.equal(scopeByAward(catalog, registry, 'WFA').works.length, 162);
});

test('built runtime parses as a classic script, strips maintainer metadata, and keeps portable build valid', () => {
  const app = read('dist/web/catalog-app.js');
  assert.doesNotThrow(() => new vm.Script(app, { filename: 'catalog-app.js' }));
  assert.doesNotMatch(app, /__[A-Z0-9_]+__/);
  assert.doesNotMatch(app, /^\s*(?:import(?:\s+[\w]|\s*[{*'"(])|export(?:\s+[\w]|\s*[{*]))/m);
  assert.doesNotMatch(app, /"evidence":/);
  assert.doesNotMatch(app, /"checked_at":/);
  const portableInline = read('dist/unoebasta.html').match(/<script>\n('use strict';[\s\S]*?)<\/script>/)[1];
  assert.doesNotThrow(() => new vm.Script(portableInline, { filename: 'portable-inline.js' }));
});

test('built HTML keeps externalized homepage assets, non-blocking fonts, prefilled tabs, and on-demand parser libraries', () => {
  const home = read('dist/web/index.html');
  assert.match(home, /<link rel="stylesheet" href="\.\/site\.css\?v=[0-9a-f]{8}">/);
  assert.match(home, /<script defer src="\.\/catalog-app\.js\?v=[0-9a-f]{8}" onerror="[^"]*classList\.remove\('ub-boot'\)[^"]*"><\/script>/);
  assert.doesNotMatch(home, /<script type="application\/json" id="(?:awards-data|search-brief)">/);
  for (const label of ['Read', 'Catalog', 'Awards', 'My shelf', 'About']) {
    assert.ok(home.includes(`>${label}<`), 'Missing prefilled nav label: ' + label);
  }
  const fontRe = /<link rel="stylesheet" href="https:\/\/fonts\.googleapis\.com\/[^"]+" media="print" onload="this\.media='all'">[\s\S]*?<noscript><link rel="stylesheet" href="https:\/\/fonts\.googleapis\.com\/[^"]+"><\/noscript>/;
  assert.match(home, fontRe);
  for (const lib of ['Readability.js', 'purify.min.js', 'jszip.min.js']) {
    assert.ok(!new RegExp(`<script[^>]+src="[^"]*${lib}`).test(home), lib);
  }
  for (const samplePath of [routes.work.Q130213759, routes.author.Q210059, routes.award.h]) {
    const page = read('dist/web/' + samplePath + 'index.html');
    assert.match(page, fontRe);
    assert.ok(!page.includes('defer defer'), samplePath);
    const scripts = [...page.matchAll(/<script\b[^>]*><\/script>/g)].map(m => m[0]);
    assert.equal(scripts.length, 1, samplePath);
    assert.match(scripts[0], /^<script defer src="\.\.\/\.\.\/catalog-app\.js\?v=[0-9a-f]{8}"><\/script>$/, samplePath);
  }
});

test('shared assets are content-fingerprinted on home and public pages', () => {
  const hash = f => createHash('sha256').update(readFileSync(new URL('../dist/web/' + f, import.meta.url))).digest('hex').slice(0, 8);
  const home = read('dist/web/index.html'), work = read('dist/web/' + routes.work.Q130213759 + 'index.html');
  assert.ok(home.includes(`href="./site.css?v=${hash('site.css')}"`));
  assert.ok(home.includes(`src="./catalog-app.js?v=${hash('catalog-app.js')}"`));
  assert.ok(work.includes(`href="../../site.css?v=${hash('site.css')}"`));
  assert.ok(work.includes(`src="../../catalog-app.js?v=${hash('catalog-app.js')}"`));
});

test('portable build has no dist/web-only covers or relative catalog links', () => {
  const portable = read('dist/unoebasta.html');
  const json = portable.match(/<script type="application\/json" id="awards-data">([\s\S]*?)<\/script>/)[1];
  assert.deepEqual(JSON.parse(json).covers, []);
  assert.doesNotMatch(portable, /href="\.\/(?:award|work|author)\//);
  assert.doesNotMatch(portable, /href="\.\/\?/);
  assert.doesNotMatch(portable, /"evidence":|"checked_at":/);
});

test('homepage boot class has a load-failure fallback', () => {
  const home = read('dist/web/index.html'), app = read('dist/web/catalog-app.js'), css = read('dist/web/site.css');
  assert.match(css, /html\.ub-boot #catalog-summary, html\.ub-boot #award-directory \{ display: none; \}/);
  assert.match(home, /<script>[^<]*classList\.add\('ub-boot'\)[^<]*addEventListener\('error'[^<]*catalog-app/);
  assert.match(home, /<script defer src="\.\/catalog-app\.js\?v=[0-9a-f]{8}" onerror="[^"]*classList\.remove\('ub-boot'\)[^"]*"><\/script>/);
  assert.match(app, /function showFatal[\s\S]{0,400}classList\.remove\('ub-boot'\)/);
});

test('homepage summary counts and languages come from the catalog', () => {
  const summary = read('dist/web/index.html').match(/<section id="catalog-summary"[\s\S]*?<\/section>/)[0];
  const table = publishedTable();
  const num = re => Number(summary.match(re)[1].replace(/,/g, ''));
  assert.equal(num(/indexes ([\d,]+) winning works/), Object.keys(data.works).length);
  assert.equal(num(/across ([\d,]+) award entries/), data.aw.length);
  const names = new Intl.DisplayNames('en', { type: 'language' });
  const langs = new Set(Object.values(table).flatMap(e => (e.links || []).map(l => l.lang || 'en')));
  for (const lang of langs) assert.match(summary, new RegExp(names.of(lang)), lang);
  const fullOnly = Object.keys(data.works).filter(q => (table[q]?.links || []).some(l => l.kind === 'full' && !l.part && catalogUsable(l))).length;
  assert.equal(num(/([\d,]+) works with full-text links/), fullOnly);
});

test("homepage summary counts use the app's availability rules", () => {
  const summary = read('dist/web/index.html').match(/<section id="catalog-summary"[\s\S]*?<\/section>/)[0];
  const table = publishedTable();
  const num = re => Number(summary.match(re)[1].replace(/,/g, ''));
  const qs = Object.keys(data.works), links = q => (table[q]?.links || []).filter(catalogUsable);
  const hasExcerpt = q => catalogHasExcerpt(data.ex?.[q], data.gb?.[q]);
  for (const q of ['Q130640575', 'Q17026037', 'Q131445122']) assert.equal(hasExcerpt(q), false, q);
  assert.equal(num(/([\d,]+) with sample excerpts/), qs.filter(hasExcerpt).length);
  assert.equal(num(/([\d,]+) with audio recordings/), qs.filter(q => links(q).some(l => l.kind === 'audio')).length);
  assert.equal(num(/([\d,]+) serialized in parts/), qs.filter(q => !links(q).some(l => l.kind === 'full' && !l.part) && links(q).some(l => l.kind === 'full' && l.part)).length);
  assert.equal(num(/by ([\d,]+) authors/), Object.keys(data.authors).length);
  for (const s of data.src.split(' · ')) assert.ok(summary.includes(s.replace(/ \(.*\)$/, '')), 'attribution: ' + s);
});

test('built runtime and public pages leave out gone links and works left without a source', () => {
  const app = read('dist/web/catalog-app.js');
  const table = vm.runInNewContext('(' + app.match(/^const READ = (\{.*\});$/m)[1] + ')');
  const gone = Object.entries(readTable(read('src/index.html'))).flatMap(([q, e]) => e.links.filter(l => l.access === 'gone').map(l => [q, l.url]));
  for (const [q, url] of gone) {
    assert.ok(!app.includes(url), url);
    assert.ok(!read('dist/web/' + routes.work[q] + 'index.html').includes(url), q);
  }
  assert.ok(!/"access":"gone"/.test(app));
  for (const [q, e] of Object.entries(table)) assert.ok(e.links.length > 0, q + ' has no source left but is still in READ');
  assert.doesNotMatch(read('dist/web/' + routes.work.Q356107 + 'index.html'), /SAudiobooks/);
});

test('links removed at their source never reach the build', () => {
  const gone = Object.values(readTable(read('src/index.html'))).flatMap(e => e.links.filter(l => l.access === 'gone').map(l => l.url));
  assert.ok(gone.length > 0);
  const app = read('dist/web/catalog-app.js'), portable = read('dist/unoebasta.html');
  for (const url of gone) { assert.ok(!app.includes(url), url); assert.ok(!portable.includes(url), url); }
  assert.ok(!read('dist/web/' + routes.work.Q7620415 + 'index.html').includes('knigavuhe.org/book/istorija-tvoejj-zhizni'));
  const page = read('dist/web/' + routes.work.Q60788562 + 'index.html');
  assert.match(page, /Only for readers with a print disability/);
  assert.doesNotMatch(page.match(/<meta name="description" content="([^"]*)"/)[1], /full text/i);
});
