# M1.ACNo — correction-notice oracle

Authority: atra-rpg main b52209c7cfa0564850f7db0c89cc4edb4937b727, exact approved amendment 3fc1f708b13fdee5c4886dc31cc557e36c19033b; Part 1 §§7, 10, 24; Part 5 §§2, 12, 23; Part 8 R7, §10, G6, P8-L8 and X19–X22. The designer's recorded C-plus-erratum ruling governs.

Begun by Sol (commits through `a0e6632`); finished by claude-a on the designer's instruction of 5 December 2026, because Sol could not run Python in his environment. Neither may review it.

## What it covers

- **`correction-notice.ts`**: a synthetic release oracle independent of the engine and of the Python checker. It covers a scripted subset: patent entries, whole-entry openings and narrowings, distinct commits, one reader's durable *released* records, and literal expected events. It computes candidates and their identities from the book alone (entries, then openings, then errata at one trigger). Given a reader's records it checks each one: the book position, the frontier, the interval, and the exact withheld set. It refuses a wrong record instead of correcting it. A correction is released only if everything it cites, recursively, is readable at that release (its audience less earlier narrowings, opened if sealed), whatever was released before. An erratum is released only if an event delivering or opening its entry was released by a record committed before the narrowing. `checkRestoreReleases` takes the old generation's book and records with the copy's commit. It verifies the old records in their own generation, inherits only the copy's, rebases them to the new generation, and checks the new records against them. Releases after the copy are lost with the old generation.
- **`correction-notice.test.ts`**: Part 1 §24's cases: no earlier release; an earlier release whose page was lost; a correction already released, which stays; direct and nested citations; an opening making a citation readable; no erratum for a reader never given the entry; no second erratum; directly narrowing a correction; same-trigger ordering; nothing hidden on the erratum page; replay; restore, including a copy taken before a release the old generation then made.
- **`correction-notice-vectors.ts`**: named lawful vectors, each with a handwritten projection, and unlawful ones, each with its refusal. These are the M1 fold regressions for M1.4 (the ledger fold's `released` rules), M1.23o (the reference) and M1.24oa (P7-I8) to bind to.
- **`correction-notice-schema.test.ts`**: every vector's records, events and pages validate against the adopted `crash:record:released`, `crash:event`, `crash:page` and `knowledge:book`. It also has positive and negative erratum controls: wrong stream, a field, the correction, text, a missing or zero entry, an opening, an audience or a reason on the page item. It shows that withholding needs no new ledger kind, and that a fault which moves commits keeps every candidate identity and moves only release decisions.
- **`correction-first-release.test.ts`**: the existing M1 reader (`src/core/audience.ts`) on schema-valid entries. It covers direct and nested citations, a narrowing correction unreadable by the player it excludes, a missing cited entry, and written audiences unchanged. It tests fresh reads only, not durable releases.

## Schemas and samples

`schemas/spec.json` and `test/vectors/samples/` are regenerated at the pin. That gives 216 schemas, with six changed definitions (record:person, record:death, knowledge:book, preparer:item, crash:event, crash:fault) and none added or removed, plus 981 checker samples: ten new (death/registration, erratum, status-question fault). The exporter was run with `-P` instead of `-I`, so that user site-packages holding jsonschema 4.26.0 were importable. The same tools and command reproduce the previous pin's `samples.json` byte for byte. `crash:fault` now names a status question's arrival, so the harness no longer pins it as the unnamed boundary.

## Not covered here

- **Binding to the ledger fold:** `m1-book` has no ledger fold yet. M1.4, which is waiting on this task, binds its `released` rules to the vectors.
- **Later milestones (M2):** actual stream delivery, catch-up continuations and watermarks, authentication, device projection and table rendering.
- **Out of the synthetic subset:** field-level openings, and multiple narrowings of one entry in a single batch.
