## 17. Tests this part owes

*From Sol's review (30 November 2026), its point 10.* Schema validity is not enough: each of these compares what the book holds, what is computed from it, and what each reader actually receives (the narrator, the preparer, each player). Part 7 makes them executable; `design/zero-spec/check_spec.py` already carries the schema-level half of each, broken cases included.

| # | The case | What must hold |
|---|---|---|
| B1 | **A typed correction.** Replay one book with and without a correction that enters a missed bond with its own day | The bond falls due on its day; everything read from order sees it entered late; no prose is read to make it |
| B2 | **A whisper with the wrong class.** A batch with a patent whisper, or a close one to another player | The writer refuses the batch, and nothing in it is written |
| B3 | **A quoted answer and a turn.** An ask answered only in the player's quoted words, then a season's turn | The preparer reads the speech entry, and the ask is answered: no approach is drawn for it. Nothing of his declaration reaches the preparer |
| B4 | **Drunk and within call.** A drunk man asleep in the next room at a quarrel | His audience carries both marks; proof counts him for a cry only; his page marks the passage *within call* and *drunk* |
| B5 | **A crowd, and a man named later.** A blow in the Steltz before *the Steltz's drinkers*; a drinker named the next day | No crowd counts at law; the drinker is in no audience before his naming |
| B6 | **The summer knocking under each truth.** Ground only; Roder's hand; Hans returned; a deceiver | Every reader's projection compared: the narrator holds the history and never the truth; nothing a model receives differs between the unseen truths before a showing (section 11's envelope comparison) |
| B7 | **A future dated entry.** A person appears in play before the day of his planned betrayal | Nothing of the plan reaches the narrator, a page, a packet or the seed before its day |
| B8 | **A ruling's second use.** A price for a kind ruled once, then the same kind asked for again | The second `ask` returns the ruled price from its typed fields, never by reading its words |
| B9 | **Speech the preparer reads, and a man who never heard it.** Lienhart tells Veit a plan in quoted words, apart; at the turn the preparer reads it | No want, dated entry or move the preparer writes for Gerbott rests on it, since no word of it reached him; registration refuses one that cites it |
| B10 | **A correction to unseen state.** The steward corrects an entry that cites a blind one; and a correction citing two players' close entries | The first is blind and carries its salt, and changes no model's projection; the second is sealed, and neither player receives it |
| B11 | **Speech before the first call.** Lienhart says a price low to Kirchner, apart, at a table with Veit; the book and every page are read between the said entry and the narrator's first call, and again after it | Before: the words are in the said entry only, and no page, packet, search, reach or preparer reading holds them. After: placed `speech: {to: [Kirchner]}` on the first call, the span heads its batch, and only Kirchner's and Lienhart's pages hold it; a second placement is refused `speech-settled`. *Restated approved with Part 5 (its A30):* a first call with no placement is refused `speech-unplaced` |
| B12 | **A refusal and the same call mended.** An `enter` refused `no-price`, then the price asked, then the same `enter`; a post refused for a gift whisper without its return, then a post that stands | The second `enter` is judged afresh and stands; the refused post is in the book as a call with its refusal; the speech, if any, heads the batch of the first call or post that stands |

---

