# Continue search

**Chat instruction:** `continue search` (or `продолжай поиск`). It asks for one complete research batch from the current repository state, without stopping for routine decisions. A number or a filter can narrow it: `continue search: 10 works`, `continue search: Polish and Spanish first`.

This is a workflow for an assistant, not a slash command or a scheduled job. The command below does the automatic part. The assistant does the rest: targeted web searches, checking pages, notes and import.

## The rule that matters most

**A work is "not found" only when every search step has a recent record.** Until then it is "not searched yet", and the report must say so.

On 2026-12-22 a batch reported 57 of 59 works as not found. Only 14 of the 59 had been searched on the web. A second look the same day found readable sources for 39 of the 57, with these methods:

| Method | Works |
| --- | --- |
| Anthologies and magazine issues on archive.org, named by ISFDB | 30 |
| Publisher and excerpt pages | 6 |
| Author's own site, saved in the Wayback Machine | 2 |
| Worlds Without End | 1 |

The four magazine sites had been asked 574 times for the same works and had none of them.

## One batch

Take **10 works** unless the request says otherwise. Finish each one: a link found, or every step recorded. Ten finished works are worth more than fifty started ones.

1. **Pick the works.** The command lists the works without any link, least searched first, with the steps still to do:

   ```sh
   npm run research -- steps --limit 10
   ```

   When that list is empty or fully searched, go on to missing languages and formats (`data/coverage.csv`). Start with English short fiction that has no full text.

2. **Read what is known** about each work: its leads (`npm run research -- list --qid Q123`) and any note that names it (`git grep -n Q123 -- data/notes`). Follow open leads first.

