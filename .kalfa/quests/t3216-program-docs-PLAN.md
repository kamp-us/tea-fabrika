# Plan: `@kalfa/program` docs in the diataxis shape (ticket 3216)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/3216. Parent: line 11 of the readiness bar
(https://github.com/kamp-us/tea-fabrika/issues/3181#issuecomment-7402706696), cut on the map
https://github.com/kamp-us/tea-fabrika/issues/3179. A kalfa package: neither `next/` nor today's app.

Markdown only. The 649-line `kalfa/program/README.md` becomes a short home page, and its content moves into `docs/`
with `tutorials/`, `how-to/`, `reference/` and `explanation/`, written with the diataxis skill. The shape copies the
merged siblings `kalfa/ledger/docs` (https://github.com/kamp-us/tea-fabrika/pull/3287) and `kalfa/transport/docs`
(https://github.com/kamp-us/tea-fabrika/pull/3264). No product code, no test and no manifest line changes.
`GLOSSARY.md` stays as it is.

## What the docs describe: origin/main, and only that

Main at `6d1cc1100`: the core (programs, states, init, delivery, failures, recovery, tools), the journal on the ledger
(2140), supervision, processes with the registry and links (3274), send (3290), monitors (3299), facts on the ledger
(3300), timers (3301) and the view entry (3333). Still open, so not described, each with a named place to add its
section: takeover (2142, PR 3330), the inbox on the ledger (2143), the Cloudflare runner (2146).

## The pages

- `tutorials/first-program.md`: install from packed archives, a counter on the memory journal, then on a memory ledger
  run twice.
- `how-to/`: the first user's three calls (write a program, run it on the ledger journal, define a view), then a page's
  loop, inbox admission, step errors, deliveries, tools, timers, supervision, processes, links and monitors, processes on
  the ledger, testing.
- `reference/`: one page per root module (`Program`, `State`, `Journal`, `Tool`, `Process`, `Supervisor`), one per other
  entry point (`ledger`, `memory`, `view`, `test`), and `failures`, `streams`, `spans`.
- `explanation/`: about programs as streams (the central idea), recovery, processes, views.

## Calls made

- **Install needs the tea patch** (95% sure): the packed archive imports `answerOf`, which only the repo's patch of
  `@demlik/tea` 0.31.0 has (kamp-us/demlik#1060), so an unpatched install fails to load. The docs install with pnpm and
  the repo's patch file, and say both go with 3207.
- **`/test` is documented but marked not for outside use** (85% sure): readiness line 6 ships only github's `/test`.
  The testing guide uses plain Vitest runs, not `step`.
- **No law holds the code blocks** (70% sure): as the ledger and transport siblings did. Every block was checked by
  hand against packed archives instead.

## Checks

`pnpm lint-prose`. No law of the package reads the README or `docs/` (`Package.test.ts` and `ViewPackage.test.ts` read
the manifest, the source and `layer-rules.json`).
