import test from 'node:test';
import assert from 'node:assert/strict';
import { archiveAccess, archiveId, youtubeAccess, youtubeWatchUrl, knigavuheAccess, accessProbe, checkAccess, applyAccess } from '../scripts/lib/source-access.mjs';
import { HttpError } from '../scripts/lib/http.mjs';
import { publishedRead, readTable } from '../scripts/lib/catalog.mjs';

test('archive.org: an empty answer is gone, an error body is for a person', () => {
  assert.equal(archiveAccess({}).access, 'gone');
  assert.equal(archiveAccess({ error: 'temporarily unavailable' }), null);
  assert.equal(archiveAccess({ metadata: { 'access-restricted-item': 'true', collection: ['inlibrary', 'printdisabled'] } }).access, 'borrow');
  assert.equal(archiveAccess({ metadata: { 'access-restricted-item': 'true', collection: 'printdisabled' } }).access, 'print_disabled');
  assert.equal(archiveAccess({ metadata: { 'access-restricted-item': 'true', collection: ['other'] } }), null);
  assert.equal(archiveAccess({ metadata: { collection: ['opensource'] } }).access, 'open');
  assert.equal(archiveId('https://web.archive.org/web/2020/https://x.test/'), null);
  assert.equal(archiveId('https://archive.org/download/a%20b/file.pdf'), 'a b');
});

test('YouTube: playability status decides; login, consent and bot pages are for a person', () => {
  assert.equal(youtubeAccess('"playabilityStatus":{"status":"OK","playableInEmbed":true}').access, 'open');
  assert.deepEqual(youtubeAccess('"playabilityStatus":{"status":"ERROR","reason":"Video unavailable"}'), { access: 'gone', why: 'Video unavailable' });
  assert.equal(youtubeAccess('"playabilityStatus":{"status":"LOGIN_REQUIRED","reason":"Sign in"}'), null);
  assert.equal(youtubeAccess('<form action="https://consent.youtube.com/save">'), null);
  assert.equal(youtubeWatchUrl('https://youtu.be/hqFDwRk-ge4'), 'https://www.youtube.com/watch?v=hqFDwRk-ge4');
  assert.equal(youtubeWatchUrl('https://m.youtube.com/watch?v=short'), null);
});

test('knigavuhe blocks, players and paid sites by address', () => {
  assert.equal(knigavuheAccess('<div class="book_blocked">').access, 'gone');
  assert.equal(knigavuheAccess('<div class="book_player">').access, 'open');
  assert.equal(knigavuheAccess('<title>Just a moment...</title>'), null);
  assert.equal(accessProbe('https://www.everand.com/read/1/x').result.access, 'subscription');
  assert.equal(accessProbe('https://www.scribd.com/audiobook/1/x').result.access, 'subscription');
  assert.equal(accessProbe('https://www.scribd.com/document/1/x'), null);
});

test('checkAccess: 404 is gone; 429 and unreadable pages go to the hand-check list', async () => {
  const read = { Q1: { links: [
    { kind: 'full', url: 'https://archive.org/details/missing' },
    { kind: 'audio', url: 'https://knigavuhe.org/book/x/', lang: 'ru' },
    { kind: 'audio', url: 'https://www.youtube.com/watch?v=hqFDwRk-ge4' }] } };
  const http = { get: async url => {
    if (url.includes('archive.org')) throw new HttpError('HTTP 404', 404);
    if (url.includes('knigavuhe')) throw new HttpError('HTTP 429', 429);
    return { body: '<html>consent</html>' };
  } };
  const rows = await checkAccess(read, http);
  assert.equal(rows[0].observed.access, 'gone');
  assert.equal(rows[1].observed, null); assert.match(rows[1].error, /429/);
  assert.equal(rows[2].observed, null); assert.equal(rows[2].error, 'the page did not say');
});

test('applyAccess: saves levels, orders best first, rewrites only changed lines, keeps CRLF, respects qids', () => {
  const src = 'const READ = {\r\n  Q1: {"links":[{"kind":"full","url":"https://archive.org/details/a"},{"kind":"full","url":"https://b.test/","grade":2}]},\r\n  Q2: {"links":[{"kind":"full","url":"https://c.test/"}]},\r\n};\r\nconst CHANGELOG = [];';
  const rows = [{ q: 'Q1', kind: 'full', lang: 'en', part: '', url: 'https://archive.org/details/a', stored: 'open', observed: { access: 'print_disabled' } }];
  const { source, changed } = applyAccess(src, rows);
  assert.deepEqual(changed, ['Q1']);
  assert.deepEqual(readTable(source).Q1.links.map(l => l.url), ['https://b.test/', 'https://archive.org/details/a']);
  assert.equal(readTable(source).Q1.links[1].access, 'print_disabled');
  assert.ok(source.includes('  Q2: {"links":[{"kind":"full","url":"https://c.test/"}]},\r\n'));
  assert.deepEqual(applyAccess(src, rows, { qids: ['Q2'] }).changed, []);
});

test('publishedRead: drops gone links and emptied entries, stops on an unknown level', () => {
  const out = publishedRead({ Q1: { links: [{ kind: 'audio', url: 'x', access: 'gone' }] }, Q2: { links: [] }, Q3: { links: [{ kind: 'full', url: 'y', access: 'borrow' }] } });
  assert.deepEqual(Object.keys(out), ['Q2', 'Q3']);
  assert.throws(() => publishedRead({ Q4: { links: [{ kind: 'full', url: 'z', access: 'paid' }] } }), /unknown access "paid"/);
});
