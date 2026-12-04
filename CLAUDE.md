# CLAUDE.md

PoE 2 tools in one pnpm + TypeScript monorepo: price checker and a build planner with our
own calculation engine. **Read `HANDOFF.md` first** for status, open items and the launch schedule
(PoE 2 1.0: 11 December 2026). Engine design: `docs/engine-plan.md`. Planner streams and contract
changes: `docs/workstreams.md`.

## Commands

```bash
pnpm install
pnpm test                 # vitest, offline; run before every commit
pnpm typecheck            # tsc --noEmit over the whole repo
pnpm dev                  # price checker: web :5173, API :8787 (pnpm dev:mock = no GGG calls)
pnpm planner              # planner :5174 + API :8787 (writes apps/planner/public/data/planner-data.json first)
pnpm --filter @poe2/gamedata run update-data      # extract newest patch into .cache/gamedata/<patch>
pnpm --filter @poe2/engine coverage      # stat coverage report
pnpm --filter @poe2/engine nodes         # every passive notable changes a number or is reported
pnpm --filter @poe2/engine mods          # every item mod changes a number, is reported, or is applied
pnpm --filter @poe2/import selfcheck     # item text -> mod ids round-trip
```

Run a single test file: `pnpm vitest run packages/engine/test/defence.test.ts`.

## Rules

- **Our own engine, not Path of Building.** PoB is at most a cross-check. Truth is in-game numbers.
  Don't add PoB code or port PoB formulas as the reference.
- **Game data, not hand-typed data.** Stats are game stat ids + numbers. New tables go in
  `packages/gamedata/src/dump-spec.ts` with a builder in `src/own.ts`. Only "what a stat is about"
  is ours, in `packages/engine/src/stats.ts`.
- **Nothing silently ignored.** Unknown stats must show in coverage / the "not calculated" list.
  Formulas not checked in game go in `BuildResult.unverified`; constants in
  `packages/engine/src/defence/constants.ts` carry a source and a `verified` flag. Flip `verified`
  only when Michał confirms the number in game.
- **Every number has a breakdown** (modifier keeps stat id + source).
- **Minions are actors**: own ModStore, same pipeline as the player.
- `packages/engine/src/build.ts` (Build / BuildResult) is the shared contract. Prefer additive
  changes and note them under "Contract changes" in `docs/workstreams.md`.
- All HTTP to pathofexile.com and poe.ninja goes through `TradeClient` and its rate limiter. Never
  bypass it. Send the `POE2_USER_AGENT` from `.env`.
- Never commit `.env`, `POESESSID`, `.cache/`, `.data/` or the planner data bundle.

## Working style

- UI changes follow `DESIGN.md`: colours, type sizes, spacing and component states come from its
  tokens. Add a token there before using it; no raw hex values or ad-hoc spacing in components.
- Michał writes short messages, sometimes in Polish ("scal" = merge). Answer in plain English.
- Commit to `main` for small changes; use a branch + PR for larger work. CI (`.github/workflows/ci.yml`)
  runs typecheck + tests.
- The Game data workflow (`.github/workflows/gamedata.yml`) only runs its schedule from `main`;
  every 15 minutes on 10–12 Dec (UTC). Its artifacts are `gamedata-<patch>`.
