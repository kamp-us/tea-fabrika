# door-rpc: can upstream's server and its JSON be the whole door?

**Nearly. Upstream's `RpcServer` can own the wire, the checks and the form of every answer. A thin piece of ours has
to stay over it: 61 lines of code in [`serve.ts`](./serve.ts), with one cast and no list of failure names from any
application. It passes the whole judge: 129 of 129 tests, for three applications and both changed programs. So the
door should be a thin piece of ours over upstream's.** It is not smaller than the hand-made door. It is a real JSON
door, and the hand-made one is not: that one refuses a date sent as an input.

Effect 4.2.2. Run from `lab/`: `npx vitest run findings/v1/x/door-rpc/ --maxWorkers=2`. 148 tests pass and 1 is
`it.fails`, which states a wanted behavior that is missing. `npx tsc --noEmit -p findings/v1` is clean.

## How it is built

- The wire is a web `Request` and `Response` in memory. Both bodies are JSON text.
- `RpcServer.toHttpEffect` with `RpcSerialization.json` is the server. No transport code is ours.
- The contract is one group: `inputs.merge(reads.prefix("read:"))`. The prefix is the name the wiring uses already.
- The message id rides in a header of the call, as in [`w-rpc`](../../w-rpc/REPORT.md).
- [`door.ts`](./door.ts) turns the study's port into that wire. A real host would not have this file: upstream's typed
  client speaks to the same door, and a test shows it.

## The numbers

| Thing                                                  | This door                                  | The hand-made door                     |
| ------------------------------------------------------ | ------------------------------------------ | -------------------------------------- |
| Hidden start checks, client scripts, change checks     | 129 of 129                                 | 129 of 129                             |
| Lines of code (all lines)                              | 61 (81) for the door, 55 (68) for the port | 48 (56) for both                       |
| Casts with `as`                                        | 2: one in the door, one in the port        | 4                                      |
| Other type claims                                      | 1 interface, and `any` for "any program"   | 2 `any` parameters                     |
| Names of failures written by hand                      | 5, all of the process, none of a program   | 0, and 4 field names that it takes out |
| Tests that fail when one part of `serve.ts` is removed | At least 1 for each of the 7 parts tried   | Not tried                              |

What the 61 lines are for:

| Lines | For                                                                                                |
| ----- | -------------------------------------------------------------------------------------------------- |
| 9     | `FromProcess`: declares what the process itself can say (`StepRefused`, `Stopped` and three more)  |
| 8     | One group from inputs and questions                                                                |
| 1     | The name of the header with the message id                                                         |
| 16    | One handler for each declared call: an input goes to `send` with its id, a question goes to `view` |
| 4     | Types for "a group of any program"                                                                 |
| 2     | A pass-through for an author's own middleware, which runs inside the step and not out here         |
| 5     | Starting upstream's server with its JSON                                                           |
| 5     | Two holes at the start and the end of the server's life (below)                                    |
| 3     | The web handler, with the host's context so that a tracer sees the spans                           |
| 8     | Imports and the closing line                                                                       |

The smallest piece that shows it:

```ts
const handler = (rpc) =>
  rpc._tag.startsWith("read:")
    ? (payload) =>
        Effect.flatMap(encode(rpc.payloadSchema)(payload), (it) => process.view(rpc._tag, it))
    : (payload, { headers }) =>
        process.send(rpc._tag, payload, { id: headers["kalfa-message-id"] });
```

## What upstream gives that the hand-made door lacks

- **A reason.** `Unknown request tag: nope`. `Expected string at ["room"]`. The hand-made door says `Refused`.
- **Values that are not plain JSON.** An input with a `DateFromString` works. The kernel's `send` wants the decoded
  value and its `view` wants the saved form, and no hand-made host knew that. The hand-made door refuses the input and
  takes the question.
- **Whole failures.** A failure with fields called `message`, `name`, `stack` and `cause` comes back with all four.
  The hand-made door drops them, as its report feared. This is the run that was missing.
- **Spans.** One call gives `POST`, `claim`, `reservations.claim`, `ledger.append`, one under the other.
- **Interruption.** A caller may go away. The same id sent again gives the answer, and the step ran once.
- **A typed client** over the same wire, with `Effect.catchTag("Taken", ...)` and no cast in the call.

## What upstream lacks

- **The message id.** It is a header of ours. A call with no header gets a fresh id, so its resend is a new message.
- **Questions.** Upstream has no such word. They are calls with a prefix. An input that is itself called `read:a` is
  dropped in silence when a question `a` exists. The `it.fails` test states the wanted refusal.
