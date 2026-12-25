# door-rpc-rival: the rival's door over upstream's server

**It passes the judge, 129 of 129, on the first run. The door is 65 lines of ours against candidate 2's 61, with one
cast on both sides. But the rival does not declare enough to be served: its author must write the argument of every
question a second time, and nothing checks that copy against the code. A caller who wants upstream's typed client must
write the whole contract again by hand. "The rival is the simpler API to write" still holds for the program alone. It
does not hold for a program that others call over a wire, as the rival stands today.** A change of 27 lines in a copy
of the rival gives both back, and then it holds again, in lines, for two of the three applications.

Run from `lab/`: `npx vitest run findings/v1/x/door-rpc-rival/ --maxWorkers=2`. 168 tests pass and 1 is `it.fails`,
which states a wanted behavior that candidate 2's door lacks too. `npx tsc --noEmit -p findings/v1` is clean.

## The numbers

"Code" leaves out empty lines and comments.

| Thing                                              | The rival, this folder                                       | Candidate 2, [`door-rpc`](../door-rpc/REPORT.md) |
| -------------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------ |
| Judge: start checks, client scripts, change checks | 129 of 129                                                   | 129 of 129                                       |
| Code of the door, `serve.ts` (all lines)           | 65 (86)                                                      | 61 (81)                                          |
| Casts with `as` in `serve.ts`                      | 1, and one `!`                                               | 1                                                |
| The study's port, `door.ts`                        | 32, and it uses `call` and `reply` of candidate 2's as it is | 55                                               |
| Written by the author to be served                 | 5 lines for reservations, 7 for outline, 0 for inbox         | 0                                                |
| Written by the author for a typed client           | About 20 lines for reservations ([`typed.ts`](./typed.ts))   | 0                                                |
| Parts of `serve.ts` I took out, one at a time      | 7, and each made a test fail                                 | 7, the same                                      |

The server, the header with the message id, the process's own failures and the two mends at the start and the end of
the server's life are the same code. Two parts differ: the group is made from the machine's declaration, and a
question reads the model and calls the machine's own `read`. Candidate 2's step that encodes a question's argument
again is not needed here, since the rival's `read` takes the decoded value.

```ts
Rpc.make(`read:${name}`, { payload: questions[name]!, success });
// and its handler
(argument) => Effect.map(process.view("model"), (model) => machine.read(model, name, argument));
```

## What the author must write more

**The argument of each question, as a schema.** In the rival it stands only as a type beside `read`
(`{ who }: { readonly who: string }`), so nothing at run time knows it. The map is in
[`questions.ts`](./questions.ts). The author of the inbox had already written this same map by hand, to check
arguments in the host. That is a sign the API lacks it.

- **A question left out is found.** `contract` throws when the door is made, and names the questions. This is ours,
  4 lines. A library's questions must be in the map too, and only the library's code says what they take.
- **A wrong copy is not found.** I gave `hour` as text where the code wants a number. It compiles, it opens, and
  the door answers "nobody holds this slot" about a slot that is held. This is the smallest counterexample. On
  candidate 2 the handler takes its type from the same schema, so the slip does not compile.
- **Both reservations maintainers** added one question. Each would have to change this second place too: one line.

**The contract again, for a typed client.** `Machine.make` forgets the types of its inputs, answers and failures.
Upstream's client over the group made from the machine works, but the compiler takes any name and any payload, and
even a right call needs a cast to run. With the hand-written group the same door gives the typed client, with
`catchTag("Taken", ...)`. Nothing ties that group to the program.

## The attacks

`Same` means the same as in the `door-rpc` report's table.

| Attack                                                         | The rival over upstream                                     | The rival's hand-made door                                                   |
| -------------------------------------------------------------- | ----------------------------------------------------------- | ---------------------------------------------------------------------------- |
| A name not declared, also `toString` and `__proto__`           | Same: refused, with the name                                | Refused, no reason                                                           |
| An input that does not fit                                     | Same: refused, with the place. The id stays free            | Refused, with upstream's inner issue object as the data                      |
| **A question whose argument does not fit**                     | Refused, with the place                                     | **Answered, and the answer is false**: `holder` with `hour: "9"` says nobody |
| **A question whose answer does not fit**                       | A wrong type is refused, a field too many is cut            | **Given out as it is**, the extra field too                                  |
| The same id with another payload or input, also after a reopen | Same: refused, with the reason                              | Refused, no reason                                                           |
| A reopen between a send and its resend                         | Same: the first answer, a failure too                       | The same                                                                     |
| A failure with a field called `message`                        | Same: whole, after a reopen too                             | The field is lost                                                            |
| A date as an input, in a question, in an answer                | All three work                                              | Refused, refused, and a `Date` object that is not JSON                       |
| A kill with a call in flight                                   | Same: an answer (503), and the resend is safe               | No answer                                                                    |
| A bug in a question                                            | Same: **the text of the bug goes to the caller**            | Refused, no text                                                             |
| An id in the HTTP headers and another in the call              | Same: joined to one bad id and refused                      | No headers                                                                   |
| Two calls in one body                                          | Same: no order. With one request id the answer is lost, 503 | No bodies                                                                    |

