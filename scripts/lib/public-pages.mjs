import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  CATALOG_LANGUAGES, CATALOG_LANGUAGE_NAMES, WPM, catalogAltTitle, catalogAudioDuration,
  catalogAuthorNames, catalogAward, catalogCover, catalogEditionPath, catalogEscape as text,
  catalogExcerpts, catalogHasExcerpt, catalogLink, catalogLinkOrder, catalogName,
  catalogPageCount, catalogSlip, catalogTitles, catalogUsable, catalogWorkHeading, wikiUrl
} from '../../src/components/catalog.mjs';
import { translate } from '../../src/components/i18n.mjs';

export const SITE = 'https://unoebasta.foteyev.pl/';
const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const absolute = path => SITE + path;
const safeJson = value => JSON.stringify(value).replace(/</g, '\\u003c');
const wikidata = id => /^Q[1-9]\d*$/.test(id) ? 'https://www.wikidata.org/wiki/' + id : undefined;
const sourceLanguage = link => (link.lang || 'en').toLowerCase();
const httpLink = link => /^https?:\/\//i.test(link.url);
const workWiki = (work, lang) => work[{ en: 7, pl: 8, ru: 9 }[lang]];
const authorDescription = (author, lang) => author[{ en: 3, pl: 4, ru: 5 }[lang]];
const authorBio = (author, lang) => author[{ en: 13, pl: 14, ru: 15 }[lang]];
const wikiTitle = (row, lang) => row[{ en: 10, pl: 11, ru: 12 }[lang]];
const localized = (type, id, label, lang) => '<span data-public-' + type + '="' + text(id) + '"' +
  (lang ? ' lang="' + lang + '"' : '') + '>' + text(label) + '</span>';

export function catalogRoutes(data, slugs) {
  const authorPrefix = qid => {
    const authors = data.works?.[qid]?.[3] || [];
    const authorSlugs = authors.map(id => slugs.author?.[id]).filter(Boolean);
    return authorSlugs.length ? authorSlugs.join('-') + '-' : '';
  };
  const entities = (type, entries) => Object.fromEntries(Object.keys(entries).map(qid => {
    const slug = slugs[type]?.[qid];
    if (!(type === 'work' ? /^[QT][1-9]\d*$/ : /^[QA][1-9]\d*$/).test(qid) || !slugPattern.test(slug || '')) throw new Error('Missing or invalid stable slug for ' + type + ' ' + qid);
    const prefix = type === 'work' ? authorPrefix(qid) : '';
    return [qid, type + '/' + prefix + slug + '-' + qid + '/'];
  }));
  return {
    work: entities('work', data.works),
    author: entities('author', data.authors),
    award: Object.fromEntries(Object.entries(data.registry.awards).map(([id, a]) => [id, 'award/' + a.slug + '-' + a.code + '/']))
  };
}

export function publicCatalog(data, read) {
  const work = {}, authors = {};
  const editions = { work: {}, author: {}, award: {} };
  const rowsByWork = Object.groupBy(data.aw, row => row[3]);
  const overrides = Object.fromEntries(data.aw.filter(row => row[4]).map(row => [row[3], row[4]]));
  for (const [id, row] of Object.entries(data.authors)) {
    authors[id] = { names: catalogAuthorNames(row), works: [] };
  }
  for (const [id, row] of Object.entries(data.works)) {
    const title = overrides[id] || row[0];
    const titles = catalogTitles(data, id, row);
    const links = (read[id]?.links || []).filter(httpLink).sort(catalogLinkOrder);
    const excerpts = catalogExcerpts({ title, ex: data.ex?.[id], gb: data.gb?.[id] }).filter(httpLink);
    const alias = lang => catalogAltTitle(titles, read[id]?.alt, lang);
    work[id] = {
      title, alias, links, excerpts, rows: rowsByWork[id] || [],
      names: [...new Set([title, row[0], ...Object.values(titles), ...Object.values(read[id]?.alt || {})].filter(Boolean))]
    };
    editions.work[id] = CATALOG_LANGUAGES.filter(lang => lang === 'en' ||
      alias(lang) || workWiki(row, lang) || data.descriptions?.[id]?.[lang]?.text ||
      [...links, ...excerpts].some(link => sourceLanguage(link) === lang && catalogUsable(link)));
    for (const author of row[3]) authors[author].works.push(id);
  }
  for (const [id, row] of Object.entries(data.authors)) {
    editions.author[id] = CATALOG_LANGUAGES.filter(lang => lang === 'en' ||
      authorDescription(row, lang) || authorBio(row, lang) ||
      authors[id].works.some(workId => editions.work[workId].includes(lang)));
  }
  for (const id of Object.keys(data.routes.award)) editions.award[id] = CATALOG_LANGUAGES;
  return { work, authors, editions };
}

