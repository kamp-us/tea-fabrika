# Notes: build inbox on candidate 2

## The files

- `contract.ts` (90 lines): inputs, questions, announcements, failures. No code.
- `program.ts` (129 lines): the handlers. One saved value, `builds`, a record of every build by name.
- `open.ts` (56 lines): the port. It knows no rule of the inbox.
- `test/inbox.test.ts`, `test/edges.test.ts`: 6 tests, all through `open`.

Program lines: 219 (`contract.ts` and `program.ts`). With the port: 275.

## The first attempt, as it was

- It compiled the first time. `npx tsc --noEmit -p findings/v1` showed no error in my files.
- That command is not clean as a whole. It prints two errors in `findings/v1/x/ids/Things.ts` (lines 66 and 74,
  TS2379, `CurrentStep` is not assignable to `never`). That file is not mine and I did not open or change it.
- My first 4 tests passed on the first run. I then added 2 edge tests. They passed on their first run too.
- Tries: 1. There is no failed first attempt to commit, so there is one commit.
- I ran only my own tests. The hidden checks may still find a wrong result.

## Counts

- Casts (`as`): 0 in `contract.ts`, 0 in `program.ts`, 4 in `open.ts` (`input as never`, `payload as never`,
  `copy.p.view as any`, and the shape of a saved step's `events`). The first three follow the kit and the `query`
  helper, which cast the same way.
- Payload types written by hand: 0 in the program. Every handler's payload is inferred from the contract. `open.ts`
  has one hand-written shape, `{ tag: string; event: unknown }`, for an announcement row in the saved file.

## What I read outside the API folder

- `lab/candidates/joined/test/support.ts`, in full. The kit re-exports it, and I needed to know what `one` gives
  (`run`, `p`, `kill`) and how `said` reads announcements from the file. It is under `candidates/joined/` but not
  under `kalfa/`.
- `lab/findings/author/kalfa.ts`, two `grep` lines only, to see that `emit` is on the program.
- I did not open `lab/candidates/joined/kalfa/`.
- I read `kalfa.ts`, `pages.ts`, the kit and the top 60 lines of `candidate2.test.ts`. I did not read `guards.ts`,
  `Fold2.ts`, `UndoContract.ts` or `Scoped.ts`. I read no forbidden folder.

## Decisions

- No Undo, no Fold, no Command. The spec asks for none. The runner is outside, so a result is a plain input.
- One state value holds all builds as a record by name. `State.family` would save each build apart, but the lists
  (`inbox`, `mine`, `waiting`) need every build, and a family needs a second list of names. One record is simpler.
  Cost: every write saves the whole record, so it grows slow with many thousands of builds.
- `until` and `now` are `Schema.Number` in the contract, not `Schema.Int`. So `until: 1.5` or `-1` reaches the
  handler and gets `BadTime`. An `until` that is not a number at all is refused by the schema.
- A message or question the program cannot take (unknown name, wrong payload shape) gives
  `{ failed: { tag: "Refused" } }`. The spec does not name this case. A refused message leaves no announcement.
- A take keeps the snooze. The spec says only a close clears it.
- A `result` on a `taken` build with the same outcome is `ok` and changes nothing. With the other outcome it is
  `Settled`.
- `close` on a closed build is checked before `NotYours`, so anyone may close it again.
- `events()` reads the saved file (`rows(dir, "steps/p")`), as the kit's `said` does. The process id is `p`, the
  kit's default.
- `port.close` kills the copy. It does not wait for a clean stop.

## What I wanted and did not find

- A way to get the failure of an input as data. The kit gives `how` (text of an exit) or a thrown error. I used
  `Effect.match` on `p.send` myself in `open.ts`.
- A typed way to call a read with a payload. `view` wants an output name, so the call needs `as any` and the name
  `read:<tag>`, which is known only from reading `kalfa.ts`.
- A way to read the announcements from the running process, not from the file.
- A read with no payload: I did not know if `Rpc.make("waiting", { success })` would take `undefined`. It does.

## Warnings for the next person

- A failure's `data` is the error's own fields. `open.ts` drops `data` when there are none. So a new failure class
  with no fields has no `data`, and one with fields has them all. Do not add a field you do not want a caller to see.
- The order of the `if` lines in a handler is the order of the spec's failure table. Moving one changes which
  failure a caller gets.
- Return a failure before any `put` or `emit`. That is what keeps "a failed input changes nothing".
- `open.ts` imports the kit, and the kit imports `vitest`. So `open` runs only under vitest. The kit also kills
  every copy and removes every `folder()` after each test.
- The build name is a key of a plain object. Lookups use `Object.hasOwn`, so `"constructor"` is safe. I did not
  test `"__proto__"` as a build name.
- A read that fails for any reason gives `Refused`. A bug in a read handler would look the same as a bad argument.

## What this cannot tell

- How it does under the hidden checks.
- If two inputs in true parallel behave: my test sends two takes with `Promise.all` and one wins, but I did not
  look at how the kernel orders them.
- Speed with many builds.

## The end

- Branch: `claude/study-inbox-c2`.
- Commit: the one commit on that branch that adds this folder. Its hash is in the author's report, since a commit
  cannot name itself.
- My own tests: 6 of 6 pass (`npx vitest run findings/v1/study/inbox/c2/` from `lab/`).
- The two hardest things: (1) getting from the kit to the port, that is a failure as `{ tag, data }`, a read with
  a payload, and announcements, none of which the kit gives in that shape; (2) picking the answer for cases the
  spec leaves open, above all a message with a wrong payload and whether a take keeps the snooze.
