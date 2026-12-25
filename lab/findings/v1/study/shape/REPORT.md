# A saved reply and a later version that changes its shape

**A later version that changes the shape of a reply opens an old record with no word, and then every caller that
sends an old message id again gets an undeclared `SchemaError` in place of its first reply, for good. It is the
same on candidate 2 and on the rival, because the kernel reads the saved reply through today's schema
([`Process.ts`](../../../../candidates/joined/kalfa/Process.ts), `replyOf`). My guess was wrong: I said the old
reply comes back unchecked.** Run: `npx vitest run findings/v1/study/shape/` from `lab/`, 20 tests, 10 for each
build. The builds are the study's two reservations programs with one thing open, the reply of `claim`
([`c2.ts`](./c2.ts), [`rival.ts`](./rival.ts), [`open.ts`](./open.ts)).

The first version answers `claim` with `{ room, hour, who }` and saves that under `m1`. Then a later version opens
the same folder.

| The later version's reply         | The open | `m1` sent again                                  | After a reopen | A new message |
| --------------------------------- | -------- | ------------------------------------------------ | -------------- | ------------- |
| The same (control)                | works    | the first reply                                  | the same       | works         |
| A new required field, `held`      | works    | **`SchemaError`, missing key `held`**            | the same       | works         |
| `hour` becomes a string           | works    | **`SchemaError`, expected string**               | the same       | works         |
| A new optional field              | works    | the first reply, without the field               | the same       | works         |
| The field `who` taken out         | works    | **the first reply cut to `{ room, hour }`**      | the same       | works         |
| The new field with a default of 0 | works    | **`{ room, hour, who, held: 0 }`**: she held one | the same       | works         |

**What is good.** The program is not stopped: reads, new messages, their replies and the announcements are all well,
and the hold made by `m1` is there. Going back to the first version gives the first reply again.

**What is wrong.**

- **The open says nothing.** A saved state that does not fit is refused at open with the mend named. So is a
  message that waits. A saved reply is not looked at. This is the one saved thing a change of code can make
  unreadable with no word at open.
- **The caller cannot tell what happened.** A caller sends a message again because it lost the reply. It now gets a
  failure that the input does not declare. Its claim did run. Nothing tells it so.
- **The first reply is not the first reply.** It is the saved reply as today's schema reads it. A field taken out is
  cut. A default fills a new field with a value that was never computed. The kernel's own words are "gives the
  first reply".
- **Nothing mends it but the schema.** There is no migration for a reply, as there is for a state.

**A declared failure is the same.** The first version refuses a claim with `Taken { by }` and saves that. A later
version gives `Taken` a required `since`. The old refusal sent again is a `SchemaError` (missing key `since`) and not
`Taken`. A new refusal has the field (the control).

**The smallest counterexample.** One required field added to one reply: 1 line of the program.

**The kernel already has the honest form for an announcement.** By reading, not by a run: a saved announcement
that today's schema cannot read is handed on as an `Unreadable` value with its tag and its saved content
(`events` in `Process.ts`), and a listener marks it as refused. A reply has no such form. So of the saved things, a
state and a waiting message are refused at open, an announcement is marked, and a reply is a defect.

**Three ways out, none of them chosen here.** (1) Look at saved replies at open and refuse by name, as for a state.
It costs a read of every saved reply at each open, or a version number kept with each input's reply. (2) Give the
saved reply back as it was saved, with no read through today's schema. Then a caller of the new version can get an
old shape, which its types deny. (3) A named failure that every input can give, such as `ReplyUnreadable`, so the
caller at least learns that the message ran. The cheapest rule for authors today: a reply may only grow by optional
fields. Nothing checks that rule.

**What this cannot tell us.** One input, one kind of reply, two builds. The cost of a check at open was not measured. The first window's
`Unanswerable` work ([`../../Flawed.ts`](../../Flawed.ts)) is about a handler that gives a wrong value now. This
is about a right value saved before.
