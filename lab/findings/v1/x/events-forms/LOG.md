# events-forms: the log

## The guess, before any run

I had read the kernel's code and the `said` report, and had run nothing.

1. **The cause is one line**: `{ _tag: nameOf(tag), ...value }` in `Process.events`. The spread cuts text and lists into
   fields, and a `_tag` of the event's own lands on top of the name. The record on disk is right.
2. **Of the six faults, three are the kernel's** (text, list, own `_tag`). An option, a bigint and a `NaN` come out of
   `events` whole. They are lost only by a door that calls `JSON.stringify` on the read value.
3. **The types already refuse text and a list** as an event, so only the own `_tag` can be reached without a cast.
   The smallest counterexample that compiles is one event with one field, `_tag`.
4. **Every other way in and out gives all eight kinds back**, also after a reopen, because each hands the value on whole.
   One doubt: a view does not check or encode its answer, so it gives back whatever the code made. Another: a declared
   failure that is plain text.
5. **The mend I would choose**: refuse at `Program.make` an event that is no struct or has a field `_tag`. About 6 lines,
   no reader changes. The other mend (the value in its own place) changes the shape for every reader: I guess 20 or
   more uses in the lab.
6. The kernel's suite: 155 pass and 2 skip on the copy with the refusal.

**What would prove me wrong**: an option, bigint or `NaN` that `process.events` itself changes, any other way that
loses one of the eight, or a program in the kernel's suite that declares an event with its own `_tag`.

## After the run

- **Point 1, the cause: right.** Points 2 and 3: right.
- **Point 4: half.** Every way hands the value on whole but the payload of outside work, which takes fields alone and breaks on
  text and a list, past a cast.
- **Point 5: wrong.** I built both mends and would choose the other one. A record made before the refusal can still take another
  event's name, and only a handful of readers in the lab change, not 20.
- **Point 6: right**, for both copies.
- **Two slips of mine.** The first table compared the value and forgot the name, so it called the own `_tag` "same". And tests run
  side by side shared one clean-up, which deleted folders in use: 7 false timeouts. The tests now run one after another.
- **Not guessed**: the connection's types, `-0`, and the text `"5"` that comes back as `5n`.
