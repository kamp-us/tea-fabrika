---
summary: What happens to running processes when a program's code changes, what swaps, what a process keeps, what a bad save does and what a person sees.
---

**Approved 2026-12-06.** Carries the design approved on 2026-11-01, in today's words.

What happens to running processes when a program's code changes: what swaps, what a process keeps, what a
bad save does, what a person sees, and where it is off. The words are the [Program](../../../kalfa/program/GLOSSARY.md)
glossary's. A live setting is not hot reload: its new value reaches a process as an input, and hot reload swaps code
([the glossary map](../../glossary/GLOSSARY-MAP.md)). The rules are designed. [The retired implementation](https://github.com/kamp-us/tea-fabrika/tree/dc2143ffa8e2481efa8d882e0d82360c844724e2/fabrika/packages/libfabrika) records the earlier behavior.

```text
one save, traced (retired app; what the pane shows is designed)
save counter's file       the build bundles and hashes it; the brain writes code.loaded {program, hash, was, from: watch}
counter-1's next message  it takes the new code between two messages; its state decodes, so it stays
counter-2's next message  its saved state does not decode: code.refused (shape); it keeps its old code
counter-1's pane          a quiet "new code" in its title bar, gone at the next key
counter-2's pane          "New code can't read this state" and Restart, until pressed
a save with a typo        code.failed (bundle), with the line; nothing reaches a process
```

## Principles

- **New code, same session.** A save swaps only that program. The app, the brain and every other program run on.
- **A process keeps its state when the new code can read it,** and never on a guess.
- **A bad save never runs.**
- **Running work keeps running.** What lives outside the part that restarts survives it.
- **You see what changed, and so does the record.**

## Rules

### What swaps

- **Designed.** Saving a program's file swaps only that program, at each of its processes' next step
  ([decision 0006](../../decisions/0006-hot-reload-swaps-one-program.md);
  [retired source](https://github.com/kamp-us/tea-fabrika/blob/dc2143ffa8e2481efa8d882e0d82360c844724e2/fabrika/packages/libfabrika/src/cloudflare/reload.swaps.laws.test.ts), L10).
- **Designed.** A save and a deploy take one path: a new hash arrives, and each process takes it at its next step.
  `code.loaded` says where it came from: `watch`, `deploy`, `boot`, `restart` or `open`
  ([retired source](https://github.com/kamp-us/tea-fabrika/blob/dc2143ffa8e2481efa8d882e0d82360c844724e2/fabrika/packages/libfabrika/src/runtime/Code.ts)).
- **Designed.** A swap waits its turn in the process's inbox, between two messages, never inside a step (L3 and L4).
  A swap that went around the inbox once let two old steps write the old shape over the new, with every entry still
  looking fine.

### State across a swap

- **Designed.** A process keeps its state when the new code's schema decodes it. When not, that one process refuses the
  swap with `code.refused`, keeps its old code, and its pane offers Restart; other processes of the same program
  that fit, swap ([retired source](https://github.com/kamp-us/tea-fabrika/blob/dc2143ffa8e2481efa8d882e0d82360c844724e2/fabrika/packages/libfabrika/src/runtime/ProcessStore.ts)).
- **Designed.** Before the first release, a Restart after a refusal starts the process fresh, and nobody writes an
  upgrade for the old shape
  ([decision 3154](../../decisions/3154-before-the-first-release-a-saved-shape-change-wipes-the-data.md)).

### A bad save

- **Designed.** A save that does not bundle, fails the [React Compiler](../practice/react-compiler.md) check, throws as
  it loads, has a bad name or is too large writes one `code.failed` with its reason. It is never selected or started
  on, also after a restart ([retired source](https://github.com/kamp-us/tea-fabrika/blob/dc2143ffa8e2481efa8d882e0d82360c844724e2/fabrika/packages/libfabrika/src/cloudflare/reload.walks.laws.test.ts), L8).
- **Designed.** A step that dies after a swap is a defect like any other: the process stops, and its restart policy
  starts it again on the current code, as the Program glossary's restart says. No rollback to the old code.

### Running work

- **Designed.** A change to libfabrika restarts workerd, which loses nothing. A change to Electron's main process
  restarts it, and the brain does not stop. Hands restart with their terminals in a process of their own, as VS Code
  keeps them.
- **Designed.** Each loaded build holds memory in local workerd, so local workerd restarts when it passes its memory
  mark, which loses nothing.

### What a person sees

- **Designed.** A swap shows a quiet word and an icon in that pane's title bar, gone at the next key. A refusal or a
  failure stays until a person acts on it, with Restart. Words and a shape carry it, never color alone (WCAG 1.4.1).
- **Designed.** An agent sees the same facts, the `code.*` entries, through its tools.

### What is recorded

- **Designed.** Every entry a process writes carries the build that wrote it, and every build has an earlier
  `code.loaded` ([decision 0013](../../decisions/0013-records-carry-their-build.md); L9). Which code made a record
  is the one fact that cannot be worked out later.
- **Designed.** A window's hello carries its own build, so a bug report from a tab names the code it ran.

### The window

- **Designed.** A window takes a program's new view code from the brain by hash, never from Vite, since a browser tab
  on Cloudflare has no dev server. It keeps a pane's view state when the new view can read it, and rebuilds only that
  pane when it cannot, so an open draft survives a swap.

### Where it is off

- **Designed.** A cloud deploy never watches files. New code reaches it only by a deploy the owner said yes to, after
  `alchemy plan`. The swap itself is the same.
- **Designed.** A ticket's pipeline keeps the build its steps started with until it ends, so its result says which
  code judged it. Other programs still swap.

## What this page cannot tell us

- No window has swapped a view, no hands have restarted, and no pipeline ran across a swap.
- Whether people want a refused process to restart by itself in development.
- `@kalfa/program` has no hot reload yet. Its named states find a state that no longer fits at the first read, as a
  defect, not at the swap, and which of the two wins is an open question.
- Cloudflare does not say when it drops a loaded build from memory.
