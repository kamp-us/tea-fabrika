---
summary: How makers give a family of tools one design language, and what that means for a language read by people and agents alike
---

# How makers give a family of tools one design language

Step 2 of the guidelines study for the Fabrika family's design language: today's Fabrika, new Fabrika, fabrikalfa
and kalfa. The question: **how do the makers make several products feel like one family, and what changes when half
the readers are agents?** The study's other inputs are the
[family direction brief](fabrika-family-direction.md) and the closed
[family map](https://github.com/kamp-us/tea-fabrika/issues/3076).

Each quote below was checked against the page as fetched on 2026-12-01. A claim whose page could not be read is marked
**not verified** and carries no quote.

## What the makers agree on

1. **A family is recognized by shared rules, not by a shared logo.** A matched type family carries one voice across
   very different jobs (IBM Plex, Vercel's Geist), and an app's structure, not its mark, tells you where you are.
2. **Quiet is a rule about attention, not a taste.** Only what needs the reader gets weight; the rest recedes (Linear),
   and color is never the only cue (WCAG).
3. **Show the state of the work, always.** The first usability heuristic, and the reason a dimmed screen must still
   say what is going on (NN/g).
4. **Make the unit of work a visible object.** A command with its output (Warp), a chain of devices that folds to a
   title bar (Ableton).
5. **Working together means seeing each other.** Presence is context, not decoration (Figma, Dynamicland).
6. **Agents are now users too**, and their experience is designed, not left to chance (Netlify's agent experience).

The makers agree on 1 to 5 for people. Nobody found here designs one language for people and agents reading the same
work. That gap is the study's opening, and also its risk: no maker has tried it, so nothing here proves it works.

## The makers

| Maker                     | What it teaches                                        | What does not carry over                         |
| ------------------------- | ------------------------------------------------------ | ------------------------------------------------ |
| Linear                    | Weight follows the task; navigation recedes            | One product, one kind of reader                  |
| IBM Plex                  | A type family built for "mankind and machine"          | A corporate brand, not a working tool            |
| Vercel Geist              | A sans and mono pair made as one family for developers | Web-first; no shell or agent reading             |
| NN/g, heuristic 1         | Always say what is going on                            | Says nothing about who else is reading           |
| WCAG 1.4.1                | Color is never the only cue                            | A floor, not a language                          |
| Warp                      | A command and its output are one unit                  | A terminal only; no crew, no pipes between tiles |
| Figma                     | Others' cursors and selections are context             | Presence of people only, not agents or programs  |
| Netlify, agent experience | Agents are users; design what they meet                | No visual or brand side                          |
| Apple HIG                 | One language across devices                            | **Not verified:** pages did not render           |
| Plan 9's acme             | Window system, shell and editor in one                 | **Not verified:** the paper did not parse        |
| Bloomberg Terminal        | Hide complexity; change should look unchanged          | **Not verified:** the page refused the fetch     |

### Linear

> "Don't compete for attention you haven't earned"

> "While the parts central to the user's task should stay in focus, ones that support orientation and navigation
> should recede."

From [behind the latest design refresh](https://linear.app/now/behind-the-latest-design-refresh), 2026-03-12. Linear
dimmed its sidebar "a few notches" so the work area leads.

### IBM Plex

> "IBM has always served as a medium between mankind and machine. Between the natural and the engineered."

From [Plex's concept page](https://www.ibm.com/plex/concept/). The closest prior art for a family read by people and
machines, though IBM meant hardware, not agents.

### Vercel Geist

> "The family combines readability, precision, and a restrained visual style inspired by Swiss design."

> "Geist Mono prioritizes readability in code and tabular content."

From [vercel.com/font](https://vercel.com/font). Sans, mono, serif and pixel cuts in one family.

### NN/g, visibility of system status

> "Ideally, systems should always keep users informed about what is going on, through appropriate feedback within
> reasonable time."

From [NN/g](https://www.nngroup.com/articles/visibility-system-status/). The check on quiet: a quiet screen still
says what is happening, it just says it softly.

### WCAG 1.4.1, use of color

> "Color is not used as the only visual means of conveying information, indicating an action, prompting a response,
> or distinguishing a visual element."

From [Understanding 1.4.1](https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html).

### Warp

> "A Block groups commands and outputs into one atomic unit."

From [Warp's blocks docs](https://docs.warp.dev/terminal/blocks). The fabsh guideline round of 2026-11-14 cited the
same line for "one line, one answer, one state word".

### Figma

> "We show the cursor and selection of all active participants because it provides important context."

From [Multiplayer editing in Figma](https://www.figma.com/blog/multiplayer-editing-in-figma/), 2016.

### Netlify, agent experience

> "Agent Experience is the holistic experience AI agents will have as the user of a product or platform."

From [netlify.com/agent-experience](https://www.netlify.com/agent-experience/). Netlify says it coined the term in 2025.

## From outside software

### Ableton Live's racks: a music tool

> "When all of a Rack's views are hidden, its title bar will fold into the view column, making the entire Rack as slim
> as possible."

From [Live 12's manual](https://www.ableton.com/en/live-manual/12/instrument-drum-and-effect-racks/). **Teaches:** a
chain of devices stays in its place when folded, so you keep the whole and work on a part. That is the folding idea
the owner named as a "whoa" moment. **Does not carry over:** audio runs one way at one rate; programs and agents talk
both ways, wait and fail.

### Dynamicland: a room, not a screen

> "So, instead of a personal computer, this is a communal computer, designed for entire communities to work together
> in person."

From [Dynamicland's 2024 intro](https://dynamicland.org/2024/Intro/). **Teaches:** working together starts from being
present in the same place with the same thing in hand. **Does not carry over:** it needs a physical room and
projectors; ours is a shared screen and a shared record.

### The dark cockpit: an airliner

Airbus's cockpits light an indicator only where a crew must act. **Not verified:** the Airbus document was too large to
fetch, and the other sources found were secondary. **Teaches, if it holds:** dark means normal, so a light always means
something. **Does not carry over:** a cockpit has a fixed panel; our screens change shape with the work.

## Where this clashes with our goals

- **Quiet against live.** The makers' quiet (Linear, the cockpit) and the wish for a screen that feels alive pull
  apart. Movement draws the eye: it has to be earned the same way color is.
- **One language against each tool's own words.** A shared language must not mean shared nouns: the
  [family map](https://github.com/kamp-us/tea-fabrika/issues/3076) keeps each context's words apart.
- **Two readers.** No maker here shows a human view and an agent view built from one record. The idea is ours and
  untested.

## What this cannot tell us

- How today's Fabrika measures against these makers. That is the baseline step of the study, from today's screens.
- Whether people recognize a family from shared rules alone. Only a test with readers settles it.
- Apple's, Bloomberg's, acme's and the cockpit's own words: their pages could not be read here.
