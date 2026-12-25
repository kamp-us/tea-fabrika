# listen: one program hears another, as a declared piece

## The answer

Yes, on candidate 2, in one library file of 117 lines (85 of code), with no change to the kernel or the wiring.
Brief declares what it hears in five lines. The place it has read up to is a state of Brief, saved in the same step
that handles the event. The rebuilt Notes passes all 12 hidden checks and the client's script unchanged, and a note
edit is heard. The host's listening went from 16 lines and a third saved folder to 6 lines and no folder.

The rival gets the same thing for less work than I guessed: the same library runs on it as it is, since both sit
on the same kernel. But the rival's declaration is not typed, so the compile-time check does not reach it, and its
host grew by 10 lines where candidate 2's shrank by 6.

Three things still break it, and none gives an error: a forged place, a notebook that starts over, and an event that
dies in old code and waits for new code.

## How it works

```ts
// brief.ts: the declaration. The types of both contracts check it. No notebook code is imported.
Rpc.make("hear", { payload: Listen.heard(Note) }),          // an input that takes the event with its place
outputs: { ears: Listen.Place },                             // the place, shown
export const ears = Listen.hears<typeof Notebook, typeof Brief>()({
  name: "notebook", event: "wrote", input: "hear", place: "ears",
});
// brief.ts: the handler. `take` skips an old event and moves the place in the same step.
const at = yield* Listen.place("notebook");
hear: ({ event, ...from }) => Listen.take(at, from, State.update(known, ...)),

// open.ts: the host starts the feed, and waits for it before an input to Brief.
const feed = await brief.run(Effect.provideService(Listen.open(ears, notebook.p, brief.p), Scope.Scope, brief.scope));
await now.caughtUp();
```

`Listen.open` reads the sender's saved steps after the listener's place (`store.said`, which the kernel already
has) and sends each event to the listener's input. A loop carries events as they come. `caughtUp` carries up to the
sender's newest step and ends, so the host can keep the spec's rule that a note saved before a `changed` is known.

## The numbers

Run from `lab/`: `npx vitest run findings/v1/x/listen --maxWorkers=2`. 36 tests, 36 pass, about 1 second.
`npx tsc --noEmit -p findings/v1` is clean. No paid call was made. Cost: 0 dollars.

| What                                       | Candidate 2                      | The rival                    |
| ------------------------------------------ | -------------------------------- | ---------------------------- |
| Hidden checks (12) and the client's script | 13 of 13                         | 13 of 13                     |
| Edit, then a resend of the old `changed`   | first reply, also after a reopen | the same                     |
| Host, lines out and in (`diff`)            | 32 out, 26 in                    | 14 out, 24 in                |
| Host, lines that do the listening          | 16 before, 6 after               | 2 before, 10 after           |
| Brief, lines out and in                    | 41 out, 66 in                    | 14 out, 28 in                |
| Notebook, lines in (`wrote`, `edit`)       | 24                               | 21                           |
| Saved folders                              | 3 before, 2 after                | 2 and 2                      |
| Casts for the feed                         | 0 in the build, 2 in the library | 0                            |
| A wrong event, input or place              | does not compile (4 cases)       | compiles, fails when it runs |
| Tries to green                             | 1                                | 2                            |

The library is shared: 117 lines, of which about 30 are the typed declaration that only candidate 2 can use, and about
20 are the state helpers (`place`, `take`) that only candidate 2 uses. The rival writes its own guard in the
handler, about 15 lines, with `Listen.past`.

What left the candidate 2 host: the `handed` folder, the function that kept the notes handed with each message id
(11 lines), and the notes put into Brief's payload. What stayed: one wait before each input to Brief, and the 11
lines that merge two records of announcements into one order. Listening does not help with that order.

## The attacks (`attack.test.ts`)

| Attack                                                             | Result                                                              |
| ------------------------------------------------------------------ | ------------------------------------------------------------------- |
| Control: no input to Brief at all                                  | Brief hears. The loop runs by itself.                               |
| Brief down for two saves and an edit, then both killed             | 4 events, 4 messages in Brief's inbox. A reopen carried none again. |
| The same event again by hand, under its id and under a new id      | Nothing changes. The saved place refuses it.                        |
| A hearing that dies on note 2 of 3                                 | The feed stops there. Note 3 waits. Mended code hears 2 and 3.      |
| A forged `hear` with place 1000                                    | Brief is deaf from then on. No error anywhere.                      |
| The notebook's folder is emptied under a Brief that kept its place | The new notebook's first notes are not heard. No error.             |

The smallest input that breaks it is one message: `hear` with `{ at: 1000, index: 0, event }`. The input is an
ordinary input, so anyone who can send to Brief can send it. The host does not route it from the port, and that is
the only guard.

## Guesses of mine that were wrong

- **"The message id keeps an event from being handled twice."** It does, and too well: an event refused once was
  refused for good under the same id, also by mended code. The id now changes with each open, and the saved place
  does the work. The id was never needed for safety.
- **"The type of the kernel program checks the declaration."** It checked nothing. Candidate 2 hides the kernel
  program's type. The check had to be written against the contract's `declaration`.
- **"The rival needs more lines for the same thing."** Not in the programs. It needs fewer there, since its model
  already holds everything. It loses on the check at compile time and in the host.
- **"The piece is 40 to 80 lines."** 85 of code.

Right: no kernel change, the place saved with the step, an edit heard, the hidden checks unchanged.

## How sure

Sure of what ran: 36 tests, two builds, one kernel. Fairly sure the design is sound for one sender and one
listener, since the place and the handling are one step. Less sure of the wait: `caughtUp` is a rule the host must
remember, once for each input that needs fresh ears. A host that forgets it gets an old answer and no error.

## What this cannot tell us

- The notebook had to say a new event, `wrote`, with the text. A listener can only hear what the sender chose to
  say. Whether real programs can be changed that way was not asked.
- Nothing here says who sent a `hear`. The forged place needs the sender's name on the message (`w-sender`), and I
  did not join that in.
- Two listeners, two senders into one listener, and a listener that answers back (a loop) were not run.
- Both programs ran in one process with the sender's store in hand. A sender on another machine was not tried.
- A rename of the event, a migration of the sender's record, and a snapshot that drops old steps were not run. The
  place counts the sender's steps, so anything that renumbers them breaks it as the emptied folder does.
- The feed reads again from the place after each open. With a long quiet tail of steps that carry no `wrote`, that
  reading was not timed.
- No author other than me used the library, so nothing is known about how a stranger finds it.
