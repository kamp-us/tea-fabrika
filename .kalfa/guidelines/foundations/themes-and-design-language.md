---
summary: How fabrika's look is built and named, from the design language, tokens, fonts and color meanings to the themes a person brings.
---

**Approved 2026-12-06.** Carries the design approved on 2026-10-30, 2026-11-01, 2026-11-02 and 2026-11-07, in today's words.

How fabrika's look is built and named, and how a person brings their own colors: the design language's levels, the
tokens, fonts, color meanings, and themes. The design package holds the tokens both versions read. Each rule says
**Built** when `fabrika/` or the design package it reads has it, or **Designed** when it is decided with no code yet.

```text
a theme, traced (designed)
~/.fabrika/fabrika.toml       theme = "nord-fabrika"
import base16-nord.yaml       3 colors read under their floor; import saves nord-fabrika.toml with a [repaired] table
load                          the check finds nothing left to move; every pane and terminal repaints, no restart
the status bar, once          "Imported Nord as nord-fabrika: 3 colors changed to stay readable"
```

## Principles

- **Quiet, and accessible, and neither gives way.** WCAG 2.2 AA holds with no setting; a preference only goes above
  it.
- **A token means one thing.** Two tokens may share a value; one token never serves two jobs.
- **Color is never the only cue.** A letter, a shape or a word says the fact; color decorates.
- **A theme is the person's.** A repo never sets colors for someone else's eyes.
- **The code is the source,** and every other view of the design is made from it.

## Rules

### The levels

- **Designed.** The design language has five levels: principles; foundations (color, type, motion, icons, layering,
  words, and keys); tokens; components, the chassis's named parts; patterns and guides, how parts combine for one task.
  A program's own page is product, outside the design language. The principles level is the family language, the
  brand the whole family shares (kalfa, fabrikalfa and fabrika); the levels under it follow from it.
- **Designed.** A part's guideline lives as doc tags on the part in the design package, and a sync makes its page.
  The props table and the code example are generated, never written by hand.

### Tokens

- **Built.** Tokens come from one data source: one TOML file per color token in the design package, each naming its
  step per look, what it sits on and the contrast it must reach there. The build writes the CSS, the component
  library's mapping and the themes' colors.
- **Built.** Two looks, `fabrika` (dark) and `fabrika-light`, and the window follows the system's look.
- **Built.** Text reaches 4.5:1 and a needed state 3:1 on every background it sits on, in both looks, checked by
  tests. A line or fill token is never used as text.
- **Built.** Text has two gray steps only, the strong one for titles and main lines and one quiet step for the rest.
  Rank comes from weight and size, not a third gray.
- **Built.** Focus is one gray token in both looks. The accent's fill and its text are two tokens.
- **Built.** Each token file names its tier and its owner: primitive (a Radix step, which no program reads), global (a
  meaning every program reads), shared (a state set two or more parts repeat), or component (one part's own).
- **Designed.** Names follow `category-subcategory-item` for a global token and
  `part-piece-variant-category-state-interaction` for a part's, in one rename. Code never reaches a primitive; lint
  holds it.
- **Designed.** No raw color outside the token files, no mix or opacity applied to a token, and every animation has a
  reduced-motion twin.
- **Built.** The owner reviews every change to the token files and their laws while the system settles.

### Type

- **Built.** The top bar, the status bar and each pane's title bar are monospace, like a terminal's status line.
- **Designed.** A program's view and what opens over the panes use the sans. Monospace is only for what a person
  types. fabsh's pane is the one exception: it is one fixed-width font at one size, the person's own, like an old
  school terminal ([fabsh's screen](../programs/fabsh-screen.md), decided 2026-12-15).

### Color meanings

- **Designed.** The accent says only "your turn". Done, running and stuck are the state colors. The six pipe colors
  mark pipes and nothing else. Closed has no hue: it is the quiet gray, and the word says closed.
- **Designed.** Every actor gets a color, people and agents alike: a person holds a hue, and everything they started,
  and what those started, wears a shade of it, with no state hue and no accent
  ([0151](../../decisions/0151-an-actors-color-comes-from-the-person-who-started-it-a-hue-per-person-and-a-shade-for-each-thing-they-started.md),
  decided 2026-12-16). An actor nobody started has no hue. The color sits on the actor's name, its mark and its
  presence label, and the name is always written beside it.

### Themes

- **Designed.** A theme is one TOML file in the person's `~/.fabrika/themes/`, picked by `theme = "<name>"` in
  `~/.fabrika/fabrika.toml`. No line means `fabrika`.
- **Designed.** A theme is a full set of named colors; nothing is worked out from two inputs while the app runs. It
  sets only global tokens; a part's tokens follow them.
- **Designed.** Two ways in. A Radix pick, a gray and an accent, is the default way; the token build checks every pick
  ahead of time, so a pick always passes. A Base16, Base24 or Ghostty file is the other way: it is read in its own
  format, mapped in once at import, and keeps its own colors. An import that changes a color saves `<name>-fabrika`,
  never under the upstream name, with a `[repaired]` table that says what changed and why.
- **Designed.** The `themes` program picks with a live preview, imports a file, and says before a pick what would
  move.
- **Designed.** `theme-fix = "nudge"`, the default, repairs a theme at load: lightness only, in OKLCH, on text, icon
  and border colors, never a background, with the smallest move that reaches the floor. Past its cap a token uses
  fabrika's own value and says so. It never rewrites the person's file. `theme-fix = "off"` shows the theme as written,
  with the same warnings. It covers app colors, terminal text per cell and the cursor.
- **Designed.** `theme-contrast` sets the text floor, from 4.5 up to 21, never lower. Text needs that floor and APCA
  Lc 60; non-text needs 3:1 and Lc 15. One contrast function serves the token build and the nudge.
- **Designed.** Under the system's forced colors, the person's theme is dropped and the system's colors win.
- **Designed.** A theme swaps live, at the next paint, with no restart, and the last theme paints first at start. A
  program never sees a theme file; it reads the tokens.
- **Designed.** A file that does not decode is not applied: the app keeps `fabrika` and says why, once, at load. There
  is no prompt on opening the app.

## What this page cannot tell us

- Whether anyone wants a brought theme, and whether the nudge feels like the app overruling the person.
- How big the nudge's cap is; it waits on kept fixture themes.
- How Radix pipe washes look on a warm brought theme.
- The contrast numbers come from computed values, not screen readings, and no screen reader has run on any of it.
