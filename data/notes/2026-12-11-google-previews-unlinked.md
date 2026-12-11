# Google Books previews for works with no link (2026-12-11)

Scope: the 118 works still without a link. `npm run search:continue` with `GOOGLE_BOOKS_API_KEY` set, all four languages, limit 472: 189 checks, 31 Google candidates for these works (27 EN, 3 ES, 1 RU). 283 targets still need a translated title.

## Verification

- Books API (`volumes/{id}`): title, authors, language, publisher, date, page count, ISBN, viewability (`PARTIAL`, country PL) and `embeddable`.
- Each volume opened once as a guest in Chromium (en-US): a preview viewer, no "No preview available" notice. On two volumes the banner "This is a preview. The total pages displayed will be limited." and the front matter were seen. Narrative pages were not read one by one.
- Google then showed a robot check on the in-book search, so automated browsing stopped. The search inside collections did not run.

## Approved (fragment, tier `frag`, 23 links)

Previews of the work's own volume: 17 English novels (Trail of Lightning, Witchmark, Ninefox Gambit, The Sudden Appearance of Hope, The Chimes, Alif the Unseen, Boneshaker, Singularity's Ring, Soldier of Sidon, Tooth and Claw, Declare, Galveston, Alvin Journeyman, Moving Mars, China Mountain Zhang, Stations of the Tide, Only Begotten Daughter); standalone *Illyria* (144 pp.) and *Voluntary Committal* (32 pp.); *The Summer Isles* — the 2005 novel expanded from the award-winning novella, marked as such; Spanish *Soldado de Sidón*, *Garras y colmillos*, *Pequeño, grande*.

Availability depends on country.

## Reader check (not imported)

1. Q4631472 *2312*: volume `ZlidDAAAQBAJ` reports language `en` but its ISBN 9786155442391 belongs to Agave (Hungary). Question: is the preview the English text or the Hungarian translation?
2. Collections, story pages not confirmed inside the preview: Q134973435 *Thirteen Phantasms* (`IcxmEQAAQBAJ`, 304 pp.), Q131199804 *The Woman Who Loved the Moon* (`QMIqAwAAQBAJ`, 198 pp.), Q29994378 *Pretty Monsters* (`yaWgJk0W-P4C`), Q17182684 *Magic for Beginners* (`pI-jAgAAQBAJ`), Q6494681 *Last Summer at Mars Hill* (`Y-yxEQAAQBAJ`), Q27976097 *The Spacetime Pool* (`_liIEAAAQBAJ`, 120 pp., opens with the title novella per the publisher). Question: does the preview show the opening pages of the target story?
3. Q7824257 Russian preview «Клык и коготь» (`wJPcDwAAQBAJ`): left pending; the Russian full text is linked in the same batch.
