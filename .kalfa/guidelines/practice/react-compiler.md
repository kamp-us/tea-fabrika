---
summary: How a view in fabrika/ is written so the React Compiler can compile it, and how the build and oxlint hold that with the Compiler's own findings.
---

**Approved 2026-12-06.** Carries the design approved on 2026-11-02, 2026-11-03 and 2026-11-05, in today's words.

How a view in `fabrika/` is written so the React Compiler can compile it, and how the build and lint hold that: the
Compiler's own findings, and the rules a view writer meets. React's own
[Rules of React](https://react.dev/reference/rules) are the base. The words are the
[Program](../../../kalfa/program/GLOSSARY.md) glossary's. Each rule says **Built** when `fabrika/` has it, or
**Designed** when it is decided with no `fabrika/` code yet.

```text
one view saved, traced (fabrika/)
pnpm lint         oxlint's react rules, on each package with views, report the Compiler's findings at their line
the build         every .tsx file goes through oxc's native port of the Compiler once; there is no Babel
a finding         a skip or a purity finding fails the build, with each path and line in its error
"use no memo"     hides no finding: the Compiler reports inside such a function too
a hot reload      code with a finding writes code.failed (compiler) and never loads
```

## Principles

- **Strict, with no way out.** Every finding fails the build, in every repo, always. A false alarm is a bug to fix,
  never a reason to loosen the rule.
- **Render is pure.** The same data and the same view state draw the same output.
- **Memoizing is the Compiler's job.**

## Rules

### The check

- **Built.** Every diagnostic the Compiler reports fails the build: a skipped function and a purity finding alike. The
  build reads them from the one compile it already runs, the Compiler's own `reportDiagnostics` output and nothing on
  top (ticket 3455). No setting loosens it, and `"use no memo"` hides nothing
  (`fabrika/packages/libfabrika/src/node/build/compiler.ts`). A real exception would need a new design: there is no
  ledger since ticket 3660.
- **Built.** oxlint reports the same findings while a view is written. Each `fabrika/` package with a `.tsx` file has
  an `.oxlintrc.json` that adds `@kalfa/quality/oxlint/react`: the `react` plugin and the five Compiler rules no default
  category turns on (`react/todo`, `react/invariant`, `react/hooks`, `react/rule-suppression`,
  `react/unsupported-syntax`). An oxlint disable comment quiets lint, never the build.
- **Built.** No Babel: oxc's native port of the Compiler runs in the build
  ([decision 0038](../../decisions/0038-react-compiler-without-babel.md)). `oxc-transform-react` is pinned exactly
  and moves with oxlint, since both come from one repository.
- **Built.** A program whose new code fails the check never loads: hot reload writes `code.failed` with reason
  `compiler` (`fabrika/packages/libfabrika/src/runtime/Code.ts`).

### What a view writer meets

- **Built.** A view never reads the clock or a random number, in render or in a handler it passes down. The
  Compiler's purity check fails the build. A view sends a press with no time, and the step that handles it reads the
  clock.
- **Designed.** A small lint rule refuses `Date`, `Date.now` and `performance.now` in a view file, since the purity
  check misses a clock read in a component's own click handler.
- **Built.** Refs are read only in effects and handlers, never in render. oxlint's `react/refs` blocks, and the
  Compiler skips a function that breaks it, which fails the build.
- **Built.** Nothing changes after render: props, data, a hook's value and anything passed to JSX. oxlint's
  `react/immutability` blocks.
- **Built.** A view draws the data its window hands it and sends presses through it
  (`fabrika/programs/counter/src/window.tsx`, `WindowProps`).
- **Designed.** A view never reads a module object in render. A store hook called with its value dropped fails a rule
  of ours, since a compiled view that does that keeps its first output forever and the app freezes. The Compiler
  reports nothing for it.

### Memoizing

- **Designed.** New code writes no `memo`, `useMemo` or `useCallback` by default, and the window has no `memo` per
  pane. Existing memoizing stays until its code is touched.
- **Designed.** A pane's props are plain values, never a handler or object made fresh in render. Each pane reads its
  own part through a selector and holds a send bound to itself, as Elm's `Html.map` does.
- **Designed.** oxlint's `react/display-name` blocks, so `memo(function X)` cannot come back after the formatter turns
  it into an arrow.

## What this page cannot tell us

- The evidence is small: two skips on eleven view files, and counter panes, not real ones. None of it is a benchmark.
- The purity check is a Compiler option React's pages do not describe. A later version could rename it; the compile
  step's laws fail loudly if so.
- oxlint's React rules were matched to the Compiler's findings on 22 planted views (`kalfa/quality/fixtures/react-compiler/`),
  not on real panes. Five kinds of mutation and a dropped hook result stay silent in both.
- Whether React's own advice, to not fail production builds on a finding, costs us a merge on a Compiler gap. None
  has happened yet.
