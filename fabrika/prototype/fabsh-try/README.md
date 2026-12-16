# fabsh-try, a throwaway prototype

Not product code. It answers one question for the screen study
([How is fabsh drawn on the screen?](https://github.com/kamp-us/tea-fabrika/issues/3570)): what does fabsh feel like
as a real terminal program? It has no tests and no dependencies, and nothing imports it.

```sh
node fabrika/prototype/fabsh-try/fabsh-try.mjs            # live mode, the rich colors
node fabrika/prototype/fabsh-try/fabsh-try.mjs lines      # plain lines: nothing above the prompt ever changes
node fabrika/prototype/fabsh-try/fabsh-try.mjs --color=tokens   # the token values from this branch, dark look
```

At its prompt: `help`, `# hello @scout`, `@t7 fix`, `log @t7`, `ps`, `color off|state|names|accents|all|rich|tokens|tokens-light`,
PgUp for look-back, Ctrl+D to leave. `drive.mjs` and `tokens-check.mjs` run it inside a private tmux server and save
what the screen shows.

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

Nobody ran it in the app's own tile or with a screen reader. The cast and the run are scripted. The colors in
`tokens` mode are exact values, so there a person's own terminal theme does not decide.
