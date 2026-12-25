# Log of `spec-outline`

## Guess, written before reading the reservations spec

I expect an outline to fit the port without a new reply shape: every input answers with one tagged reply, and
every question answers with a list or one item. I expect the hard part to be identity. An item that is moved or
indented must keep its id, its text and its children, so ids must come from the program and never from a path.

What would prove me wrong: a reply the port cannot carry (for example a whole tree with nesting, if the port only
carries flat values), or a move whose failure needs two declared errors at once (a cycle and a missing parent).

I expect the withheld change to be "move a whole item to another outline or restore a removed item", and that a
lost reply in the middle of it will test whether a resend makes a second copy.

## What happened

- The guess held for the port: every reply is one `ok` value or one tagged failure with fields. Checked by hand,
  each row of the three tables against `Reply` in `../../port.ts`. Nothing needs a shape the port lacks.
- I made the tree question flat (`outline` gives `[{ id, text, depth }]`), so a check compares one list.
- No question fails. `study/RESULTS.md` says a read that fails is missing on both APIs, so a missing item is
  `null` or `[]`. A spec that needed a failing read would measure that gap and not the outline.
- The guess about two errors at once was half right: `move` can break three rules together. The spec fixes the
  order of the checks, so each case has one exact reply.
- Decided: a `move` to the same place is `ok` and announces nothing, like a second `claim` in reservations.
- Decided: no `outdent` input. `move` covers it, and four inputs is already more than reservations has.
- Changed from the guess: the withheld change is restore only, not a move to another outline. One program has one
  outline, and restore tests identity harder: ids come back and must not clash with ids handed out since.

## What this cannot tell us

Nobody has built it. A reply that is exact on paper may still be read two ways by two authors, most likely `at`
and `most` in `move`, and where a restored item lands when its old parent has fewer children. The change keeps
removed branches from now on, so it adds saved data but does not rewrite old data.
