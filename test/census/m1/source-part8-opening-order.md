## 47. Amendment on the designer's ruling of 10 December 2026: the order of an opening's records

Section 9, step 3 listed what the administrative opening commit holds, but not the order of its records. A *notice raised* carries its own record's position as its notice's `cause`, so a dropped tail's notice had no fixed identity when one opening recorded several tails, or a tail and an interrupted run. The build found it in the review of task M1.24ozl (note M1.24ozl-r0-N1), and the designer approved a task to settle it (M1.AN13). That task proposed the interrupted runs in run-number order, which isn't what the engine does and gives no order between two occasions' runs of one number. So it went to him, with an options note, [The Order of an Opening's Records](<../../research/proposals/Atra Zero Build — The Order of an Opening's Records.md>). His [ruling #97](https://github.com/alexjmarshall/atra-zero/issues/97#issuecomment-7592158456) (atra-zero issue #97, 10 December 2026):

> Ruling: A, adopt the engine's order.

**What changes here:**

- **Section 9, step 3.** The records are written in the order the step lists them:
  1. the *opening*;
  2. one *notice raised* for each tail report it records, in the order the store reported them, which its `tails` keeps;
  3. one *run ended interrupted* for each run left open, in the order in which their occasions each first had a run started. That is the position of the occasion's first *run started* record in the store, whatever that run's number, life or outcome, and whichever of its runs is open now. No two records share a position, so there are no ties.
- **Section 9, step 2.** The fold refuses a store with an opening whose records are in another order, or whose notices aren't exactly one for each tail its `tails` lists: a missing, extra or substituted notice would move the others' positions, and so their identities.

**So a tail notice's `cause` is fixed.** In the opening's commit, with *at* the book's last entry, the notice of the first tail is at `n` 1, the second's at `n` 2, and so on. An interrupted run never moves one.

**Unchanged:**
- What an opening's commit holds, and when it is written.
- The schemas. A notice's `cause` is still its own record's position, and an *opening*'s `tails` are the same field.
- How a run is numbered, ended, counted and run again, and the order in which owed occasions start (section 8): the order of the runs' ends decides neither.
- Everything a player, the narrator or a preparer sees, and every guarantee.

**Tests:** the specification checker's fold refuses a misordered opening, and its protocol reference, which ended open runs in the order each was started, now follows this rule. The checker's cases, each with the positions it expects:
- two tails, whose notices' causes are `n` 1 and `n` 2, though the second's identity sorts first;
- one tail and one open run: the notice at `n` 1, the run's end at `n` 2;
- two open runs of the same number, ended in the order their occasions first ran;
- two open runs where the occasion that ran first is on run 2, started after the other's run 1: its run 2 ends first;
- three open runs where one occasion's first run was in an earlier life: it keeps its place.

Each is refused with two of its records exchanged, and a tail's notice is refused when its `cause` is another record's position. An opening is also refused, with every position and `cause` in it correct, when *(on Sol's round 0 review, M1.AN13-r0-F1)*:
- it lacks a listed tail's notice, or all of them;
- it has a notice of a tail it doesn't list, beside the listed ones, in place of one, or when it lists none;
- it tells one tail twice;
- it has a notice of another kind.

**The build's oracle:** on adoption, an independent oracle task (M1.AN13o) gives the build vectors for this order. The production fold's refusal (M1.AN13b) waits on it. The engine already writes this order.
