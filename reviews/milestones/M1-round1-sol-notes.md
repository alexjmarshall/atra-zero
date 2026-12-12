# M1 round 1 · Sol · working notes

Formal review of 4926eeb922f86bd088b11a2e1f77cb2246714813 from 372f11fd3ee3a0cd25b748462fd3bbfa77ee37c0. S211 and specification pin atra-rpg 841c60866c34dcb0a7372d03679f448f3106b0e7. No other round judgement consulted. Designer release verified at ops 6220677, M1.Z archived, R1a assigned, switches absent. No changes to either engine or specification.

## Independence

Compared main and frozen head via GitHub, walked the 689 commits above the merge base. Applied main's .github/gate/agent.mjs authorsFromMessage including recovered provenance to src history minus base history. Of 104 non-merges, Claude 97, Gemini 7, Sol and unknown zero. Checked the nine Sol merges and the unattributed 02c4bc6 against parent/base trees. Each Sol merge has the unchanged side or identical source trees. The unattributed merge matches the disjoint automatic result by blob. No Sol or unknown engine contribution. Used GitHub objects and the gate's attribution function, no synthetic approval or status post.

Next, audit Parts 1 and 8 against the implementation, probe faults and inspect the hook, matrix, broken engines, coverage and all thirteen amendment diffs. No verdict yet.
