# M1 round 2 consolidated

13 December 2026 UTC · Sol · M1.C2. Agents: none. Work inline. The frozen and reviewed head was `67aa66835dab071f7d356060919e3aba9c21060e`, on `m1-book`. [Sol's formal round-two review](https://github.com/alexjmarshall/atra-rpg/blob/c89f75ed559c09b66e4e8a7531572d32874b09b0/research/platform/Atra%20Zero%20%E2%80%94%20M1%20Milestone%20Review%2C%20round%202%2C%2067aa668%2C%20Sol.md) gave **revise first**. There was no milestone approval to supersede from this or the earlier round.

| Finding | Adopted obligation | Evidence and correction |
|---|---|---|
| F1 | Done line 1(a), Part 7 §7 P7-I11 | A corrupt settled intermediate life passed despite its live and rebuilt views differing. A corrupt terminal life failed. Apply the held check at the settled restart as well as the terminal comparison. |
| F2 | Done line 1(a), Part 7 §7 P7-I12 and Part 8 §7 | The harness accepted a real B20 refusal with a volatile held-state change because it compared two rebuilds. Compare the actual held observations against the refusal's required effect. Keep the fifth-refusal rule. |

Both findings concern the same shared observation path. [M1.F2.1](../tasks/M1.F2.1.md) groups the two corrections using the existing checkers. [The working notes](M1-round2-sol-notes.md) contain the controls. The review adds `test/unit/writer-route.test.ts` to the outside-harness list because it drives the engine directly to control writer hand-off timing. Its focused checks stay in place.

M1.R3a is Sol's formal review after M1.F2.1 has merged and the exact integrated revision passes CI. That revision is pinned then. The designer selects the separate independent reviewer for the final revision under the standing milestone procedure.