- **The announcements.** The door still reads them from the saved record through the test kit, as the hand-made one
  does. Upstream can carry `process.events` as a stream, and a test shows it. That stream has no end, so the port's
  question "every announcement so far" stays open. The kernel has no plain call for it.
- **The names of the process's own refusals.** Without `FromProcess`, "too big" cannot be put in the answer's
  schema, and the caller gets a defect about encoding instead.

## The attacks

| Attack                                               | This door                                                      | The hand-made door |
| ---------------------------------------------------- | -------------------------------------------------------------- | ------------------ |
| A name not declared, also `toString` and `__proto__` | Refused, with the name                                         | Refused, no reason |
| A payload that does not fit                          | Refused, with the place. Nothing on record, the id stays free  | Refused, no reason |
| The same id with another payload or another input    | Refused, "sent before with another content", also after reopen | Refused, no reason |
| A reopen between a send and its resend               | The first answer, a failure too, though the state moved on     | The same           |
| A failure with a field called `message`              | Whole                                                          | The field is lost  |
| A kill with a call in flight                         | An answer (503), and the resend is safe                        | No answer          |
| A bug in a question                                  | **The text of the bug goes to the caller**                     | Refused, no text   |
| An id in the HTTP headers and another in the call    | Joined to one bad id and refused                               | No headers         |

Two holes were in my own first build, and both needed code of ours:

1. **After a close, a call got no answer for good.** Upstream's closed server drops it. A finalizer and a race now
   answer with a 503.
2. **A call that came before upstream's loop had started ran on the loop's own fiber.** When that call was
   interrupted, the loop ended and no later caller got an answer. One `yieldNow` before the door is handed out mends
   it. The window is only the start of the server.

The smallest counterexamples that still stand:

- **Calls in one body have no order.** An input and then a question in one body: the question answered first, from
  before the input. One call for each body is safe.
- **Two calls with one request id in one body lose the whole answer** (503), though the first step ran. A resend with
  the same message id is safe.
- **JSON has its own words.** "No answer" is `null` and not `undefined`. A question with no payload takes `null` and
  refuses `{}`. Infinity travels as the word `"Infinity"`.

## Upstream's, ours, or a thin piece of ours over it?

**A thin piece over upstream's.**

- **Why.** The hand-made door is shorter, but it is short because it skips the wire. A real host needs payloads
  decoded, answers encoded, reasons, spans and a typed client. Upstream has all of them, tested by others.
- **Cost.** 61 lines to own, five process failure names to keep in step with the kernel, and an upstream module that
  is still marked unstable. A host must also decide what to do with the text of a bug. I would replace it at the door.
- **What would make it thinner.** A `view` that takes the decoded payload, as `send` does, takes out the encoding
  step. A kernel call for "all announcements so far" takes out the test kit.
- **How sure.** High that it works and that the hand-made door loses fields and dates: both are tests on the same
  program. High that the 61 lines are needed, since I took out seven parts one by one and each broke a test. Medium
  that this is the best split: I tried one transport, and I built it alone in one sitting.

## The rival

The rival has no `RpcGroup`, so its door would first need one made from the machine's declaration: an `Rpc` for each
input from its payload, answer and failure schemas, and an `Rpc` for each question. The door reaches inputs and
questions by name in the declaration today ([`rival.ts`](../../study/door/rival.ts)). But a question's argument is not
checked there, so its schema would have to be declared for each question. The handler for a question would read the
model and call the machine's own `read`. With that group in hand, the server, the header, the process's failures and
the two mends would be the same. I did not build it, and I read only its hand-made door, so the size is not known.

## My wrong guesses

- I said 60 to 80 lines in all. It is 116 lines of code: 61 for the door and 55 for the port.
- I expected questions to fail for their declared failures. They failed for an empty payload.
- I did not guess the two holes at the start and the end of the server's life. No test of the judge saw them.

## What this cannot tell us

- The wire is in memory. No socket, no proxy, no slow or cut line, and no body larger than 3 MB was tried.
- One transport, HTTP with one JSON answer. A socket was not tried, and it may hold other holes.
- No caller's identity. The id header is the word of the caller, as every message id is.
- The doubled header shows that upstream joins two values. What that means for a header with a sender was not run.
- A question with a declared failure was not run: candidate 2's reads cannot fail yet
  ([`read-fail`](../read-fail/REPORT.md)).
- Speed was not measured, and Notes, which is two programs, was not served.
- `pnpm lint-prose` was not run whole: lychee is not on this machine. The format check was run on this folder.