function homeCounts(data, read) {
  const langCodes = new Set();
  let full = 0, parts = 0, audio = 0, excerpts = 0;
  for (const q of Object.keys(data.works)) {
    const links = read[q]?.links || [];
    for (const link of links) langCodes.add(sourceLanguage(link));
    const free = links.filter(catalogUsable);
    if (free.some(l => l.kind === 'full' && !l.part)) full++;
    else if (free.some(l => l.kind === 'full' && l.part)) parts++;
    if (free.some(l => l.kind === 'audio')) audio++;
    if (catalogHasExcerpt(data.ex?.[q], data.gb?.[q])) excerpts++;
  }
  return { langCodes, full, parts, audio, excerpts };
}

function homeContent(data, counts, { lang, t, number, languageName, list, local }) {
  const languages = [...counts.langCodes].map(languageName).sort((a, b) => a.localeCompare(b, lang));
  const summary = t('public_counts', {
    works: number(Object.keys(data.works).length), awards: number(data.aw.length),
    authors: number(Object.keys(data.authors).length), full: number(counts.full),
    parts: counts.parts ? t('public_parts', { n: number(counts.parts) }) : '',
    audio: number(counts.audio), excerpts: number(counts.excerpts), languages: list(languages)
  });
  const buttons = [
    ['./?view=library', 'public_catalog'], ['./?view=library&catalog=authors', 'public_authors'],
    ['./?view=awards', 'public_board'], ['https://github.com/foteev/unoebasta', 'public_code']
  ];
  const awards = Object.entries(data.registry.awards).map(([id, award]) =>
    catalogLink(local('award', id), localized('award', id, catalogName(award.name, lang)), ' class="btn btn-small"'));
  return '<section id="catalog-summary" class="wrap catalog-summary" aria-labelledby="catalog-summary-title" lang="' + lang + '">' +
    '<h2 id="catalog-summary-title">' + text(t('public_summary')) + '</h2>' +
    '<p><strong>unoebasta</strong> ' + text(t('public_intro')) + '</p><p>' + text(summary) + ' ' + text(t('public_private')) + '</p>' +
    '<div class="row">' + buttons.map(([url, key]) => catalogLink(url, text(t(key)), ' class="btn btn-small"')).join('') + '</div>' +
    (data.src ? '<p class="small">' + text(t('about_src_h')) + ' · <span lang="en">' + text(data.src) + '</span>.</p>' : '') +
    '</section><nav id="award-directory" class="wrap award-directory" aria-labelledby="award-directory-title">' +
    '<h2 id="award-directory-title" data-i18n="nav_awards">' + text(t('nav_awards')) + '</h2><div class="row">' + awards.join('') + '</div></nav>';
}

function sourceList(work, { lang, t, number, languageName }) {
  const sources = [...work.links, ...work.excerpts].sort((a, b) =>
    Number(sourceLanguage(b) === lang) - Number(sourceLanguage(a) === lang));
  if (!sources.length) return '';
  return '<h2>' + text(t('public_sources')) + '</h2><ul class="linklist">' + sources.map(link => {
    const key = link.kind === 'audio' ? 'cov_audio' : link.part ? 'col_text' : link.kind === 'full' ? 'cov_full' :
      link.audio ? 'public_audio_excerpt' : 'rl_excerpt';
    const label = [t(key), languageName(sourceLanguage(link)), link.site,
      link.access && link.access !== 'open' && t('acc_' + link.access),
      link.part && t('part_n', { n: number(link.part) }), catalogAudioDuration(link.seconds),
      link.kind === 'audio' && link.verification === 'metadata' && t('public_audio_listed'),
      (link.rights === 'unknown' || link.tier === 'external') && t('rl_warn_t'),
      link.coll].filter(Boolean).join(' · ');
    return '<li>' + catalogLink(link.url, text(label), ' rel="noopener"') + '</li>';
  }).join('') + '</ul>';
}

function descriptionHtml(value, own, lang, attribution = '') {
  return value ? '<p class="bio"' + (!own && lang !== 'en' ? ' lang="en"' : '') + '>' +
    text(value) + '</p>' + attribution : '';
}

