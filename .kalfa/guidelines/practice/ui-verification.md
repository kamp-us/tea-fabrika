---
summary: How a change to what a person sees is checked before the owner looks, which layer checks what, when a check may block and which layouts it covers.
---

**Approved 2026-12-06.** Carries the design approved on 2026-11-07 and 2026-11-11, in today's words.

How a change to what a person sees is checked before the owner looks: which layer checks what, when a check may
block, which layouts and states every check covers, how a check drives a window, what is exam, when a model may judge,
and where a person's eyes go. How a pull request shows its shots is in
[changing the product](./changing-the-product.md), and when a check may
block is [rules and records](./rules-and-records.md)' R8. The rules are designed. [The retired implementation](https://github.com/kamp-us/tea-fabrika/tree/dc2143ffa8e2481efa8d882e0d82360c844724e2/fabrika/apps/fabrika/e2e) records the earlier behavior.

```text
one change traced: a mode's status bar gains "Esc leaves" (designed)
1 tokens     the contrast law reads every color the CSS draws as text     the quiet gray on its ground: 2.14:1, blocks
2 states     the program's laws: in the mode, the status bar names it      pass
3 tree       a Tab walk at each layout reaches every part the hint names   one part never reached: advises
4 layout     at 1024x700, is any must-read text cut?                       the hint cut with "…": advises
5 images     not run yet                                                   skipped, and says so
6 judge      not run yet                                                   skipped, and says so
7 a person   sees only what 1 to 6 did not explain, and rates each finding fix or noise
```

## Principles

- **Check the data first and the pixels last.** Pin each bug at the lowest layer that can say it.
- **Block only what is measured near zero false alarms; the rest advises.**
- **Every layout and every content state, in both looks, every time.**
- **A check presses what a person presses.**
- **What a check compares against is exam.** Nobody approves their own.
- **A person looks where no law explains, and at the critical tasks.**

## Rules

### Seven layers

- **Designed.** A check reads the most structured thing that can show the bug, cheapest and surest first: 1 tokens,
  2 the program's states, 3 the page's tree and ARIA, 4 each part's box, 5 golden images, 6 a model judge, 7 a person.
  A pixel check only says "different", never "wrong".
- **Designed.** When a person, a shot or a model finds a UI bug, its fix lands with a law at the lowest layer that
  would have caught it.

### When a check blocks

- **Designed.** A check starts as advice. One kind is promoted to block when its own record shows no false alarm in at
  least 300 clean checks, and it caught every planted break of its kind (decided 2026-11-07). Promoting one is an exam
  change, the owner's call.
- **Designed.** "Needs review" is not a fail. A check that cannot be sure, such as axe's incomplete result, goes to
  the person as advice. A skipped check never looks clean.
- **Designed.** A known issue is suppressed narrowly, by a fingerprint that holds only enough to name it, and a
  suppression is an exam change.
- **Designed.** Golden images advise until their flake rate is measured on our own runs.

### Layouts and states

- **Designed.** Every check covers eight layouts: one pane filling the window, two side by side, two stacked, a 2x2
  grid, a small app window of about 1024x700, 200% text zoom on the 2x2 grid (WCAG 1.4.4), the smallest pane the
  window manager draws open, and one pane at 400% zoom in a 1280-wide window, with no sideways scroll (WCAG 1.4.10).
  A terminal pane is exempt from the last (decided 2026-11-07).
- **Designed.** The four pane layouts run at both window sizes. Content states are not layouts: each window's tests
  list its empty state, a very long name and a long list, and run them in the 2x2 grid. Both looks apply to all of it.
- **Designed.** Must-read text is never cut, and an ellipsis is a cut. Text a person needs wraps or moves. Only a part
  whose full text is said elsewhere may end in "…", such as a long pane name said whole in its region's name.
- **Designed.** The shot run refuses to finish with a cell of the grid missing, and records a skip for any cell a
  check did not reach.

### A check presses what a person presses

- **Designed.** A check drives a window only through real input: keys, the pointer, the palette. No `.focus()`, no
  `dispatchEvent`, no `evaluate` that changes the page. Every promise a window makes in words, such as "tab to it" or
  "Esc leaves", has a check that does exactly that.
- **Designed.** A lint rule on end-to-end and shot files refuses `.focus(`, `.dispatchEvent(` and a page-changing
  `evaluate`, advising until its false alarms are measured.
- **Designed.** Component tests use Testing Library, queried by role and name; a control with no accessible name fails.
  Layout, focus rings and the real accessibility tree stay with Playwright.

### The exam

- **Designed.** Every file a UI check compares against is exam: an ARIA snapshot, a layout spec, a golden image, a
  planted break, a judge's rule row, a suppression. The one agent that writes a pull request's laws writes them in its
  laws commit, and no build commit touches one
  ([decision 0096](../../decisions/0096-one-agent-writes-the-laws-and-the-build.md)).
- **Designed.** A golden image is recorded as "received" by the run, and only the owner's yes makes it "approved". CI
  never updates a snapshot.

### A model judge

- **Designed.** A model looks at one shot and answers one narrow rule row, never taste. It answers holds, breaks with
  where and why, or cannot tell, which never counts as a pass.
- **Designed.** A judge runs only once it is measured on clean and planted shots. A row under 10% false alarms
  advises; none blocks for now. A row leaves the judge once a law states it.

### A person's look

- **Designed.** The owner's look is aimed: the shots no layer explained, each with the layer that flagged it, every
  new screen, and a short list of critical tasks where a slip does harm, such as approving the wrong pull request,
  missing a question, or typing into the wrong pane. There is no weekly open look (decided 2026-11-11).
- **Designed.** Each look ends in a rating per finding, fix or noise, kept as a fact. A screen reader run is a
  person's job too, once per change to status messages or to what a region says on entering.

### What is recorded

- **Designed.** One record per check, state, layout, size and look: the check, its layer, the exam's hash, whether it
  could block, its verdict, the shots by hash, and the renderer (Electron, OS, scale and fonts). A judge's run adds its
  model, prompt hash and typed answer. Shot images stay deletable.

## What this page cannot tell us

- No check here has been measured on our app; every false alarm number is someone else's.
- The five bugs behind the design came from two changes on one night, a small sample.
- Eight layouts in two looks is 16 renders a state. Whether that fits a pull request's time budget is untested.
- Whether an aimed look misses what an open look would find. A month of rated findings tells.
- No screen reader has run.