3. **Run the automatic sources** for the same works, then review the candidates ([how to verify and approve](search-pipeline.md#verify-and-approve)):

   ```sh
   npm run search:continue -- --lang en --qid Q123,Q456 --limit 10
   npm run search -- list
   ```

4. **Do the steps in this order.** The first ones give the best sources, the last one the most.

   | Step | What to do |
   | --- | --- |
   | `web` | Two or more plain web searches: title + author + "read an excerpt"; title + author + "read online". Open every promising result. |
   | `excerpt` | Publisher page, Worlds Without End, CrimeReads, Bookreporter, BingeBooks, Reactor, Baen chapter pages, CBC Books, Barnes & Noble, the Everand book page. |
   | `author` | The author's own site and its list of free stories. If the page is gone, open the same address in the Wayback Machine. |
   | `collection` | For short fiction, list the books that contain it (ISFDB, FantLab) and open the sample of each. For a novel, look for omnibus editions. |
   | `ru` | Title on FantLab, then Flibusta, also as a section of an anthology; then akniga and knigavuhe. See [the method](#russian-anthologies). |
   | `pl` | Title on encyklopediafantastyki.pl, then publisher and shop samples. |
   | `es` | Title on Lecturalia or La Tercera Fundación, then publisher samples and lecturia.org. |
   | `audio` | YouTube, podcasts, the magazine's own episodes. See [audio search](audio-search.md). |
   | `archive` | Books and magazine issues on archive.org. See [the method](#books-and-magazine-issues-on-archiveorg). |

   A good source in one step does not finish the work if the other languages are empty, but the work leaves the "no link" list.

5. **Record each step when you finish it**, with the exact searches and addresses, separated by ` | `:

   ```sh
   npm run research -- step --qid Q123 --step web --result nothing --tried "Title Author read an excerpt | Title Author read online" --evidence "Results were shop pages and reviews; the publisher page has a blurb only"
   ```

   `--result` is `found`, `lead`, `nothing` or `blocked`. A blocked step is not done. A record counts for 180 days. Never record a step you did not do.

6. **Save every title and name you learn**, even when no text was found. A title that stays in a note is invisible to the next search:

   ```sh
   npm run research -- alias --type titles --qid Q123 --lang ru --value "Published title" --origin "https://fantlab.ru/work123"
   ```

7. **Write the findings CSV and the note** ([format](search-brief.md#deliver-exactly-these-files)). The note names every work of the batch, also the ones without a result.

8. **Import and check** within the session's authorization ([steps](search-pipeline.md#import-and-publish)). Commit or push only when the owner asks.

9. **Report:**
   - works finished, works started but not finished, works not touched;
   - new links by language and format, and the new totals;
   - titles and names saved;
   - leads, each with its address;
   - reader checks, only for doubtful items, each with the exact question;
   - what was blocked.

   Do not count search requests as progress.

## Owner's decisions

- **Archive copies are always accepted, below better sources** (2026-12-22). This covers archive.org items and Wayback copies. The site puts them after every other source of the same access level. An item that only readers with a print disability can open is not a free source: keep it as a lead.
- **Free loans from participating public libraries are accepted** (2026-12-23). Verify the ebook or audiobook edition and the exact work in its contents. Record the library card requirement, the evidence for the contents, and the limits of the guest check. Use the `borrow` access level and name the card requirement in the source label.
- **A reader's check beats a general rule.** An address rule (for example "Everand is paid") must not remove a copy that a person opened. Record the person's result in `data/source-reviews.json` ([how](search-pipeline.md#source-access)).
- **Fan and community copies are accepted** as `external`, with permission unknown. A stamp or notice that forbids copying does not block the link: unoebasta copies nothing, it only links (2026-12-22). Quote the notice in the evidence.
- **WIRED is excluded.**

## Books and magazine issues on archive.org

Most works without a link are short fiction. Nobody uploads a story under its own title, so search for what contains it.

1. Open the ISFDB title page: `https://isfdb.stoecker.eu/cgi-bin/title.cgi?ID`. The ID is in `data/awards.json`, and for a work `T123` it is 123. The main site isfdb.org refuses scripts; this mirror answers.
2. The automatic source `archive` asks archive.org for up to 10 of the listed books and issues. Do the rest by hand, and also look for:
   - seasonal and small-press issues (*Whispers*, *Fantasy Tales*);
   - a bundle that holds many issues of one magazine in one item;
   - other printings of the same anthology (British title, book club, paperback).
3. Open the item as a guest and use "Search inside" with the title: `https://archive.org/details/ID?q="Title"`. Running heads show the first and last page.
4. For an open scan, read the first and the last lines. Check that the next page starts another piece. Count the words.
5. For a loan ("Log In and Borrow"), note the pages. Do not borrow the book to check it. Estimate the words from the pages and say so in the evidence.
6. Match the author and the form. *Creature*, *Echo* and *The Library* are also titles by other people, and a novella may share its title with a later novel or with the whole collection.

## Russian anthologies

1. FantLab `https://api.fantlab.ru/work/ID/extended` lists the Russian titles and the books that contain them. If the catalog has no FantLab ID, search `https://api.fantlab.ru/search-works` with the author's surname and the English title.
2. Look for each book on Flibusta by its exact title. Write "ё" as "е" and leave out bracketed tags such as "[сборник litres]".
3. Open the reading page and split it at its section anchors (`#tN`). A section counts only when its heading is the story's Russian title.
4. A title that is only a number (*2312*) needs its own search.

## The automatic command

```sh
npm run search:continue                                   # all languages, 50 work/language targets
npm run search:continue -- --no-link --lang en --limit 20 # only works without any link
npm run search:continue -- --lang es --kind fragment --limit 20
npm run search:continue -- --lang en --kind full --providers archive --limit 30
npm run search:continue -- --lang en --providers gutenberg,librivox --qid Q123,Q456 --limit 10
```

Default sources, in this order: `worldswithoutend`, `google`, `clarkesworld`, `escapepod`, `podcastle`, `pseudopod`, `archive`. `gutenberg` and `librivox` are for older works and run only when named. Google needs `GOOGLE_BOOKS_API_KEY` in the environment; without it the other sources still run. The key is never read from a command argument or written to a report.

- Works without any link come first.
- A work with no known title in a language becomes a title task. It does not use the limit. Resolve those tasks from FantLab, ISFDB, Lecturalia or a publisher; never invent a title.
- A finished check is not repeated until its source's interval has passed: 180 days for the magazines, archive.org and Gutenberg, 90 for LibriVox and Worlds Without End, 30 for Google. An inconclusive check is repeated after 7 days, a failed one on the next run. `--refresh` repeats everything.
- An address that a reviewer rejected is not offered again.
- An error pauses only that source for the run and gives the status `completed_with_issues`.

**A negative result here means "not in this source under this title", nothing more.** Of all links in the catalog's findings, 7.5% came from sites that the automatic search covered before `worldswithoutend` and `archive` were added.

It writes:

- `.cache/search/state.json`: candidates, decisions and checkpoint;
- `.cache/search/report.json`: counts, paused sources, pending candidates;
- `.cache/search/plan.json`: automatic and manual follow-up tasks;
- `data/research/`: aliases, leads and checks, ready to commit.

Run only one command that writes the registry at a time. `research -- steps` and `research -- step` use their own file and are safe during a search. Up to three sources are asked at once for each work, and requests to one host stay in a queue (`--concurrency 1` to `4`). Ctrl-C saves an `interrupted` report; run the command again to resume.

In GitHub Actions, run **Search candidates** with `lang=all`, or:

```sh
gh workflow run search.yml --ref main -f lang=all -f limit=50
```

Actions restores the checkpoint when available and uploads the report, plan and registry. Import the artifact before review ([how](research.md#migration-and-actions-results)). The workflow has read-only permissions and never publishes a link.
