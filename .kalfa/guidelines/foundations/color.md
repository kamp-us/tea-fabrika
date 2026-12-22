---
summary: How fabrika uses color on screen, which Radix step does which job, the one control that may wear the accent, and how a pipe is marked.
---

**Approved 2026-12-06.** Carries the design approved on 2026-11-01, 2026-11-02 and 2026-11-08, in today's words.

How fabrika uses color on screen: which kinds of color exist, which Radix step does which job, the one control that
may wear the accent, and how a pipe is marked. Tokens, themes and what each color means are on
[themes and design language](./themes-and-design-language.md); the pane's title bar and its mark slot are on
[window and chassis](../components/window-and-chassis.md). This page does not repeat them. It also leans on two of the family
language's principles, "quiet is about attention" and "color is never the only cue", and does not restate them. Each
rule says **Built** when `fabrika/` or the design package it reads has it, or **Designed** when it is decided with no code
yet.

```text
three panes, traced (designed; the plain pane is built)
tracker | ticket      the line's two panes get the first pipe color, sky, and the letter A
                      at rest: sky a2 under each title; focused: sky a3, and the edge in sky
fabsh                 a plain pane: slate a2 at rest, slate a3 focused, a dot in the mark slot
a seventh pipe        sky again, with its own letter G; the letter tells the two sky pipes apart
```

## Principles

- **Every color is one of a few kinds, and each kind brings its own second cue.** Gray is the default. A state color
  comes with its word, a pipe color with its letter, and an actor's color with its name, and an agent's also with its
  mark's shape. An agent's color may reuse a pipe's hue, since it sits only on the agent's name, small mark and name
  tag, never on a wash or an edge; its exact shade may differ, and the brand work in the family language picks it later
  (decided 2026-12-06). A person holds a hue, and an actor they started wears a shade of it ([3635](https://github.com/kamp-us/tea-fabrika/issues/3570#issuecomment-7794284086), decided 2026-12-16).
- **Gray and tint climb the same ladder.** A plain pane goes from subtle gray to active gray; a pipe goes from subtle
  tint to active tint, by the same steps.
- **Every value is a Radix step used for that step's job.** A step used for another job is a bend, written down with
  its reason. A theme a person brings keeps its own colors.
- **Color replaces, it does not add.** Color goes on a part that is already there, never on a new line or box.
- **A few colors, and they may repeat.** A repeat is fine, because the second cue tells the two apart.
- **Numbers check, eyes pick.** Contrast and distance are measured, and a value under a bar is said out loud. Then the
  pick is made by eye, on a real workspace with a plain pane in view.

## Rules

### Steps and their jobs

- **Built.** The steps keep these jobs: 2 a title at rest, 3 a title with focus, 4 the resting pane edge (a bend), 9 the
  focus edge and keyboard ring (a bend), 11 the quiet text, 12 every title, main line and pipe letter.
- **Built.** Each bend is written beside its value in the token files: the dark backdrop below slate 1 (`desk` in the
  themes' color list and `surface-sunken`, today's names), white text on a step 9 fill, the step 4 resting edge, and the
  one slate a9 focus.
- **Built.** The resting pane edge is step 4, which reads about 1.3:1, so it never carries a needed fact. The title
  bar and the focus edge carry them.
- **Designed.** A text token may name a scale and a floor instead of a fixed step, and the token build picks the
  faintest step that passes on every background it sits on. A token may still name a fixed step, as the focus token
  does (decided 2026-11-07).

### The action waiting on you

- **Designed.** The accent goes on at most one control per view, and only while something waits on the person: Save
  once a key is recorded in the keys editor, or the pick on an open question. It goes plain once the person acts or
  cancels. A view with nothing waiting has no accent at all.
- **Designed.** That control's own word says it too, so the accent is never the only cue.

### Pipes

- **Built.** A plain pane's title is slate a2 at rest and slate a3 with focus, and a dot sits in the mark slot.
- **Designed.** A pipe's panes take the same steps in the pipe's color: step a2 at rest, a3 with focus. The pane's box,
  sizes and gaps do not change, no line sits under a washed title, and a folded pane gets the same wash and letter.
- **Designed.** A letter in the mark slot is the second cue: A, B, C, drawn in slate a12.
- **Designed.** Six pipe colors, in this order, so the first pipes sit farthest apart: sky, pink, teal, violet, lime,
  plum. None sits near a state color or the accent, and no warm hue is a pipe color.
- **Designed.** Colors are counted per workspace. A seventh pipe repeats a color and keeps its own letter.
- **Designed.** Pipe colors are Radix alpha steps on every theme, since alpha sits on any ground. A brought theme never
  sets them.
- **Designed.** A pipe pane's focus edge is its own color: a8 in the dark look; in the light look the lowest step from
  a8 up that reads 3:1 on the ground and on the focused wash (pink, violet and plum a9, teal a10, sky and lime a11).
  Pipes are the one exception to the one slate a9 focus; nothing else keeps its own focus steps (decided 2026-11-08).
- **Designed.** Two more edges take the pipe's own color, at the same step in both looks: a7 on a folded pane while the
  pointer is on it, and a11 on the focused pane when the system asks for more contrast ([the old window's
  stylesheet](https://github.com/kamp-us/tea-fabrika/blob/996c7f9/frozen/apps/fabrika/src/window/window.css#L334-L384),
  decided 2026-12-22).

## What this page cannot tell us

- No pipe color is built in `fabrika/`. The six were judged on a mockup by one person, not in daily work.
- Pink and plum are the closest pair; whether a person tells them apart at a glance is unknown. Dropping plum for five
  colors is a small change.
- Violet's focus edge reads 2.92:1 where it crosses its focused title, under the 3:1 bar. Only the built pane can say
  if that passes.
- Whether one accent per view, in many views at once, dulls the top bar's count of what waits on you. Shots of three
  views side by side, each with an action waiting, would settle it.
- No color blindness simulation and no screen reader has run. Display P3 is not weighed; values are sRGB.
