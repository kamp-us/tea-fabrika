# q4-control

Prediction: a plain pointer that stores the line number and section name, not the words, will still land on the decision after a reword.
It will not pick the appendix copy, because the copy sits in another section.

## What ran

Command, from `lab/`, after `npm install` only (the test needs none of the setup scripts):

```sh
npx vitest run findings/v1/late/q4-control
```

Saw: 1 file passed, 2 tests passed, vitest 5.1.2.

The control gives each paragraph a plain id when it is added (`p1`, `p2`, ...) and the pointer is that id. It reads
revision 6 from `study/futures/moment/input.json`, moves the storage line to the end, adds `Appendix` and a copy of
the line, then rewords the first line.

- Test 1: lookup by id gives one hit, the reworded line, above the `Appendix` heading. It does not pick the copy.
- Test 2: a search for the old words gives one hit, and it is the copy under `Appendix`. So the plain search fails
  where the plain id holds.

The prediction said "line number and section name". I built an id instead, since a line number breaks on the move
at revision 7. The outcome matches the prediction: no pick of the copy.

It imports nothing from `moment/builder` or `moment/skeptic`.

## What this cannot show

It cannot show what happens when the text has no ids to begin with (a pasted document, or an editor that makes a
new id on reword or on cut and paste), which is the case a quote pointer is for.
