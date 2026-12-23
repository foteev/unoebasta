# Search and review pipeline

The discovery CLI reads the versioned `awards.json`, `READ` table, previous `data/found/*.csv` files and `data/research/` registry. It does not need a live GitHub download of `coverage.csv` or a backend. Google Books requires an API key; the other providers work without one. The [search brief](search-brief.md) remains the authority for rights and manual verification. See [language versions and research notes](research.md) for aliases, potential sources and manual follow-ups.

## Collect candidates

For one command that plans follow-ups, continues discovery across four languages and preserves results, use `npm run search:continue`. Its default budget is 50 work/language targets in total. See [continue search](continue-search.md) for the complete assistant workflow, source priorities and the difference between automatic discovery and verified additions.

Install dependencies with `npm ci`, then run:

```sh
npm run search -- run --lang en --kind full --forms "short story,novelette" --limit 50
npm run search -- list
```

Providers: `worldswithoutend` (publisher excerpts and links to free copies), `google` (book previews, for short fiction also inside collections), `clarkesworld`, `escapepod`, `podcastle`, `pseudopod` (English publisher search pages), `archive` (books and magazine issues on archive.org that ISFDB lists for a story), `gutenberg` (official metadata CSV) and `librivox` (human recordings). Works without any link are searched first; `--no-link` searches only those. Narrow a run with `--providers gutenberg,librivox`, `--qid Q123,Q456`, `--lang es` or `--kind audio`. Use `--lead LEAD_ID` to run one automatic source task. Non-English searches use known translated titles and curated aliases. Missing titles create bibliography tasks without making provider requests or using the limit; these adapters do not discover translation titles.

### Google Books key

