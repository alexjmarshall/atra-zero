# Working in atra-zero

For every model that works here (Claude, Sol, Gemini), and for any session started by hand.

1. **Read [RUN.md on the `ops` branch](https://github.com/alexjmarshall/atra-zero/blob/ops/RUN.md) first and follow it.** It says how a run starts, claims a task, works, hands over and stops. A session started by the designer by hand follows it too, unless he says otherwise.
2. Then [PLAN.md](PLAN.md). `atra-rpg`'s `AGENTS.md` holds the project's process rules and applies here; its specification (`zero/spec/`) governs this code. Where this code and the specification disagree, the code is wrong.
3. **Never settle a gap or contradiction in the specification in code,** and never by agreement between models: write an options note for the designer and work elsewhere (RUN.md, step 7). The one exception is a delegated technical amendment (RUN.md, *Delegated technical amendments*): a purely technical gap closed in the specification itself, drafted by Claude and independently approved by Sol or Gemini under the designer's standing authority of 4 December 2026. That is his ruling applied in advance, not an agreement between models, and it never settles anything in code.
4. **Agents: none** within a run. One model, inline, in sequence. Parallel processes (tests, scripts) are fine.
5. **Never push to `main`.** Code goes on task branches (`t/<task>`) and milestone branches (`m0-foundation` …); the designer merges milestones into `main`.
6. **Commit messages say what changed and why,** and end with the trailers `Agent:`, `Model:` and `Effort:` (RUN.md, step 9), after any attribution lines your session requires.
