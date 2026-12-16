# fabsh-try, a throwaway prototype

Not product code. It answers one question for the screen study
([How is fabsh drawn on the screen?](https://github.com/kamp-us/tea-fabrika/issues/3570)): what does fabsh feel like
as a real terminal program? It has no tests and no dependencies, and nothing imports it.

```sh
node fabrika/prototype/fabsh-try/fabsh-try.mjs            # live mode, the family colors: a hue per person (decision 0151)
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
- **Live mode reads better.** Only the newest row may change, and only while it is still the newest. A flow's steps
  fold into that one row (22 rows against 43 in lines mode for the same run).
- **Look-back is the full-screen view.** PgUp opens the same facts on the alternate screen, where a fold opens in
  place. The history above the prompt is intact afterward.
- **A printed row cannot be repainted.** A color that must leave again (a state, your turn) can only sit on the newest
  row, the rows above the prompt and look-back. A color that stays true (who, which flow, a result at that moment)
  can stay in the history.
- **The grammar is the settled one.** `#` says to the room, `@name` first sends an input, and a bare name is refused
  with one guess (decision 0150).

## What it cannot tell us

Nobody ran it in the app's own tile or with a screen reader. The open list is one row with no description beside
a candidate, and a resize while a list is open is not handled. The cast and the run are scripted. The colors in
`tokens` mode are exact values, so there a person's own terminal theme does not decide.
