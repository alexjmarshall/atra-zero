# Atra Zero

The engine for [Atra](https://github.com/alexjmarshall/atra-rpg)'s AI-narrated play: the book, its writer, the narrator's tools, the scheduler, the knowledge service and the preparer's interface, built against **the Atra Zero engine specification** (`zero/spec/` in `atra-rpg`, approved and merged 3 December 2026).

- **The specification governs.** Where this code and the specification disagree, the code is wrong. Schemas are generated from the specification's JSON blocks, pinned to the specification commit they came from.
- **Language and runtime** (DD §18 item 3, chosen 3 December 2026, on Part 11): TypeScript; Node with SQLite locally; Cloudflare Workers with SQLite Durable Objects hosted.
- **The plan** is [PLAN.md](PLAN.md): Phase 3 of the Atra Zero Roadmap, the vertical slice for P05's fortnight, in milestones M0 to M5.
- `atra-engine` is the old engine, frozen as reference and test oracle. Nothing here imports it.

## Local checks

With Node.js 26 installed, run `npm ci` and then `npm run check`. The check type-checks source and tests, then checks `src/core` separately without Node or DOM types so platform APIs cannot enter the shared core. It then runs `*.test.ts` files under `test/` with `node:test`. Use explicit `.ts` extensions for relative TypeScript imports and `import type` for type-only imports. Keep `src/core` imports portable; adapters own platform APIs. For UTF-8 bytes in the core, use a platform-independent helper such as `utf8ToBytes` from `@noble/hashes`.

The core check skips libraries' own declaration files (`skipLibCheck`): `@cfworker/json-schema` names the web's `URL` in its types. The core's own files are still checked without platform globals.

## Schemas

`schemas/spec.json` holds every JSON Schema in `atra-rpg`'s `zero/spec/*.md`, read from git at the commit it records. It is generated, never edited: `npm run schemas -- <path to an atra-rpg clone> <commit>` regenerates it at a new pin, and refuses a block that doesn't parse, a missing or duplicate `$id`, or a `$ref` to a schema the specification doesn't define. `src/core/schema.ts` validates against it with `@cfworker/json-schema`, which compiles nothing at run time.
