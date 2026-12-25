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
