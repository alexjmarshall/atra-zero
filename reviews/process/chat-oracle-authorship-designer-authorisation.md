# Designer-authorised Chat-mode oracle authorship

5 December 2026 · Sol · agents: none · dispatch: none.

The preceding manual build stopped on M1.18og because the ordinary authoring procedure requires a locally executable full checkout. Sol proposed publishing WIP oracle candidates on their own task branches, running targeted controls in Chat mode, using exact-revision GitHub CI for the full suite and type checks, and advancing to review only on success. The designer answered in chat: **"yes do that now"**. This is direct authority to unblock the current work under RUN.md, not an elective infrastructure change or a self-approved gated PR.

Adopted in RUN.md and procedures/task-work.md (cross-references), with the single governing exception in procedures/chat-review.md. The existing CI workflow on main already runs on task-branch pushes and executes attribution, installation and npm run check; no workflow changes needed. The exception is limited to Sol's ordinary oracle authorship and eligible oracle corrections in manually initiated Chat mode. No source, schemas, oracle code, queue state, review gate, or merge authority changes in this process commit. Independent review and all merge checks remain required.
