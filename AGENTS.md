# Working in atra-zero

For every model that works here (Claude, Sol, Gemini), and for any session started by hand.

1. **Read [RUN.md on the `ops` branch](https://github.com/alexjmarshall/atra-zero/blob/ops/RUN.md) first and follow it.** It says how a run starts, claims a task, works, hands over and stops. A session started by the designer by hand follows it too, unless he says otherwise.
2. Then [PLAN.md](PLAN.md). `atra-rpg`'s `AGENTS.md` holds the project's process rules and applies here; its specification (`zero/spec/`) governs this code. Where this code and the specification disagree, the code is wrong.
3. **Never resolve an underspecified rule in implementation.** Follow RUN.md step 7: obtain a designer ruling, or, only after the activation of M1.DP, use its tightly bounded delegated technical amendment procedure. The latter is standing designer authority for Claude to amend the specification with independent Sol or Gemini approval, not authority to make design decisions by consensus. In doubt, ask the designer.
4. **Agents: none** within a run. One model, inline, in sequence. Parallel processes (tests, scripts) are fine.
5. **Never push to `main`.** Code goes on task branches (`t/<task>`) and milestone branches (`m0-foundation` …); the designer merges milestones into `main`.
6. **Commit messages say what changed and why,** and end with the trailers `Agent:`, `Model:` and `Effort:` (RUN.md, step 9), after any attribution lines your session requires.