Where the rival differs from candidate 2 over the same server:

- **An input with nothing to say takes `{}` and refuses `null`. A question with nothing to say takes `null` and
  refuses `{}`.** The rival's input always has fields, even none. On candidate 2 both take `null`.
- **No middleware.** The rival has no place for an author's `Guard` with a declared failure, so that attack has no row.
- **The door gains more here.** The rival never checks a question's argument or answer. Upstream's server is the
  first thing that does.

## A copy of the rival that keeps its types

[`typed-rival/Machine.ts`](./typed-rival/Machine.ts) is a copy where a question may carry a schema for its argument,
and `make` keeps the types of inputs and questions. It is 27 lines added and 9 taken out. A further
[15 lines](./typed-rival/contract.ts), with one cast, give the typed group.

- Reservations on it passes its start checks and its client's script. **No map, no hand-written group.** The program
  went from 73 to 78 lines of code, most of it the formatter breaking lines.
- Upstream's typed client works from the machine. A wrong name, payload, failure or answer type is an error to the
  compiler, and so is a question that wants an argument and does not declare one. Tests hold each with
  `@ts-expect-error`.
- **What it breaks:** I put it in the place of the rival in a scratch copy of the lab. 69 questions in 31 files no
  longer compile, each for an argument it does not declare, which is the point. At run time nothing changed: of
  1,966 tests in the 49 test files that name the rival, one failed, `late/q1-counter`. It fails on the untouched
  rival as well, and I did not look into why.
- **What still breaks it:** a library. Its questions are typed `any`, so one that wants an argument and does not say
  so compiles, is served, and dies when asked. Its calls are also missing from the typed client. A test shows both.

## Is the rival still the simpler API to write?

Lines of code an author writes, with no host file on either side:

| Application  | Candidate 2 | Rival, program alone | Rival, served | Rival, served to a typed client        |
| ------------ | ----------- | -------------------- | ------------- | -------------------------------------- |
| Reservations | 78          | 73                   | 78            | About 98 by hand, 78 on the typed copy |
| Inbox        | 177         | 155 with its map     | 155           | Not built                              |
| Outline      | 195         | 161                  | 168           | Not built                              |

**For the program alone, yes. Served, it is still shorter in two of three, but it is not simpler.** The author now
keeps one fact in two places, with no tool that sees them drift, and the drift gives a false answer and not an error.
For a typed caller it loses outright: the contract is written twice.

- **Why.** Candidate 2's contract is upstream's `RpcGroup` already, so it pays that price inside the program. The
  rival left it out, and serving asks for it.
- **It is a gap, not the design.** 27 lines close most of it. This is the same story as the missing migration
  ([`rival-migrate`](../rival-migrate/REPORT.md)). If the rival is kept as a candidate, it should declare arguments.
- **How sure.** High that it can be served and that the declared argument is needed: tests show both. High that the
  wrong copy goes unseen. Medium on "simpler": it rests on line counts of three small programs that I did not
  write, and on no author who tried to serve one. Low on whether the typed copy holds for libraries.

## My wrong guesses

- **Size of the door.** I said 80 to 95 lines. It is 65. The rival needs less in the handlers than I thought.
- **Casts.** I said 3 to 5. It is 1. The types that are lost cost the caller, not the door.
- **What the author writes.** I said one schema for each question "and nothing else". That is wrong for a typed
  client, though I named that loss in the same guess and did not put the two together.
- **Not guessed:** the hand-made door answers a malformed question with a false answer. I also did not guess that the
  loss could be mended in so few lines.
- Right: the judge passes, a bug's text leaks, upstream refuses a wrong answer, and the typed client is the real loss.

## What this cannot tell us

- Everything the `door-rpc` report could not: the wire is in memory, one transport, no caller's identity.
- I built this alone in one sitting, starting from a door that already had its two holes mended. The low count of
  tries says little about what a first author would meet.
- The typed copy was used to write one program of three questions. Inbox and outline were only type-checked against
  it, unchanged: their six questions with an argument fail to compile and nothing else does.
- Speed was not measured. A question on the rival reads the whole model, so a large model may matter.
- Notes, which is two programs, was not served. The announcements are still read through the test kit.
- No outside work was attacked over the wire beyond what the inbox's own checks do.
- `pnpm lint-prose` was not run whole, since lychee is not on this machine.
