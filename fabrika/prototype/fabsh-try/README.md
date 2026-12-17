# fabsh-try, a throwaway prototype

Not product code. It answers one question for the screen study
([How is fabsh drawn on the screen?](https://github.com/kamp-us/tea-fabrika/issues/3570)): what does fabsh feel like
as a real terminal program? It has no tests and no dependencies, and nothing imports it.

```sh
node fabrika/prototype/fabsh-try/fabsh-try.mjs            # every step prints as its own row (ruled 2026-12-16), the family colors (decision 0151)
node fabrika/prototype/fabsh-try/fabsh-try.mjs --fold=on  # the older way: a flow's steps fold into its newest row
node fabrika/prototype/fabsh-try/fabsh-try.mjs --two      # t7 and t8 work at the same time, so their steps come in turns
node fabrika/prototype/fabsh-try/fabsh-try.mjs lines      # plain lines: nothing above the prompt ever changes
node fabrika/prototype/fabsh-try/fabsh-try.mjs --color=tokens   # the token values from this branch, dark look
```

At its prompt: `help`, `# hello @scout`, `@t7 fix`, `log @t7`, `ps`, `color off|state|names|accents|all|rich|tokens|tokens-light|family|family-light`,
PgUp for look-back, Ctrl+D to leave. `drive.mjs` and `tokens-check.mjs` run it inside a private tmux server and save
what the screen shows.

## Completion, added 2026-12-16

Tab fills what is sure, and a second Tab shows the list. A faint guess comes from your own earlier lines, and Right
takes it. Enter runs only what is in the line. Three switches let a person compare, and two more show a busy room. Each is a flag and also a typed
word at the prompt:

- `list below|over|row|inline`: where the open list sits. `below` is the start: the waiting questions stay above
  the prompt and the list sits under it, as bash, zsh and fish do. `over` puts the list in place of the questions,
  `row` adds one row above the prompt, and `inline` puts it on the prompt line. Ctrl+T steps through them.
- `open tab|at|all`: the list opens only on Tab, by itself after `@`, or by itself at any word.
- `guess room|own|off`: where the faint guess comes from. `room` is the start: the person's own lines first, then the
  lines other people ran in the room, newest first, and a guess from the room says whose line it was. `own` uses only
  the person's lines, and `off` shows none. A guess leaves off a new name that is taken by now, so it ends at `as`
  (ruled 2026-12-16).
- `fold off|on`: `off` is the start. Ruled by the owner on 2026-12-16: in the first run every step of a flow prints as
  its own row, and nothing is folded. `on` is the older way, kept to compare.
- `pick cycle|top`: what Tab does on an empty line. `cycle` is the start. Ruled by the owner on 2026-12-16: each Tab
  fills the next waiting question's answer and lights its row, Shift+Tab goes back, past either end is the empty line
  again, Escape clears, and Enter sends what is in the line. A hand-typed answer lights its row too. When more wait
  than have a row, the rows slide. `top` is the older way, kept to compare: Tab fills the answer to the top waiting
  question, and a second Tab does nothing.
- `busy` and `questions N`: `busy` makes new flows stop at a question for the person until five wait. At most three
  waiting questions get a row above the prompt, oldest first, and the last row counts the rest (ruled 2026-12-16).
  `questions N` changes the three.

A capital is not a switch. Tab forgives it and writes the real name, and Enter is exact: `@Scout` is refused with one
guess.

```sh
node fabrika/prototype/fabsh-try/fabsh-try.mjs --list=row --open=at
node fabrika/prototype/fabsh-try/complete-check.mjs       # 38 cases in a private tmux server; name cases to run a few
```

`land` is refused at Enter here. It is in the table so that its flags can be completed. Ruled by the owner on
2026-12-16: where the list sits and how it opens are each a real setting, with no pick between their values yet, and
a capital is never a setting. The faint guess draws on the room's lines, not only the
person's own. The start values here (below, Tab) are nobody's decision.

The colors: `family` is the start. A person holds a hue, and what they started wears a shade of it (decision 0151).
The four families and their shades are the theme lab's measured picks for the dark look. `rich` is the terminal
theme's own colors, as before.

## What it showed

- **Plain lines are the floor.** Nothing above the prompt changes, so any terminal and any log can hold it.
- **A fold hides a failure, and it comes apart with two flows.** With `--fold=on` a flow's steps fold into its newest
  row, and `ci: passed +7 earlier` sat over the failed step at 01:44. With `--two --fold=on` the steps of two flows
  come in turns, and 19 steps still took 14 rows, some with `+1 earlier` and some without. So the first run prints
  every step as its own row (ruled 2026-12-16).
- **Typing holds while rows print.** A line typed one letter every 55 ms stayed whole while 18 rows printed above it,
  with the fold on and off. Paste, faster typing and a resize while typing were not tried.
- **Look-back is the full-screen view.** PgUp opens the same facts on the alternate screen. With `--fold=on` a fold
  opens in place there. The history above the prompt is intact afterward.
- **A printed row cannot be repainted.** A color that must leave again (a state, your turn) can only sit on the rows
  above the prompt and in look-back, and with `--fold=on` on the newest row. A color that stays true (who, which
  flow, a result at that moment) can stay in the history. Ruled by the owner on 2026-12-16: in a row that never changes,
  `running` and `started` print plain, and an end result such as `passed` or `failed` keeps its color.
- **The grammar is the settled one.** `#` says to the room, `@name` first sends an input, and a bare name is refused
  with one guess (decision 0150).

## What it cannot tell us

Nobody ran it in the app's own tile or with a screen reader. The open list is one row with no description beside
a candidate, and a resize while a list is open is not handled. The cast and the run are scripted. The colors in
`tokens` mode are exact values, so there a person's own terminal theme does not decide.