function wikipedia(t, lang, title) {
  const label = text(t('about_src_wiki', { l: lang.toUpperCase() }));
  return '<p class="small">' + (title ? catalogLink(wikiUrl(lang, title), label, ' rel="noopener"') : label) + '</p>';
}

function workDescription(data, id, row, { lang, t }) {
  const custom = data.descriptions?.[id];
  const own = custom?.[lang]?.text || workWiki(row, lang);
  const origin = own ? lang : 'en';
  const value = custom?.[origin];
  const attribution = value?.text
    ? '<p class="small">' + (httpLink(value) ? catalogLink(value.url, text(value.source), ' rel="noopener"') : text(value.source)) + '</p>'
    : wikipedia(t, origin, wikiTitle(row, origin));
  return descriptionHtml(value?.text || workWiki(row, origin), own, lang, attribution);
}

function breadcrumbs(name, url, home) {
  return {
    '@type': 'BreadcrumbList',
    itemListElement: [['unoebasta', home], [name, url]].map(([name, item], index) =>
      ({ '@type': 'ListItem', position: index + 1, name, item }))
  };
}

function pageShell(shell, { lang, base, home, path, workId, t }, title, description, alternates, entity, content) {
  const url = absolute(path);
  const languages = Object.entries(alternates);
  const otherLanguages = languages.filter(([code]) => code !== lang).map(([code, target]) =>
    catalogLink(base + (target || './'), text(CATALOG_LANGUAGE_NAMES[code]), ' hreflang="' + code + '" lang="' + code + '"'));
  const alternateTags = [...languages, ['x-default', alternates.en]].map(([code, target]) =>
    '<link rel="alternate" hreflang="' + code + '" href="' + text(absolute(target)) + '">').join('\n');
  const graph = home ? [entity] : [entity, breadcrumbs(entity.name, url, absolute(catalogEditionPath('', lang)))];
  const metadata = '<link rel="canonical" href="' + text(url) + '">\n' + alternateTags + '\n' +
    '<meta property="og:url" content="' + text(url) + '">\n<meta property="og:title" content="' + text(title) + '">\n' +
    '<script type="application/ld+json">' + safeJson({ '@context': 'https://schema.org', '@graph': graph }) + '</script>';
  const bodyAttrs = ' data-public-page="" data-app-home="' + base + '"' +
    (lang !== 'en' ? ' data-page-lang="' + lang + '"' : '') +
    (!home ? ' data-page-path="' + text(new URL(url).pathname) + '"' : '') +
    (workId ? ' data-page-work="' + workId + '"' : '');
  const languageLinks = otherLanguages.length
    ? '<nav class="wrap row" aria-label="' + text(t('lm_title')) + '" id="page-languages">' + otherLanguages.join(' ') + '</nav>'
    : '';
  const footer = '<footer class="wrap small"><span data-i18n="public_developer">' + text(t('public_developer')) +
    '</span> <a href="https://foteyev.pl/" rel="author">Andrey Foteyev</a></footer>\n';
  let html = shell.replace('<html lang="en">', '<html lang="' + lang + '">')
    .replace('<body>', () => '<body' + bodyAttrs + '>')
    .replace('<title>unoebasta</title>', () => '<title>' + text(title) + '</title>\n' + metadata)
    .replace(/<meta name="description" content="[^"]*">/, () => '<meta name="description" content="' + text(description) + '">')
    .replace(/(data-i18n="([^"]+)">)[^<]*/g, (_, tag, key) => tag + text(t(key)))
    .replaceAll('aria-label="Language"', 'aria-label="' + text(t('lang_h')) + '"')
    .replaceAll('aria-label="Theme"', 'aria-label="' + text(t('theme_h')) + '"')
    .replace('aria-hidden="true">EN</span>', 'aria-hidden="true">' + lang.toUpperCase() + '</span>')
    .replace('</main>', () => content + '</main>\n' + languageLinks + footer);
  if (!home) {
    html = html.replace('id="view-catalog" class="wrap"', 'id="view-catalog" class="wrap" hidden')
      .replace('<button class="brand-home" data-view="catalog">', '<a class="brand-home" href="' + base +
        catalogEditionPath('', lang) + '" title="' + text(t('home_t')) + '">')
      .replace('</button></h1>', '</a></h1>');
  }
  if (workId) html = html.replace('<div id="sheet-work" class="sheet" hidden></div>', '');
  return html;
}

