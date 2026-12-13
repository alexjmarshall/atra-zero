# M1.26o — Part 8 §13 broken-engine controls

Authority: adopted Part 8, blob `da00a8c52b72c7dafb1299774de0a4d4e93ac975` (§13, X1–X22), and the designer's M1 done-line ruling of 11 December 2026. No engine source change; no claim of additional complete case-member coverage. Use the existing M1 matrix, independent transition machines, and named invariant checks. Where an M1 case has only a staged/scripted mechanism, that is the limit of this evidence, not a full execution of the later play scenario.

| Control | Named rejection | Executable M1 evidence |
|---|---|---|
| X1 | R and P8-I1 | `request-reference.test.ts`: early reply across fault; `durability-invariants.test.ts`: early publication shim against P8-I1. |
| X2 | G2 | `../unit/m1-broken-engines.test.ts`: the real `RequestDesk` keeping no receipt for a refusal; the same token, resent after the finding is exhausted again, is granted. |
| X3 | G4 | `request-occasions-reference.test.ts`: staged next already finished; broken opening writes its end again. |
| X4 | G3 | `../unit/m1-broken-engines.test.ts`: the real `openEngine` with `Occasions` that forget, at an opening, the failures completed before it. |
| X5 | G3 | `../unit/m1-broken-engines.test.ts`: the real `openEngine` with `Occasions` that count an interrupted run as a failure. |
| X6 | G3 | Same occasion reference: recovered held next with a live preparer dependency; holding its submission until after next loses the timely finding. |
| X9 | R | `../unit/m1-crash-admitted-glance.test.ts`: actual admitted-glance matrix, broken reconstruction takes deadline from written rather than stored deadline. |
| X10 | G4 | `../unit/m1-crash-message.test.ts`: actual message matrix, table drops pending outbox item after restart. |
| X11 | G4 | Same actual message matrix, table changes pending token after restart. |
| X12 | R | `../unit/m1-broken-engines.test.ts`: the real desk and `Occasions` accepting the interrupted run's late submission for the run that replaced it. |
| X15 | R and P8-I6 | Occasion reference: foreign submission bypasses staged next's hold (R); `dependency-invariants.test.ts`: actual named I6 checker rejects unrelated submission admission in staged next fixture. |
| X16 | G3 | `../unit/m1-broken-engines.test.ts`: the real desk and steward operations answering *granted* with the grant in memory alone. |
| X17 | P8-I5 | `../support/m1-crash-pass.ts`: pass submission matrix driver writes fifth refusal but omits its co-committed failure; shared fold rejects fifth-refusal. Existing ledger vectors also distinguish missing and late failure. |
| X18 | P8-I5 | `restore.test.ts`: existing executable fromCopy broken restore run twice, own P8-L2 oracle; its observed journal and installed image also pass through P8-I5 checkJournal. Part 8 excludes restore from matrix base; this is its own oracle. |

**On the real engine (designer's ruling on M1 round 1, G7, 12 December 2026).** X2, X4, X5, X12 and X16 are mutated variants of the real engine on `Harness`, each beside the sound engine on the same schedule; their checks read only the durable records and the answers sent. The shared hook may refuse the same run too, and first. Their earlier controls on the synthetic references stay as supplements. **X3, X6 and X15's R check stay on the occasion reference until M3,** where `next` is built.

The occasion reference is the existing synthetic executable transition machine, with deliberately broken alternatives and an independent history judge; the correct model remains the default. These negative controls supplement, not replace, M1.25o's actual commit-kind matrix and the common invariant hook. The staged nexts are not the actual M3 next implementation.

## Deferred broken engines

| Control | Milestone | Missing mechanism |
|---|---|---|
| X7 | M2 | Player stream catch-up and event cursor, rather than book-entry index. |
| X8 | M2 | Narrator seed delivery and open-request exclusion through the narrator protocol. |
| X13 | M3 | Real tap step/episode obligation plus narrator seed recovery (M2). |
| X14 | M2 | Actual player event delivery through narrowed audience/stream release. |
| X19 | M2 | Stream erratum recipient/release semantics. |
| X20 | M2 | Stream erratum emission and delivery/replay. |
| X21 | M2 | Actual stream disclosure of corrected entries, including R and G6. |
| X22 | M2 | Actual stream disclosure of corrected entries, including R and G6. |

Do not mark these deferred controls passed based on schema/fold tests alone. Carry the obligations forward with the actual prerequisites; M1's existing standalone tests and the guarantees remain.