[Google requires an API key or OAuth identifier for public API data](https://developers.google.com/books/docs/v1/using#APIKey). Enable **Books API** in your Google Cloud project, create an API key and restrict its API access to Books API. Check the project's available request quota: a key identifies the project but does not bypass an exhausted or zero quota.

For Actions, add a repository secret named `GOOGLE_BOOKS_API_KEY` under **Settings → Secrets and variables → Actions → New repository secret**. The workflow reads it on its next run. Locally, provide the same environment variable through your shell or secret manager. Do not put its value in a command argument, CSV, source file or chat.

The CLI sends the key in the `x-goog-api-key` header only to the HTTPS Books API endpoint, rejects redirects for those requests and redacts reflected key values from responses and errors. URLs, artifacts and the static page contain no key. Without configuration, Google checks are marked `configuration_required` without making requests; other providers continue. Once configured, these checks retry automatically on the next run. Auth/quota failures remain `blocked`, never `not_found`.

A completed check is not repeated for the same work, language, format, provider and title/name variants until the source's `recheck_days` in `data/research/sources.json` have passed: 180 for the magazines, archive.org and Gutenberg, 90 for LibriVox and Worlds Without End, 30 for Google. An inconclusive check is repeated after 7 days. Completed checks do not consume the next batch's limit, so another run advances through the catalog. Errors and blocked requests are retried on the next invocation. `--refresh` repeats completed checks; successful HTTP responses still use their seven-day cache. Delete `.cache/search/http` to force fresh network requests. Historical `kind=none` rows remain research notes and never block a whole language; `--retry-searched` is retained as an alias for `--refresh`.

Requests are sequential, with a per-host queue, a 30-second timeout, up to two retries for network errors/429/5xx, exponential backoff and `Retry-After`. LibriVox requests are spaced by at least five seconds. Responses over 64 MiB are rejected. Local successful-response caching avoids repeat downloads of the Gutenberg catalog. State is atomically saved after each provider check, including failures; an interrupted in-flight request is repeated on resume. Keep one process per state file.

`.cache/` is ignored by Git. It may contain publisher HTML; never commit it. `state.json` holds candidates plus touched research records, without story bodies. Scoped checks, notes and decisions are also saved to `data/research/` (select another location with `--research-dir`). Commit those files to preserve results beyond cache expiry. Use `--state <path>` to resume a downloaded Actions artifact, and `npm run research -- import-state --file <path>` to merge its research history. Keep one writer per state/research directory.

## Verify and approve

Automatic discovery is deliberately conservative about title, author and language. It cannot prove that a story is complete, a translation is authorized or a preview includes the target story. Magazine pages with an unconfirmed author remain visibly marked. Matching uses exact normalized title variants and localized author names/initials, not title-only fuzzy similarity. All coauthors must match. Some real editions will therefore be missed. A page offering both text and audio can have separate review tasks; known links are scoped by language and format.

Open each candidate URL. Check the work and all authors, edition/language, complete text or human recording, access without login and rights. For a collection, locate the target story in the visible pages. An `archive` candidate names the book or issue, not the story: use "Search inside", note the first and last page, and for an open scan read the first and last lines. Google Books records include `country` and `viewability`; availability can differ elsewhere. Gutenberg and LibriVox rights require a manual check and normally use `t2us`, not worldwide public domain.

```sh
npm run search -- approve --id CANDIDATE_ID --kind full --tier t2 --words 6200 --pub "Magazine #100" --evidence "Opened publisher page; correct author, complete English story, no paywall"
npm run search -- reject --id OTHER_ID --evidence "Different author with the same title"
npm run search -- export --out data/found/2026-11-03.csv
```

Approval requires explicit kind, tier and evidence, plus an estimated word count for full text. Optional fields: `--title`, `--license`, `--pub`, `--part`, `--archive yes`. Each part must be approved separately. Export writes exactly the 15 columns from the brief, includes only approved links still absent from the catalog, and refuses to overwrite an existing file. Neither discovery nor export modifies the page.

`not_found` means no exact match in a named provider query, not that the work is unavailable everywhere. Whether a work was really searched is in the [search record](research.md#search-steps). Truncated/uncertain searches are `inconclusive`; HTTP errors and blocks are separate outcomes. Record new negative results with their exact search scope in the [research registry](research.md#plan-and-follow-up) or in the matching batch note. `kind=none` rows are historical inputs for registry seeding. The findings submission validator rejects them in new CSVs.

## Import and publish

**Merging a findings PR does not change the site.** It only adds `data/found/<stem>.csv` and a note. The page reads the catalog (`src/index.html`, `data/awards.json`), so the counters on the front page (works with a link, without, full text, audio) stay the same until a maintainer imports the file and merges the result. Do this after every merged findings PR:

```sh
npm ci                                  # once per checkout
npm run import:pending                  # lists the files in data/found/ that data/imported-found.json does not have yet
npm run import:pending -- --write       # imports them, records them in data/imported-found.json, reruns coverage
npm run access -- --write               # labels loans, print-disabled and paid copies; orders links best first
npm run check:secrets
npm run build
npm test
```

`--write` ends with `Before: …` and `After: …` lines (works, with a link, no link yet, full text, audio); the same figures as the front page. Copy them into the PR body. Commit `src/index.html`, `data/awards.json`, `data/coverage.csv` and `data/imported-found.json` on a branch `import/<date>-<stem>` and open a PR; Pages deploys when it is merged into `main`. A file that fails validation (for example a source excluded in `data/source-reviews.json`) is reported, stays out of `data/imported-found.json` and makes the command exit with 1; fix or drop its rows in a reviewed PR first. Files imported before the list existed are in it from the start.

To import a single file by hand, or to re-run one that is already listed:

```sh
node scripts/merge-found.mjs data/found/2026-11-03.csv
npm run coverage        # also prints the totals
```

The importer validates the whole CSV before writing. It adds links to existing works, preserves their previous sources, handles each language/kind independently and requires consecutive multipart sets. Every distinct reviewed site is retained for each language/kind. Known-permission sources are ordered before unverified external sources within a new batch; publisher preference affects ordering, never eligibility. Alternative copies do not add together their word counts; only numbered parts of the chosen text source are summed. New links on existing works carry their own `added` timestamp; the work keeps its original date so News announces the new recording or text link. Duplicate links are ignored; a second identical import does not change timestamps. Wayback requires `--archive` (also `npm run import:pending -- --write --archive`). Submit the reviewed CSV and resulting catalog changes in a PR; Pages deploys when merged into `main`.

## Source access

A working link is not always a link a reader can open. `npm run access` checks who can open each text and recording in `READ` and orders each work's links from best to worst. The levels, best first, are in `CATALOG_ACCESS` in [`src/components/catalog.mjs`](../src/components/catalog.mjs):

| Level | Meaning | Reader sees |
|---|---|---|
| `open` (no field) | Free, no account | the link |
| `borrow` | Internet Archive lending library or a participating public library: a free account or an eligible library card and an available copy | "Free loan with an account" |
| `print_disabled` | Internet Archive item for readers with a print disability only | "Only for readers with a print disability" |
| `subscription` | A paid plan (Everand, Scribd books and audiobooks, unless a reader's check says otherwise) | "Paid subscription" |
| `gone` | Removed or blocked at the source | nothing: the build leaves it out |

How each site is checked:

- **Internet Archive** (`archive.org/details|download|stream|embed/<id>`): the item metadata API. An empty answer (`{}`) means no such item; any other answer without `metadata` goes to "To check by hand". `access-restricted-item` with the `inlibrary` collection is `borrow`; without it, the `printdisabled` collection is `print_disabled`. To re-check this rule, compare it with `is_lendable` from the loan API (`https://archive.org/services/loans/loan/?action=availability&identifier=<id>`). They agreed for all 73 restricted catalog items when the rule was written (2026-12-10). Wayback copies are not items and are not checked here.
- **YouTube**: the watch page's `playabilityStatus`. `ERROR` is `gone`. Login, age and region screens are left for a person. oEmbed is not used: it also refuses videos whose owner turned off embedding.
- **knigavuhe**: `class="book_blocked"` (rights holder's request) is `gone`; a page with the player is `open`.
- **Everand, Scribd `/book/` and `/audiobook/`**: `subscription` by address. Scribd `/document/` uploads have a guest view and are not ruled.
- **A reader's check beats the address rule.** When `data/source-reviews.json` has an entry for the address with an `access` field (`"access": "open"`), that level is used. An entry with `scope_confirmed` and no `access` keeps the saved level and puts the link under "To check by hand".
- **Other sites** are not probed. An explicit source review sets the access level, including verified participating-library loans. [`check-links.mjs`](../scripts/check-links.mjs) still checks that they answer.

A probe that cannot tell (a timeout, a bot check, an unknown page) changes nothing and lists the link under "To check by hand". A 404 or 410 is `gone`.

```sh
npm run access                    # report only
npm run access -- --write         # save the levels in src/index.html and reorder links best first
npm run access -- --qid Q123,Q456 # check, and with --write change, these works only
npm run access -- --fresh         # ignore answers cached in the last 20 hours
```

`--write` rewrites only the works whose levels or order change. Order is access first, then mirror grade, then archive copies (archive.org and Wayback) last. So an archive copy follows every ordinary source of the same access level, a grade-2 mirror follows an archive copy, and an open copy of any kind comes before a loan. The sources panel and the public work pages list every copy in that order, with the label of each closed one.

A free source is an open copy or a loan (`catalogUsable`). A `print_disabled` or `subscription` copy is listed and labelled, but it is not a free source. The Read button and the Listen options open only free sources. The ▶ free-text mark, the Full text and Audio filters, the language chips, the "Free to read" search group, Home picks, other-language picks, the front-page counters and `coverage.csv` count only free sources. The work's tier badge ("Free online at the publisher") is not shown when every text is closed. The importer also ignores a closed copy when it decides whether a new free text sets the work's tier, words and licence.

A `gone` link stays in `src/index.html` until a maintainer replaces or removes it. The build, the public pages and `coverage.csv` leave it out (`publishedRead` in `scripts/lib/catalog.mjs`). A work left with no link loses its entry, so it reads like any work without a source. An `access` value outside `CATALOG_ACCESS` stops the build.

The report ends with "No usable source": each language and kind whose every link is closed to most readers. The search pipeline treats these as missing (`print_disabled`, `subscription` and `gone` links do not set `availability`, the same rule as `coverage.csv`), so `npm run search:continue` looks for a better source there. Their addresses still count as known, so a candidate with the same URL is not proposed again.

The weekly **Links** workflow runs `check-access.mjs --check` as its `access` job. The job fails when the catalog differs from what the sources say. Run `npm run access -- --write` locally, review the diff, and commit it with a PR.

## GitHub Actions

Run **Search candidates** manually in Actions. It restores the previous search cache/checkpoint when available, builds a source plan and uploads `search-review-<run id>` with `state.json`, `plan.json`, `report.json` and all four research registry files, even when some providers fail. The plan includes manual source tasks; only the selected automatic providers execute. Download it, import its state into the current registry, then use `--state <downloaded state.json>` with `list`, `approve` and `export`. Commit the merged research changes through a PR. Cache availability is best effort; artifacts expire after 30 days. The workflow has read-only repository permissions and never imports or publishes candidates automatically. Existing Links, CI and Pages workflows keep their separate roles.

## Reviewed external sources

A matching external full/audio link can be approved with `--tier external`. The importer stores `rights=unknown` and a coarse verification label (`metadata` for audio, `page` for full text), along with evidence and check date. Keep actual playback observations and limits in the evidence. Use the [search brief](search-brief.md#search-and-verify-each-work) for review criteria. Do not use `t2` or a CC license for an upload without supporting provenance. The work can retain a publisher text while its new audio has a different source status. The work card shows all recordings and their languages, and Listen prioritizes the saved reading-language order. See [the supervised audio workflow](audio-search.md).
