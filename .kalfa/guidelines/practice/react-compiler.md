---
summary: How a view in fabrika/ is written so the React Compiler can compile it, and how the build holds that with one check and one way out.
---

**Approved 2026-12-06.** Carries the design approved on 2026-11-02, 2026-11-03 and 2026-11-05, in today's words.

How a view in `fabrika/` is written so the React Compiler can compile it, and how the build holds that: the check, its
one way out, and the rules a view writer meets. React's own
[Rules of React](https://react.dev/reference/rules) are the base. The words are the
[Program](../../../kalfa/program/GLOSSARY.md) glossary's. Each rule says **Built** when `fabrika/` has it, or
**Designed** when it is decided with no `fabrika/` code yet.

```text
one view saved, traced (fabrika/)
the build          every .tsx file goes through oxc's native port of the Compiler; there is no Babel
the check          each function compiled or skipped, with the reason and line, and each clock read in render
a skip             the build fails and names the function and the Compiler's reason
"use no memo"      fails too, unless compiler-ledger.json holds the owner's row for that function
pnpm lint:compiler the same check over fabrika/**/*.tsx, with no bundle
a hot reload       code that fails the check writes code.failed (compiler) and never loads
```

## Principles

- **Strict, with one way out.** Every finding fails the build, in every repo, always. A false alarm is a bug to fix,
  never a reason to loosen the rule.
- **Render is pure.** The same data and the same view state draw the same output.
- **Memoizing is the Compiler's job.**

## Rules

### The check

- **Built.** Every Compiler finding fails the build: a skipped function, a purity finding, a directive with no row, a
  row with no directive, and a component that draws JSX yet did not compile with no word from the Compiler. No
  setting loosens it (`fabrika/packages/libfabrika/src/node/build/compiler.ts`).
- **Built.** The one way out is `"use no memo"` in the function plus a row in `compiler-ledger.json` that says why.
  The owner adds a row, in a change of its own. The file starts empty and only shrinks (decided 2026-11-03).
- **Built.** The build owns the check, and `pnpm lint:compiler` runs the same function with no bundle, so both fail on
  the same findings.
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
- **Designed.** Refs are read only in effects and handlers, never in render. oxlint's `react/refs` blocks, and the
  Compiler skips a function that breaks it, which the check already fails.
- **Designed.** Nothing changes after render: props, data, a hook's value and anything passed to JSX. oxlint's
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
- The purity check is a Compiler option React's pages do not describe. A later version could rename it; the check's
  planted test fails loudly if so.
- Whether oxlint's React rules match the Compiler's own checks was not run, and they are not set in `.oxlintrc.json`
  today.
- Whether React's own advice, to not fail production builds on a finding, costs us a merge on a Compiler gap. None
  has happened yet.
