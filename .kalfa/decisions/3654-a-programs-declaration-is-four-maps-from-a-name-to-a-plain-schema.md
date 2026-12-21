# A program's declaration is four maps from a name to a plain Schema

3588 agreed in direction that a program's declaration gets an `events` slot written in Effect's `Entity` shape, a list
of named makers, and the first prototype was written that way. We decided that
`Program.make(name, { args, inputs, events, outputs })` takes four maps, each from a name to a plain Effect Schema, with
no makers of our own, and that the handlers still come separately. We chose this because it is the least to read and to
learn, because a name written twice is a repeated key that the language refuses in one short error, and because a trial
gave no reason to pay for more.

```ts
const Ci = Program.make("ci", {
  args: { ticket: Schema.Int },
  inputs: { check: Schema.Struct({ head: Commit }).annotate({ actions: [] }) },
  events: { passed: Schema.Struct({ head: Commit }) },
  outputs: { runs: Schema.Finite },
  startup: { actions: [] },
  needs: [],
});
```

## Considered Options

- A list of named makers, such as `Input.make("check", { head: Commit })`, the shape Effect's `Entity` takes: dropped.
  It reads like Effect, but it is more to learn, and a name written twice shows up as a long type error.
- A map of makers with no names, such as `check: Input.make({ head: Commit })`: dropped. It was the most to read of
  the three.
- A mark on an input for who may send it, such as an answer only the runner may send: dropped. 0052 already checks who
  may send a deferred tool's answer when the message is saved, so the declaration carries no such mark.

## Consequences

- The trial: a small model wrote the same two programs and their wiring in each of the three forms, six runs a form,
  half of them with no guide to read. All 18 compiled and passed on the first try. So the trial cannot tell the forms
  apart, and the choice rests on size: the library a writer reads was 41 lines for this form, 65 for the list and 83
  for the map of makers. It was one task, one small model and a type check only.
- An output has its own schema and is worked out from states, as 3588 says. Where the function that works it out sits
  beside the handlers is not designed here.
- The form has no place of its own for a fact about one input or event. If one is ever needed, a Schema can carry it as
  an annotation without changing the shape.
- The four-map form ships alongside the callable forms. `Program.inspect` reads the declaration, and
  `Program.bind` checks it against its implementation to produce a callable program.
  [The entry](https://github.com/kamp-us/tea-fabrika/issues/3799) supplies the planned startup actions and service requirements.
