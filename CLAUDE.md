# Working in atra-zero

Read [PLAN.md](PLAN.md), then [BUILD.md](BUILD.md), before anything else. `atra-rpg`'s `AGENTS.md` holds the project's process rules and applies here; its specification (`zero/spec/`) governs this code.

- **The build runs itself** on a schedule: each run follows BUILD.md's *Protocol*, does one task, and hands over through BUILD.md. A session started by the designer by hand follows the same protocol unless he says otherwise.
- **Never settle a gap or contradiction in the specification in code.** Write it up for the designer and work elsewhere (BUILD.md, *Protocol*, step 5).
- **Agents: none.** One model, inline, in sequence. Parallel processes (tests, scripts) are fine.
- **Commit messages say what changed and why,** and end with the attribution lines the session's instructions give.
