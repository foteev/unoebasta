// The search record of each work: which steps were tried, with what, and what came of them.
// "Not found" is allowed only when every step has a recent record; see docs/continue-search.md.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { replaceFile } from './http.mjs';
import { LANGUAGES, publicUrl, withoutLink } from './research.mjs';

const DAY = 86400000;
export const STEP_MAX_AGE = 180 * DAY;
// In working order: the places that gave the most links first, archives last.
export const SEARCH_STEPS = [
  { id: 'web', min: 2, name: 'Plain web search', how: 'Two or more searches: title + author + "read an excerpt"; title + author + "read online". Open every promising result.' },
  { id: 'excerpt', min: 1, name: 'Publisher and excerpt pages', how: 'Publisher page, Worlds Without End, CrimeReads, Bookreporter, BingeBooks, Reactor, Baen chapters, CBC Books, Barnes & Noble, Everand book page.' },
  { id: 'author', min: 1, name: "Author's own site", how: 'Free stories on the author\'s site; if the page is gone, the same address in the Wayback Machine.' },
  { id: 'collection', min: 1, name: 'Collections and anthologies', how: 'List the books that contain the work (ISFDB, FantLab), then open the sample of each and find the work itself. For a novel: omnibus editions.' },
  { id: 'ru', min: 1, name: 'Russian', how: 'Title on FantLab, then Flibusta (also as a section of an anthology), akniga and knigavuhe.' },
  { id: 'pl', min: 1, name: 'Polish', how: 'Title on encyklopediafantastyki.pl, then publisher and shop samples.' },
  { id: 'es', min: 1, name: 'Spanish', how: 'Title on Lecturalia or La Tercera Fundación, then publisher samples and lecturia.org.' },
  { id: 'audio', min: 1, name: 'Audio', how: 'YouTube, podcasts and the magazine\'s own episodes.' },
  { id: 'archive', min: 1, name: 'Archives', how: 'The automatic `archive` source asks archive.org for each book and magazine issue ISFDB lists. Also look for issues it cannot see: seasonal issues, bundles of a whole magazine. Accepted, and listed below better sources.' },
];
export const STEP_RESULTS = ['found', 'lead', 'nothing', 'blocked'];
const stepOf = id => SEARCH_STEPS.find(s => s.id === id);
const isUrl = s => /^https?:\/\//i.test(s);

export function validateStep(r) {
  const fail = message => { throw new Error(`${r.qid || 'step'}: ${message}`); };
  if (!/^[QT][1-9]\d*$/.test(r.qid || '')) fail('invalid work ID');
  if (!stepOf(r.step)) fail(`unknown step "${r.step}"; use ${SEARCH_STEPS.map(s => s.id).join(', ')}`);
  if (!STEP_RESULTS.includes(r.result)) fail(`result must be ${STEP_RESULTS.join(', ')}`);
  if (!Array.isArray(r.tried) || !r.tried.length || r.tried.some(t => typeof t !== 'string' || t.trim().length < 3)) fail('list the exact searches or addresses that were tried');
  r.tried.filter(isUrl).forEach(publicUrl);
  if (typeof r.evidence !== 'string' || r.evidence.trim().length < 20) fail('say what was seen, in at least 20 characters');
  if (typeof r.checked_at !== 'string' || !/Z$/.test(r.checked_at) || !Number.isFinite(Date.parse(r.checked_at))) fail('UTC checked_at required');
  return r;
}
export function loadSteps(path) {
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8').split('\n').filter(s => s.trim()).map((s, i) => {
    let r; try { r = JSON.parse(s); } catch { throw new Error(`${path}:${i + 1}: invalid JSON`); }
    return validateStep(r);
  });
}
export function saveSteps(path, steps) {
  steps.forEach(validateStep);
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, steps.map(s => JSON.stringify(s)).join('\n') + (steps.length ? '\n' : '')); replaceFile(temp, path);
}
export function addStep(steps, { qid, step, result, tried, evidence, checked_at = new Date().toISOString() }) {
  const record = validateStep({ qid, step, result, tried: [...new Set((tried || []).map(t => t.trim()).filter(Boolean))], evidence: evidence?.trim(), checked_at });
  steps.push(record); return record;
}

// A step is done when its recent records hold enough distinct searches and the last one was not blocked.
export function workProgress(qid, steps, now = new Date().toISOString(), maxAge = STEP_MAX_AGE) {
  const own = steps.filter(s => s.qid === qid && Date.parse(now) - Date.parse(s.checked_at) < maxAge);
  const list = SEARCH_STEPS.map(({ id, min }) => {
    const records = own.filter(s => s.step === id).sort((a, b) => Date.parse(a.checked_at) - Date.parse(b.checked_at));
    const tried = new Set(records.filter(r => r.result !== 'blocked').flatMap(r => r.tried)).size, last = records.at(-1);
    return { id, tried, result: last?.result || '', done: tried >= min && last?.result !== 'blocked' };
  });
  const done = list.filter(s => s.done).map(s => s.id), next = list.filter(s => !s.done).map(s => s.id);
  return { qid, done, next, started: list.some(s => s.result), leads: list.filter(s => s.result === 'lead').map(s => s.id), complete: !next.length };
}
// Works to search, least searched first. By default only works without any link.
export function searchProgress(works, steps, { qids = [], now, maxAge } = {}) {
  const chosen = works.filter(w => qids.length ? qids.includes(w.qid) : withoutLink(w));
  const rows = chosen.map(w => ({ ...workProgress(w.qid, steps, now, maxAge), title: w.title, authors: w.authors, form: w.form, latest: w.latest,
    known_titles: Object.fromEntries(LANGUAGES.filter(l => l !== 'en' && w.titles?.[l]).map(l => [l, w.titles[l]])) }))
    .sort((a, b) => a.done.length - b.done.length || (b.latest || 0) - (a.latest || 0));
  return { works: rows, total: rows.length, complete: rows.filter(r => r.complete).length, partly: rows.filter(r => r.started && !r.complete).length, untouched: rows.filter(r => !r.started).length };
}
