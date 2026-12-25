# Log of an author on the rival

Started 06:42 UTC. Read: `lab/WORKERS.md`, section 7 of `../REPORT.md`, `../rival/pages.ts`, then `../rival/Machine.ts`,
`Undo.ts` and `Others.ts` once each, and the `start` helper of `../test/rival.test.ts`.

## Calendar, before (06:45)

- Easy, I expect: `add`, `move`, `cancel` as pure steps; the overlap failure; `on(day)` as an output with an argument;
  Undo as one line.
- Hard, I expect: the weekly repeat. I will keep the rule (`weekly: true` on the entry), not copies, so the overlap
  check has to reason about all weeks. Also: Undo takes back any last edit, not only a move, and I do not see how the
  `moved` event is taken back.

## Inventory, before (06:45)

- Easy, I expect: `receive`, `reserve`, `release`, `ship`; `stock(item)`.
- Hard, I expect: the timer. `outside` gives me one run and one answer, so a timer is an outside command that waits.
  The rule "never below zero" is a function I wrap by hand around each input, as `keepsTotal` in `pages.ts`; I expect
  it does not cover the timer's answer or a library's input. The low-stock library needs me to write a `Use` by hand,
  with an untyped model.

## Room, before (06:45)

- Easy, I expect: `join`, `leave`, `say`, `last(n)`, search (one line).
- Hard, I expect: "only a member may say" has no place but the handler, so `who` must be in the payload and the check
  is a line or a wrapper of mine. "Undo of your own last message": the `undo` input takes `{ edit }` only, so I expect
  the API cannot say "your own" and I must wrap the library's input or write my own.

## Calendar, after (06:45 by the clock)

- As expected: the three inputs, the failure, `on(day)` and Undo were easy. The page compiled the first time. 134 lines.
- The weekly repeat is one boolean on the entry, and all of its cost is my own arithmetic (`meets`, and the week math in
  `on`). The API neither helped nor got in the way. My one failing test was my own mistake (two weekly entries on
  different weekdays do not meet).
- Harder than expected: nothing. Found: Undo takes back any last edit, so "Undo of a move" cannot be said; the `moved`
  event is not taken back and Undo says nothing; an output's argument is a type only, so `on("tuesday")` is `[]`.
- Not expected: no clock. A handler is pure, so "today" must come in the payload. I did not need it here.

## Inventory, after (06:46)

- The four inputs were easy. The rule as a wrapper was the hard part, in types: a wrapper needs the model's type, which
  `Machine.model` does not give out, so I wrote `Stock` by hand, and each wrapped handler lost its payload type, so I
  wrote four payloads by hand. One compile error: TypeScript took `E` from the first `Machine.fail` it met.
- The timer: worse than expected. Outside work of one name is a queue in the kernel, and the rival's `outside` has no
  `mode`. So the second reservation's timer does not start until the first has answered. I found this from a test that
  waited too long, then in `candidates/joined/kalfa/Command.ts`, not in `Machine.ts`. A reopen runs the timer again: good.
- As expected: the rule does not cover Undo's input. With Undo over `items` alone, a receive is taken back from under
  a reservation and the free count is -5. Over `items` and `holds` it is safe, only because `reserve` asked.
- The low-stock library was 17 lines and easy to write, with one cast for the untyped model.

## Room, after (06:46)

- `join`, `leave`, `say`, `last(n)`, search: easy. The member check is a wrapper of mine, 9 lines, and two payloads
  typed by hand.
- "Your own": I could say it, by wrapping the library's two inputs, since a `Use` is plain data. It cost 36 lines, three
  casts, and reading `Undo.ts` to learn the slice. It is not safe from a library's change.
- It still is not right, twice. `who` is whatever the payload says. And Undo is one line of edits for the room, so
  after another member speaks, I cannot take back my last message at all.
