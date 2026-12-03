# The build log has moved

On 3 December 2026 the build became three models' (Claude, Sol and Gemini), each running hourly. Its shared state now lives on the **`ops` branch**, never on a code branch, so that claims and logs don't touch the code under review:

- [RUN.md](https://github.com/alexjmarshall/atra-zero/blob/ops/RUN.md): how a run works, step by step (this file's old *Protocol*, rewritten for three models).
- [QUEUE.md](https://github.com/alexjmarshall/atra-zero/blob/ops/QUEUE.md): the tasks (M0's eleven, with their test oracles split out), claims and states.
- [`log/`](https://github.com/alexjmarshall/atra-zero/tree/ops/log): one file per run. [BLOCKED.md](https://github.com/alexjmarshall/atra-zero/blob/ops/BLOCKED.md): what waits for the designer.
- **To stop every run:** create `STOP` at the root of `ops`.

Earlier log: 3 December 2026, the plan and the first protocol written (Claude, by hand).
