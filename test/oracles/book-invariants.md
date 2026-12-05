# M1.24o — independent book invariants (candidate, not ready for review)

Authority: adopted atra-rpg main 94e675f2bb64b32b9ebe09275b27f31c1409143d; Part 1 §§3–5, 10; Part 4 §§2, 12, T17; Part 7 §7; Part 8 §§9, 11 (B1/B12/B13/B15/B20), and PLAN.md's mechanisms/cases distinction.

The first coherent slice is P7-I1 and P4-T17. Independently reparse and canonicalize the actual stored entry bytes, hash the actual genesis and each previous entry with node:crypto, compare physical and embedded sequence and batch numbers, and require every book-bearing commit to meet an independently authored exact ordered batch contract. A contract is an assertion derived from the scripted act, scheduled fault and governing batch rules, not a copy of the engine's output, a clean run, or a successful engine validation. B1 (no tap), B12 and B15 and non-amending B13 have intrinsic singleton checks; amendment returns are checked against the act-specific contract. B20 ledger-only commits must not conceal a missing book batch; their transition rules belong to P8-I5. The genesis is independently pinned; B22's restore journal and counter are not decided by this checker.

P4-T17 takes the batch's independently known fiction moment (not its own entries or the operational clock). Same-day minute precision, day-only dates, and a span's end are checked; dates remain Julian. Corrections retain their own date; amendment returns keep the correction's speaks_of. The M3 pass's exception is not enabled in M1.

The new bookObligations binding in test/support/harness-runs.ts checks the complete durable store on play, including paths through faulted and rehearse/resumes. It is intentionally optional for the existing shim self-tests, which write non-book records. The final M1.24o integration subtask must make the complete invariant bundle compulsory for every actual conformance scenario and check P9-I1 at each batch boundary and restart; this candidate alone does not establish that gate. Case-specific obligations must also be bound to the crash matrix, not inferred from the book under test.

## Controls and execution

Sol ran the 15 isolated node:test subtests in test/oracles/book-invariants.test.ts using Node 22.16.0 and --experimental-strip-types (15 pass, 0 fail/skip/todo). They include independent positive controls, a lawful prefix, Julian leap day, correction and its typed fact, and mutants for predecessor, sequence, batch number, a correctly chained but truncated batch, noncanonical bytes, future day/minute/span end, wrong amended date, missing whole batch, missing obligation, changed genesis, empty commit and the four singleton rules. Each broken control must throw the named invariant's error, not just any exception. The fixtures deliberately isolate structural properties; ledger and schema conformance are not claimed from them. The actual harness-binding control is committed but unexecuted locally. The full checkout and Node 26 dependencies are not available in chat (git ls-remote failed DNS). Exact revision npm run check, targeted harness test and GitHub test remain required; Sol must assess the evidence before requesting independent review.

## Outstanding M1 slices (not deferred to later milestones)

- P7-I3, P7-I8: independently check actor/warrant reference, earlier/right kind/identity, written audience and forward-only narrowing, on each relevant M1 act, correction and delivery.
- P7-I11, P8-I3: held/rebuilt world views from the same book/genesis/rules with and without ledger; independently compare operational state, receipt rendering and absence of ledger fields in model delivery.
- P7-I12, P7-I13: refusal batches/state and token replay, submission refusal's no-book-change path on made-up operations; all actual M1 play ingress (creation, loading, import, restore and upgrade wherever present), conformance mark/table alone, malformed mark, published secrets, nested forcing fields in M1 correction/other exposed inputs; verify play contains no forcing implementation.
- P8-I1, I2, I4, I5, I6: durable-before-every-send (including loss, restart and anchors), lawful opening phase transitions and exactly owed work, token/receipt identity and all statuses, complete ledger transition/atomicity checks including synthetic next/preparer/waits and generation/copy/counter, dependency closure and bounded completion on the M1 writer's made-up operations.
- P9-I1: actual adopted envelope and discriminated payload schema validation (including lawfully recorded malformed-call refusals), ledger records and each held view, at each batch boundary and restart.
- Bind the complete suite to every real conformance run, with positive and deliberately broken controls for each; do not mark coverage or open M1.25o/M1.30c/M1.Z until the slices are independently approved and merged.

## Later milestones: only the absent real mechanisms

| Check | M1 portion retained | M2/M3 additions, not a waiver of M1 |
|---|---|---|
| P7-I1 | B1 (no tap), B12, B13, B15, B20; genesis/restore via B0/B22 and P8-I5 | M2 calls, posts, speech and their consequence parts (B2/B4); M3 B3/B5–B11/B16–B19, tap, episode and procedure consequences and registration/pass batches. B14 close is outside P05. |
| P4-T17 | Fixed M1 moments and correction's own date | M2 actual narrator calls/posts at their moment; M3 independently compute moments reached by next and fight and apply the pass/horizon exception only to the pass. |
| P7-I3 | M1 acts entered in the book/correction and made-up operations | M2 real narrator tools' act/warrant routes; M3 real due steps, episodes and preparer/registration routes. |
| P7-I8 | Written audience and only correction narrowing, existing M1 deliveries | M2 first-release reading position, candidate/withheld events, streams, lawful openings and carriers; M3 procedures' own audiences. |
| P7-I11 | M1 core records/views, chain, book/ledger operational reconstruction | M2 reach, packet, page, offers, answers, drafts, openings, house book/seed and released projection; M3 agenda, fight/block and actual examination/procedure-specific views. |
| P7-I12 | M1 refusal and immutable state, receipt/resend, simulated preparer rejection | M2 real narrator call/post refusals; M3 real preparer submissions, procedural refusal/step boundaries. |
| P7-I13 | M1 real play genesis and exposed ingress, nested forcing and play separation | M2 real call/post inputs; M3 registration, real preparer/episode/scheduler draw inputs and forcing implementation exclusion. Do not defer an already exposed ingress. |
| P8-I1 | M1 shim-observed replies/notices/requests and session anchor/durability | M2 real releases/pages/pushes/seeds; M3 actual preparer submissions and procedure replies. |
| P8-I2 | M1 opening, admin, owes and fault/restart controls, copies and restores | M2 real stream/seed delivery debts; M3 actual next stages, procedures and preparer submissions (M1 synthetic dependencies still checked). |
| P8-I3 | M1 held world/receipt rebuild and no model delivery ledger field | M2 real candidate streams, releases, cursor, seed, packets/selections; M3 actual draws and scheduler/procedure views. |
| P8-I4 | M1 admissions/receipts/statuses and resend | M2 real narrator/catch-up interfaces; M3 real submission and next paths. |
| P8-I5 | M1 fold for all ledger kinds exercised by synthetic requests, waits, attempts, copies, generations and journal | M2 real release intervals and cursor; M3 actual next/registration/episode/accepted submission/empty close and pass interactions. |
| P8-I6 | M1 synthetic next dependency closure and bounded time | M3 actual next, stage, dependency and timer termination; M2 any new traffic must already respect the hold. |
| P9-I1 | Every M1 actual envelope, dispatched payload, ledger and held view at every boundary/restart | M2 actual interface/knowledge schemas, M3 scheduler/episode/preparer and their record/view schemas, as introduced. |

No obligation in this table that is already executable in M1 is excused. These are milestone extensions, not manifest passes. M1.30c records only actually demonstrated coverage.
