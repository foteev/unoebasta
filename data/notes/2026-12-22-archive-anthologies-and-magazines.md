# Anthologies and magazine issues on archive.org (2026-12-22)

Scope: the 48 works still without a link after `2026-12-22-author-sites-and-excerpts.md`. 30 of them now have a full text; 18 remain.

## Method

Almost all of these are short fiction. Nobody uploads them under their own title, so title searches fail. The container has to be searched:

1. The ISFDB title page lists every book and magazine issue that printed the work. isfdb.org refuses scripts; the mirror https://isfdb.stoecker.eu/cgi-bin/title.cgi?ID answers.
2. archive.org was asked for each of those books (title, plus editor or year) and issues (magazine, year, month), and for contents lists that name the title next to the author.
3. Open items: the scan's text was read, first and last lines included, and the words counted.
4. Loans: the guest reader's "search inside" showed the pages that carry the story, or the contents list its first page. The pages were not borrowed. Word counts are estimated from the page range.

The automatic source `archive` now does steps 1 and 2 (`npm run search:continue -- --providers archive`).

## Found

34 links for 30 works: 21 open items, 13 loans. The CSV files have the pages of each (this stem and `2026-12-22-fsf-bundle-issues.csv`). Uploads of magazine scans have no known permission and are marked `external`, like the scans already in the catalog.

Same title, other work: *Creature* is Carol Emshwiller's (F&SF, October-November 2001), *The Missing Man* is the 1971 novella, *Weyr Search* the 1967 novella and *Under the Crust* the title novella, not the collection.

## Two issues from a bundle

Both issues are in the bundle `magazine-of-fantasy-science-fiction-1951-2008`. The guest reader opens them at the story. The pages are stamped "Licensed to UNZ.org, electronic reproduction prohibited". The owner accepted the links on 2026-12-22: the site only links and copies nothing.

- Q19588500 *Bronte's Egg*, Richard Chwedyk, F&SF, August 2002, pp. 54-111, about 21,000 words: https://archive.org/details/magazine-of-fantasy-science-fiction-1951-2008/2000-2008/2002/Magazine%20of%20Fantasy%20%26%20Science%20Fiction%20v103n02%20%282002-08%29%20%28unz.org%29/page/54
- Q105686078 *If Angels Fight*, Richard Bowes, F&SF, February 2008, pp. 131-160, about 11,800 words: https://archive.org/details/magazine-of-fantasy-science-fiction-1951-2008/2000-2008/2008/Magazine%20of%20Fantasy%20%26%20Science%20Fiction%20v114n02%20%282008-02%29%20%28unz.org%29/page/131

## Not on archive.org as an open item or a loan

- Only for readers with a print disability: Q7968605 *War for the Oaks*; matching volumes for Q134973377 *The Lodger* and Q134973380 *The Somewhere Doors*.
- Nothing: Q134694537 *The Dragonfly Gambit*, T3483820 *Raptor*, Q134973499 *Silk and Cotton and Linen and Blood*, Q131462030 *Linghun*, Q134888016 *Pomegranates*, Q131169673 *The Space-Time Painter*, Q125919141 *Incident at Bear Creek Lodge*, Q134973486 *Read After Burning*, Q98960273 *The Hermit of Houston*, Q130944314 *The Unlicensed Magician*, Q134973476 *Do You Like to Look at Monsters?*, Q131461800 *A Crowd of Bone*, T102233 *The Library*, Q20875896 *Towing Jehovah* (one Asimov's issue has a review of it), Q134973411 *A Midsummer Night's Dream*.

Next: for these, the steps still open are in `npm run research -- steps`.
