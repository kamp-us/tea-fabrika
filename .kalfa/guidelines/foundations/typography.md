---
summary: How text looks in a program's view and over the panes, with six named text styles, which one leads a block, and how a row squeezes.
---

**Approved 2026-12-06.** Carries the design approved on 2026-11-02, in today's words.

How text looks in a program's view and in what opens over the panes: six named text styles, which one leads a block,
how a heading's look and its meaning stay apart, and how a row squeezes. Fonts, the two text grays, and "monospace
only for what a person types" are on [themes and design language](./themes-and-design-language.md); this page does not
repeat them. Each rule says **Built** when `fabrika/` or the design package it reads has it, or **Designed** when it is
decided with no code yet.

```text
one card, traced (designed): a question waiting on you in the inbox
meta       "Your turn · asked at 10:09"            12, the quiet gray, one line
strong     "Approve plan v1?"                       13/500, and still the h2
term       "Recommended"                            a dt, drawn at meta
heading    "Approve"  95% sure                      15/600: the loudest text in the card
quiet      "Both criteria have a test."             13, the quiet gray
a screen reader hears the h2 first, then "Recommended, Approve"
```

## Principles

- **Every size comes from a text style.** A seventh style is a change to the design package, never a local rule.
- **What you act on leads its block.** The thing a person answers or picks is the loudest text; the question that
  sets it up steps down.
- **Rank by size first, then weight.** Never by a third gray.
- **The text style sets the look; the element sets the meaning.**
- **A meta line is one line, and it gives way before a title.**

## Rules

### The six text styles

- **Designed.** Six text styles, on Manti's sizes at base 13, the same steps as macOS's text styles:
  `title` 22/600, `heading` 15/600, `strong` 13/500, `body` 13, `quiet` 13 in the quiet gray, `meta` 12 in the quiet
  gray, for the metadata line: who, when, how many. It was named `label` until 2026-12-06 and was renamed so it does
  not clash with a ticket's label (decided 2026-12-06). They live in the design package as `textStyles` with the type `TextStyle`.
- **Built.** The design package maps Manti's sizes to 12, 13, 15 and 22 (`--fs-small`, `--fs-body`, `--fs-head`,
  `--fs-title`), and a stylelint rule refuses a font size that does not come from that scale.
- **Designed.** No program's CSS sets a font size, a font weight or a text color. A program spreads a text style onto
  Manti's own `Text` and `Heading` props; Manti gets no new prop.
- **Designed.** Every heading takes a text style. A Manti `Heading` with no size picks one from its level, which draws
  `level={1}` far too large.
- **Designed.** Manti's 14 and 11 get no text style. Prose is `body`, 13 in the strong gray, and so is long
  reading text such as a Markdown page (decided 2026-12-06, from the rule of 2026-11-02). Today's `--fs-prose` at 14 goes once
  nothing reads it.
- **Designed.** Each pair of text styles differs in size or weight, and every style uses one of the two grays, checked
  by a test over the map.

### Which text leads

- **Designed.** In a block a person answers or picks from, the thing acted on takes the loudest style. On a question's
  card, the rec is `heading` and the question is `strong`.
- **Designed.** A block with nothing to act on, such as a card that only says a ticket is running, leads with its title
  at `strong`.

### Look and meaning

- **Designed.** A heading is an `h1` or an `h2` because of the view's outline, never for its size. Levels go in order
  with none skipped, whatever their text styles; a law reads this from the drawn tree.
- **Designed.** A label and its value are a `dt` and a `dd`, drawn by `DescriptionList`, `DescriptionTerm` and
  `DescriptionDetails` in the design package, built from Manti's `Text`. The term is `meta`; the details are `body`
  unless a `textStyle` prop picks another.

### Rows and numbers

- **Designed.** `meta` text never wraps. In a row the meta line ends in an ellipsis before the title loses its first
  words, and the title keeps at least 16 characters, checked at 1024x700 and in a quarter pane.
- **Designed.** Numbers that line up in columns use tabular digits. Line height is Manti's own: 1.5 for most, tighter at
  15 and 22.

## What this page cannot tell us

- No text style is built: `fabrika/` has the size scale and its lint, not the six styles or the description list.
- Whether 13 is big enough for a long ticket body or a long Markdown page, and whether 22 or Linear's 24 is the better
  title. A shot of each may change the rule.
- Whether the trace view's waterfall needs a seventh style; it was read, not built.
- Whether the ranks hold at 200% zoom (WCAG 1.4.4). Manti's sizes reach us in px through the scale.
- No screen reader has heard a card.
