# Russian audio for works with no link (2026-12-10)

Scope: the 135 works that had no free text, excerpt or recording in any language (`data/coverage.csv`, after `npm run access` stopped counting print-disabled and paid copies). The owner asked not to use the Internet Archive, so no archive.org or Wayback source was searched or added.

## Method

1. `npm run search:continue` for EN, PL, RU and ES on the 135 QIDs. English: 610 checks on Clarkesworld, Escape Pod, PodCastle and PseudoPod; PL/RU/ES: Google Books only, which needs `GOOGLE_BOOKS_API_KEY` (not set), and 113–121 works per language have no known translated title.
2. Russian titles from the FantLab API (the `fantlab` id in `data/awards.json`); 52 works have no Russian title there.
3. akniga.org and knigavuhe.org search by Russian title and author surname; each result page opened; title, author, narrator, duration and the absence of a block or subscription notice checked. For knigavuhe, the first track was requested directly (HTTP 206 audio/mpeg). For akniga, player metadata only.
4. Plot descriptions on the pages compared with the works (for example, *Ship of Shadows*: the blind Spar in the zero-gravity bar; *giANTS*: page shows the original title giANTS and Hugo 1980).

## Added (17 works, 26 links)

| QID | Work | Russian title | knigavuhe | akniga |
|---|---|---|---|---|
| Q7991415 | What We Found | Обнаружено нами | — | 1:16, Головин |
| Q45122521 | The Thing About Cassandra | Кое-что о Кассандре | — | 0:45, Головин |
| Q134973470 | Fossil-Figures | Окаменелости | 38:52 | 0:38 |
| Q534975 | Cryptonomicon | Криптономикон | — | 43:21, Князев |
| Q134733540 | The Physiognomy | Физиогномика | 7:44:07 | 7:44 |
| Q131308059 | Gone | Пропали | 36:03 | 0:33 |
| Q944991 | The Prestige | Престиж | — | 11:16 |
| Q5547948 | Georgia on My Mind | Мыслями в Джорджии | 1:32:17 | 1:36 |
| Q3202561 | The Golden | Золотая кровь | 8:00:39 | 8:01 |
| Q29917969 | Death in Bangkok | Смерть в Бангкоке | 1:55:09 | 1:55 |
| Q60788562 | Ripples in the Dirac Sea | Рябь на море Дирака | 38:54 | 0:39 |
| Q489581 | Song of Kali | Песнь Кали | blocked (rights holder) | 8:37 |
| Q7730855 | The Dragon Waiting | Дракон не дремлет | — | 14:12 |
| Q131200239 | Beyond Any Measure | Сверх всякой меры | 2:29:04 | 2:29 |
| Q27566273 | giANTS | Витраж с двойной спиралью ДНК | — | 0:46 |
| Q27945493 | Ship of Shadows | Корабль призраков | 2:04:58 | 2:05 |
| Q26849055 | The Planners | Планировщики | — | 0:41 |

None was listened through. Permission is unknown for all (tier `external`).

## Rejected candidates (automatic English search)

- PodCastle 126 "Creature": by Ramsey Shehadeh, not Carol Emshwiller.
- Clarkesworld "Giants" (text and audio): by Peter Watts, not Edward Bryant.
- Escape Pod 929 "The Library": by N. B. Andersen, not Zoran Živković.

## Leads, not added

- *Missile Gap* (Stross): Subterranean Press once posted it free; the page now returns 404. Other copies are reposts of unknown standing.
- *Ripples in the Dirac Sea*: diracsea.net no longer answers.
- *Incident at Bear Creek Lodge*: author's own YouTube reading of an excerpt (https://www.youtube.com/watch?v=TN0I8SAfHec); excerpt, not the story.
- *Read After Burning*: Penguin Random House "Ideas & Action" podcast bonus episode, about 11 minutes; excerpt.
- *Magic for Beginners*: the Small Beer Press CC edition was withdrawn in 2013 and never included the title story.
- Spanish and Polish titles from ISFDB (14 ES, 4 PL) found only bibliography pages and unofficial flipbooks.
