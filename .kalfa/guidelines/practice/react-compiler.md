---
summary: How a view is written for React Compiler and how the build and oxlint report its findings.
---

**Approved 2026-12-06.** Carries the design approved on 2026-11-02, 2026-11-03 and 2026-11-05, in today's words.

How a view is written so the React Compiler can compile it, and how the build and lint hold that: the
Compiler's own findings, and the rules a view writer meets. React's own
[Rules of React](https://react.dev/reference/rules) are the base. The words are the
[Program](../../../kalfa/program/GLOSSARY.md) glossary's. The shared oxlint rules remain in
[Quality](../../../kalfa/quality/src/oxlint/react.json). The view and build rules are designed. The trace and
examples below describe the [retired app](https://github.com/kamp-us/tea-fabrika/tree/dc2143ffa8e2481efa8d882e0d82360c844724e2/fabrika/).

```text
one view saved, traced in the retired app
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

- **Designed.** Every diagnostic the Compiler reports fails the build: a skipped function and a purity finding alike. The
  build reads them from the one compile it already runs, the Compiler's own `reportDiagnostics` output and nothing on
  top (ticket 3455). No setting loosens it, and `"use no memo"` hides nothing
  ([retired source](https://github.com/kamp-us/tea-fabrika/blob/dc2143ffa8e2481efa8d882e0d82360c844724e2/fabrika/packages/libfabrika/src/node/build/compiler.ts)). A real exception would need a new design: there is no
  compiler exceptions ledger since ticket 3660.
- **Designed.** oxlint reports the same findings while a view is written. Each package with React views adds
  `@kalfa/quality/oxlint/react` to its `.oxlintrc.json`: the `react` plugin and the five Compiler rules no default
  category turns on (`react/todo`, `react/invariant`, `react/hooks`, `react/rule-suppression`,
  `react/unsupported-syntax`). An oxlint disable comment quiets lint, never the build.
- **Designed.** No Babel: oxc's native port of the Compiler runs in the build
  ([decision 0038](../../decisions/0038-react-compiler-without-babel.md)). Pin `oxc-transform-react` exactly
  and move it with oxlint, since both come from one repository.
- **Designed.** A program whose new code fails the check never loads: hot reload writes `code.failed` with reason
  `compiler` ([retired source](https://github.com/kamp-us/tea-fabrika/blob/dc2143ffa8e2481efa8d882e0d82360c844724e2/fabrika/packages/libfabrika/src/runtime/Code.ts)).

### What a view writer meets

- **Designed.** A view never reads the clock or a random number, in render or in a handler it passes down. The
  Compiler's purity check fails the build. A view sends a press with no time, and the step that handles it reads the
  clock.
- **Designed.** A small lint rule refuses `Date`, `Date.now` and `performance.now` in a view file, since the purity
  check misses a clock read in a component's own click handler.
- **Designed.** Refs are read only in effects and handlers, never in render. oxlint's `react/refs` blocks, and the
  Compiler skips a function that breaks it, which fails the build.
- **Designed.** Nothing changes after render: props, data, a hook's value and anything passed to JSX. oxlint's
  `react/immutability` blocks.
- **Designed.** A view draws the data its window hands it and sends presses through it
  ([retired source](https://github.com/kamp-us/tea-fabrika/blob/dc2143ffa8e2481efa8d882e0d82360c844724e2/fabrika/programs/counter/src/window.tsx), `WindowProps`).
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
- The retired check matched oxlint's React rules to Compiler findings on 22 planted views (`kalfa/quality/fixtures/react-compiler/`),
  not on real panes. Five kinds of mutation and a dropped hook result stay silent in both.
- Whether React's own advice, to not fail production builds on a finding, costs us a merge on a Compiler gap. None
  has happened yet.
