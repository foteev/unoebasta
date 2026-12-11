// Checks who can open each text and recording in the catalog and orders each work's links from best to worst.
// Levels, best first: open, borrow, print_disabled, subscription, gone (see CATALOG_ACCESS in src/components/catalog.mjs).
//   node scripts/check-access.mjs              report only
//   node scripts/check-access.mjs --write      save the observed levels and the order in src/index.html
//   node scripts/check-access.mjs --check      exit 1 when the catalog differs from what the sources say (CI)
// Options: --qid Q1,Q2 limits the run; --fresh ignores answers cached in the last 20 hours.
// Runs weekly in .github/workflows/links.yml next to check-links.mjs.
import { readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readTable } from './lib/catalog.mjs';
import { CachedHttp } from './lib/http.mjs';
import { accessChanges, accessReport, applyAccess, checkAccess } from './lib/source-access.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = name => args.includes(name);
const option = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const known = new Set(['--write', '--check', '--fresh', '--qid']);
const unknown = args.filter((a, i) => a.startsWith('--') && !known.has(a) && args[i - 1] !== '--qid');
if (unknown.length) { console.error(`Unknown option: ${unknown.join(' ')}`); process.exit(2); }

const indexPath = join(root, 'src', 'index.html');
const source = readFileSync(indexPath, 'utf8');
const read = readTable(source);
const qids = option('--qid')?.split(',').map(q => q.trim()).filter(Boolean) || null;
// A dry run and the --write run after it read the same answers.
const http = new CachedHttp({ dir: join(root, '.cache', 'access', 'http'), ttl: flag('--fresh') ? 0 : 20 * 3600000, delay: 500 });

const rows = await checkAccess(read, http, { qids });
const md = accessReport(rows, qids ? Object.fromEntries(Object.entries(read).filter(([q]) => qids.includes(q))) : read);
console.log(md);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + '\n');

const changes = accessChanges(rows);
if (flag('--write')) {
  const result = applyAccess(source, rows, { qids });
  if (result.changed.length) writeFileSync(indexPath, result.source);
  console.log(`\nWrote ${changes.length} access changes; reordered or updated ${result.changed.length} works in src/index.html.`);
} else if (flag('--check') && changes.length) {
  console.log('\nThe catalog differs from the sources. Run `npm run access -- --write` and review the diff.');
  process.exit(1);
}
