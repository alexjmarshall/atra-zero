## 8. The writer's order

**The writer is one, and commits one thing at a time.** It chooses what to commit next by one rule, the same in ordinary running and in recovery (R8; amendment A44 to Part 4, section 4).

### What becomes eligible, and when

- **A request or submission** becomes eligible when it is **admissibly delivered** to the writer: it has arrived, passed its checks (section 5), and is not held (below). Arrival is what the transport delivers, after any retry; **two senders' requests that were never admitted have no order between them until they are delivered,** and only each sender's own order is kept (section 6). The harness fixes the delivery order in its schedule (section 12); the engine never chooses it after the fact.
- **A timer** (a wait's deadline, a run's deadline, a notice's resend) becomes eligible at the instant the operational clock, read by the writer, reaches it. A clock stepped back before a due timer is committed makes it not yet due again.
- **A supervisor's confirmation** of a preparer's death becomes eligible when it arrives, and is ordered as a delivery. **One that comes after its run has ended writes nothing:** it changes no outcome, counts no failure and touches no later run.
- **An occasion owed** (a run to start) becomes eligible when the commit that makes it owed is durable, or, found at opening, when phase 1 ends.
- **A read** (a catch-up's page, the recovery seed) is no writer's item: it is served when it arrives, if it may be, and its release record is committed then; a seed that may not yet be served waits for what it waits on (section 10).

### Which is taken next

**The writer takes the eligible item that became eligible first;** among items eligible at the same instant, owed occasions first, then timers, then deliveries. **Owed occasions go in the order of the entries that made them owed** (section 9's table), never by their packets' cutoffs; timers by their records' positions; deliveries, a confirmed death among them, in the order they were handed over. *The designer's [ruling](https://github.com/alexjmarshall/atra-zero/issues/22#issuecomment-7406464002), 4 December 2026 (section 30).* **A commit once begun is never overtaken:** a finding already handed to the store when its wait's deadline falls due wins, even if the store is slow. **No later delivery can starve a due timer,** since the timer became eligible first.

### While a `next` is in progress

**From a `next`'s head to its end, the writer takes only what that `next` depends on, and administrative records.** Everything else stays eligible but held, and when the `next` ends is taken by the rule above.

**A `next`'s dependencies,** each created and removed by a state the book or ledger shows:

| The `next` waits for | Created when | Removed when | Its dependencies |
|---|---|---|---|
| A search's end | Its run ends at a search's end, and the *waiting* step and wait are committed | The wait is settled, *found* or *waiting* | The finding's runs, its submissions and close; the wait's timer |
| An answer to `starts`, at a dawn | Its run reaches the first dawn after the act (Part 4, section 6) | The occasion closes, prepared or empty | The answer's runs, submissions, timers and close |
| The pass, at the horizon | Its run reaches the horizon | The pass's occasion closes | The pass's runs, submissions, timers and close; and the ruling of any divergence it logs, if the `next` will reach the day that reads it |
| A ruling, before a day that reads its divergence | Its run reaches that day | The ruling's occasion closes | The ruling's runs, submissions, timers and close |

**Every dependency ends within bounded operational time:** a wait at its deadline, a run at its deadline, an answer, the pass or a ruling after at most two runs. A wait settled *waiting* is no longer a dependency, and the `next` goes on and ends before the late finding is committed. **A finding exhausted is no dependency of a `next`:** its search's wait settles at its deadline regardless.

**Administrative records are exempt from the hold,** because none changes the world or what the `next` is waiting for: an *opening* and a *generation*, a dropped tail's *notice raised*, a *run ended interrupted*, a *released* record, a notice's resend, and a *copy*. **A catch-up may therefore release durable events while a `next` is in progress;** nothing written between the `next`'s stages can be among them but the `next`'s own dependencies.

**A player waiting on a long `next`** sees his submissions queued and sending (section 6). Nothing he does is lost or reordered.

---