export function writePublicPages(dir, shellFor, data, read, catalog) {
  const { work, authors, editions } = catalog;
  const counts = homeCounts(data, read);
  const covers = new Set(data.covers);
  const urls = [];
  const totals = {};
  for (const lang of CATALOG_LANGUAGES) {
    const t = (key, vars) => translate(lang, key, vars);
    const number = new Intl.NumberFormat(lang).format;
    const listFormat = new Intl.ListFormat(lang);
    const list = values => listFormat.format(values);
    const display = new Intl.DisplayNames(lang, { type: 'language' });
    const languageName = code => display.of(code);
    const route = (type, id) => catalogEditionPath(data.routes[type][id], editions[type][id].includes(lang) ? lang : 'en');
    const base = lang === 'en' ? '../../' : '../../../';
    const homeBase = lang === 'en' ? './' : '../';
    const local = (type, id) => base + route(type, id);
    const context = { lang, t, number, list, languageName, local };
    const workName = id => work[id].alias(lang) || work[id].title;
    const titleLang = id => work[id].alias(lang) ? lang : 'en';
    const authorName = id => catalogName(authors[id].names, lang);
    const awardName = id => catalogName(data.registry.awards[id].name, lang);
    const categoryName = id => catalogName(data.registry.categories[id].name, lang);
    const titleMarkup = id => localized('work', id, workName(id), titleLang(id) !== lang ? 'en' : undefined);
    const awardsFor = (id, linked) => work[id].rows.map(([a, c, year]) => catalogAward(
      awardName(a), year, categoryName(c), linked ? { href: local('award', a) } : undefined)).join('');
    const person = id => ({ '@type': 'Person', name: authorName(id), url: absolute(route('author', id)), sameAs: wikidata(id) });
    const total = totals[lang] = { home: 0, work: 0, author: 0, award: 0 };
    const homeShell = shellFor(homeBase, true), detailShell = shellFor(base, false);
    const write = (type, id, title, description, content, entity) => {
      const home = type === 'home';
      const english = home ? '' : data.routes[type][id];
      const alternates = Object.fromEntries((home ? CATALOG_LANGUAGES : editions[type][id]).map(code =>
        [code, catalogEditionPath(english, code)]));
      const path = alternates[lang];
      const target = join(dir, path);
      mkdirSync(target, { recursive: true });
      writeFileSync(join(target, 'index.html'), pageShell(home ? homeShell : detailShell,
        { lang, base: home ? homeBase : base, home, path, workId: type === 'work' ? id : null, t },
        home ? title : title + ' · unoebasta', description,
        alternates, { url: absolute(path), inLanguage: lang, ...entity }, content));
      urls.push(absolute(path));
      total[type]++;
    };
    write('home', null, t('public_home'), t('public_desc'), homeContent(data, counts, {
      ...context, local: (type, id) => './' + data.routes[type][id]
    }), { '@type': 'WebSite', name: 'unoebasta' });

    for (const [id, row] of Object.entries(data.works)) {
      if (!editions.work[id].includes(lang)) continue;
      const item = work[id], name = workName(id);
      const coverPath = covers.has(id) ? 'covers/m/' + id + '.webp' : undefined;
      const cover = coverPath ? '<img class="cover cover-m" src="' + base + coverPath + '" alt="" width="120" height="180">' : '';
      const authorLinks = row[3].map(a => catalogLink(local('author', a), text(authorName(a)), ' class="btn btn-small author-pill"')).join('');
      const entry = read[id], words = entry?.w, pages = catalogPageCount(data.gb?.[id], data.ol?.[id]);
      const hasWordCount = Number.isFinite(words) && words > 0;
      const facts = [row[6] && text(t('public_published', { year: row[6] })),
        entry?.pub && text(entry.pub),
        pages && text(t('pages', { n: number(pages) })),
        hasWordCount && text(t('work_words_est', { n: number(words) })),
        hasWordCount && text(t('work_read_est', { n: number(Math.max(1, Math.round(words / WPM))) }))]
        .filter(Boolean).join(' · ');
      const heading = catalogWorkHeading({ title: name, titleLang: titleLang(id) !== lang ? 'en' : undefined,
        cover, awards: awardsFor(id, true), authors: authorLinks, facts, page: true });
      const title = t('public_work', { title: name, authors: list(row[3].map(authorName)) });
      const formats = [...new Set([...item.links, ...item.excerpts].filter(catalogUsable).map(link =>
        t(link.kind === 'audio' ? 'cov_audio' : link.part ? 'col_text' : link.kind === 'full' ? 'cov_full' : 'rl_excerpt').toLocaleLowerCase(lang)))];
      const awardLabels = item.rows.map(([a, c, year]) => `${year} ${awardName(a)}, ${categoryName(c)}`);
      const description = [title + '.', formats.length && t('public_find', { formats: list(formats) }),
        awardLabels.length && t('public_winner', { awards: list(awardLabels) })].filter(Boolean).join(' ').slice(0, 220);
      const longForm = item.rows.some(([, c]) => ['novel', 'novella'].includes(data.registry.categories[c].form));
      const entity = {
        '@type': longForm ? 'Book' : 'ShortStory', name, alternateName: item.names.filter(value => value !== name),
        author: row[3].map(person), datePublished: row[6] ? String(row[6]) : undefined,
        award: awardLabels, numberOfPages: pages || undefined, image: coverPath && absolute(coverPath), sameAs: wikidata(id)
      };
      write('work', id, title, description, '<section id="sheet-work" class="wrap public-work">' + heading +
        workDescription(data, id, row, context) + sourceList(item, context) + '</section>', entity);
    }

    for (const [id, row] of Object.entries(data.authors)) {
      if (!editions.author[id].includes(lang)) continue;
      const name = authorName(id);
      const cards = authors[id].works.slice().sort((a, b) => workName(a).localeCompare(workName(b), lang)).map(q => {
        const w = data.works[q], names = w[3].map(authorName);
        return catalogSlip({
          opener: catalogLink(local('work', q), '<h3>' + titleMarkup(q) + '</h3>', ' class="slip-open" data-work="' + q + '"'),
          cover: catalogCover({ id: q, title: workName(q), titleLang: titleLang(q), author: names[0], image: covers.has(q), base }),
          awards: awardsFor(q), byline: [list(names), read[q]?.pub, w[6]].filter(Boolean).join(' · ')
        });
      });
      const desc = authorDescription(row, lang), bio = authorBio(row, lang), origin = bio ? lang : 'en';
      write('author', id, t('public_author_title', { author: name }), [desc && name + ': ' + desc + '.', t('public_author', { author: name })].filter(Boolean).join(' '),
        '<section id="public-author" class="wrap public-author" data-author-id="' + id + '" aria-labelledby="author-name">' +
        '<h1 id="author-name">' + localized('author', id, name) + '</h1>' +
        descriptionHtml(desc || authorDescription(row, 'en'), desc, lang) +
        descriptionHtml(bio || authorBio(row, 'en'), bio, lang, wikipedia(t, origin, wikiTitle(row, origin))) +
        '<div id="author-controls"></div><div id="author-works" aria-live="polite">' +
        (cards.length ? '<div class="slips">' + cards.join('') + '</div>' :
          '<p class="empty" data-i18n="nothing_found">' + text(t('nothing_found')) + '</p>') + '</div></section>',
        { '@type': 'ProfilePage', name, mainEntity: person(id) });
    }

    for (const [id, award] of Object.entries(data.registry.awards)) {
      const rows = data.aw.filter(([a]) => a === id).sort((a, b) => b[2] - a[2]);
      const years = Map.groupBy(rows, row => row[2]);
      const groups = [...years].map(([year, winners]) => '<section class="yearsec"><h2>' + year + '</h2><ul>' +
        winners.map(([, c, , q]) => '<li>' + localized('category', c, categoryName(c)) + ' · ' +
          catalogLink(local('work', q), titleMarkup(q), ' data-work="' + q + '"') + '</li>').join('') + '</ul></section>');
      const name = awardName(id), label = lang === 'en' && !name.endsWith('Award') ? name + ' Award' : name;
      const items = [...new Set(rows.map(row => row[3]))].map((q, index) =>
        ({ '@type': 'ListItem', position: index + 1, name: workName(q), url: absolute(route('work', q)) }));
      write('award', id, t('public_award', { award: label }), t('public_award_desc', { award: label }),
        '<section class="wrap public-catalog"><h1>' + localized('award', id, name) + ' <small>' + text(award.code) + '</small></h1>' +
        catalogLink(base + catalogEditionPath('', lang) + '?view=awards&award=' + encodeURIComponent(award.code),
          '<span data-i18n="filter_awards_link">' + text(t('filter_awards_link')) + '</span> · ' + text(award.code), ' class="btn"') +
        groups.join('') + '</section>',
        { '@type': 'CollectionPage', name, mainEntity: { '@type': 'ItemList', itemListElement: items } });
    }
  }
  writeFileSync(join(dir, 'sitemap.xml'), '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    urls.map(url => '  <url><loc>' + text(url) + '</loc></url>').join('\n') + '\n</urlset>\n');
  return totals;
}
