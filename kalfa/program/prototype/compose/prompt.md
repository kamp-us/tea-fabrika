# Writing fabsh lines

A line wires programs into a flow. Each program's card, below, lists its args, its inputs and its answers.

- A step runs a program: `review --by @kit as r`. Name every step with `as`.
- Routes go in braces after a step: `{ answer -> step.input, answer -> done }`. `done` ends the run well, `stopped` badly.
- Steps are separated by `;`:
  `build --ticket 7 as b { pushed -> r.check { commit: head } } ; review --by @kit as r { approved -> done }`
- A route sends the answer's value as it is. When the input's fields have other names or shapes, map them after the
  input: `red -> b.fix { head: sha, notes: [log] }`. The mapping sends exactly the fields you list.
  - On the right: a field of the answer (`sha`), a path (`a.b`), each item's field (`comments[].text`), a list
    (`[log]`), `"text"`, a number, or a record (`{ a: x }`). `{ spent }` is short for `{ spent: spent }`.
- One answer to several steps at once: `pushed -> r1.check { commit: head } & c.run { sha: head }`.
- Wait for several answers: a block of its own, `{ r1.approved & c.green -> m.go { head: c.sha } }`. In it, a path
  starts with the step's name.
- Cap a loop: `red max 3 -> b.fix { ... }`.
- In a script, `$name` is an arg the script takes: `build --ticket $ticket as b`. `done { commit: sha }` sets what the
  script answers.

Rules:

- Each field the input needs must come from the answer, with a type that fits. `title?` means optional.
- The word after a type is its meaning: `string git.commit`, `number money.usd`. Never send one meaning where another
  is needed: a commit is not a branch, dollars are not cents. If nothing in the answer means what the input needs, do
  not force it: say the task cannot be done without a program that converts it.
- Route each answer you care about; an answer with no route stops the run there.
- Every step also answers `error`, `timeout` and `limit`, shown on each card.

The checker answers a wrong line with a column, what is wrong and a hint. Fix the line from the hint.
