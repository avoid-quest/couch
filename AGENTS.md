# Couch

## How code is structured here (read first)

The owner set these rules on 2026-12-14. They outrank every other document, spec, handoff or past approval in this repo; where something disagrees, it is wrong. The standard is T3 Code (`pingdotgg/t3code`): for a structural question, do what it does and cite its file next to the Effect doc line (`effect/AGENTS.md`, `effect/ai-docs/src/**`). No memory, blogs or conventions of your own.

- **Logic lives in services wired by Layers**: `Context.Service` + `make` + `layer` (T3 `packages/issue-tracker-linear/src/server/LinearApi.ts:93,441`; `effect/AGENTS.md` "Writing Effect services").
- **A package that wraps an external API is a service with a Layer that requires `HttpClient` and runs nothing.** Every `@avoid.quest/sources` source is one: `yield* Bandcamp.Bandcamp`, provided by `Bandcamp.layer`.
- **The app owns the runtime; a library owns none.** Each app host has one runtime file that builds one `ManagedRuntime` from its Layers (T3 `apps/web/src/lib/runtime.ts`); a server process starts once with `runMain`. A run call anywhere else needs a T3 file that does the same thing, or it is a bug.
- **Tests of Effect code use `it.effect`** from `@effect/vitest` (`effect/ai-docs/src/09_testing`).
- **Structure is the standard, not purity.** Never convert code only to make it Effect. Never add a service, Layer or option that doesn't delete code or fix a real problem.
- **Kit holds shared logic once.** Anything two apps do, or anything an app re-implements that kit has, lives in kit and is deleted from the apps. Anything Effect ships is used, not rewritten.
- **Kit is framework agnostic.** It names no framework, host or deployment, prescribes no way to wire or run an app, and ships no endpoint, route, handler or wire protocol.
- **Design every API from the call site.** If a caller needs a wrapper, an option every caller repeats, or an explanation, the API is wrong.
- **Lint is T3's.** Non-browser workspaces extend `@avoid.quest/config/tsconfig/effect-strict.json`; browser workspaces turn off only `globalDate`, `globalConsole`, `globalRandom`, `globalTimers` and `globalFetch` (T3 `apps/web/tsconfig.json`). Lower no other rule. Suppress a diagnostic only where T3 does the same, with a reason.
- **Report numbers, not "migrated".** A PR shows the measured Effect table before and after, the wrappers left, and the line-count change.

A media player everyone shares. Use the terms in [GLOSSARY.md](GLOSSARY.md).

- **Stories**: [docs/stories/](docs/stories/README.md) are Couch's user guide: each one a short scene of someone using Couch, in the UI's words. Every change keeps them true; how Couch works goes in the technical docs, checks and demos in the PR body. A PR touches a story only to move its status, drop a **Good to know** item it fixed, or change a scene the owner agreed to. When people should do something new or different, write that scene and get the owner's OK before building.
- **Smallest change** that does what was asked. Add tests, docs, settings or limits only when the request needs them. A number the owner gives is a target to aim for, not a gate.
- **Ask** when the request is unclear or the work grows past it. Show options before building anything new or visual.
- **Upstream first**: read the existing Couch code and the library's docs before writing your own. For the desktop shell, releases and repo setup, read how [t3code](https://github.com/pingdotgg/t3code) does it.
- **Real app, real content**: check behavior by running `bun run app` with its own `COUCH_DATA_DIR` and `COUCH_PORT` and playing real media, plus a phone-sized browser for phone layouts. Stop only the processes you started; leave the installed Couch (port 4100, `quest.avoid.couch` data) alone.
- **Owner only**: running workflows, tags, version bumps, publishing, deploying and merging. Do each only when the owner asks for it.
- Notes, research, handoffs and measurements go in `.scratch/` (gitignored) or the PR body.
- Before handing back, run `bun run check` (lint, typecheck, unused code, unit tests).
- PR titles are plain sentences: they become the release notes.

## Where to look

- [docs/stories/](docs/stories/README.md): what people do with Couch, a scene and status for each.
- [docs/architecture.md](docs/architecture.md): how Core, the client and the app fit together.
- [docs/usage.md](docs/usage.md): running from source, data directories, the installed app's logs.
- [docs/ci.md](docs/ci.md): integration tests, workflows, packaging and releases.
- [docs/design.md](docs/design.md): UI principles and building blocks.

## Review guidelines

Review against [CODING_STANDARDS.md](CODING_STANDARDS.md). Report bugs, security issues and violations of that file. Leave out requests for more tests, docs or comments unless a standard asks for them.
