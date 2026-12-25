# ids: log

## Guess, written before any run (08:02 UTC)

I compare three ways for a program to name a new thing: a counter in a state, an id made from the id of the
message that created it, and a random id.

What I expect:

- **Counter.** Stable under a resend, a reopen and replay. A copy of the record keeps the same ids, which is right.
  It clashes when a preview and the original both create a thing: both hand out the same next number for two
  different things. Undo then Redo gives the same number back, but Undo, then a different creation, reuses the
  number of the undone thing.
- **Message id.** No clash in any of the five cases, and no change under replay, as long as the message id is
  kept in the saved record and the step can read it. A preview and the original get different ids when the two
  messages differ, and the same id when the same message is sent to both, which is what a later merge wants.
  Weak spot: one message that creates two things needs an index next to the message id.
- **Random.** No clash, but it changes under replay unless the drawn value is saved as part of the step's result.
  A resend of the same message draws a second id if the resend is not caught before the draw.

What would prove me wrong: a counter that does not clash across a preview, a message id that changes after a
reopen or differs between first send and resend, or a random id that survives replay with nothing extra saved.

I also guess the kernel already gives the step its message id, so the second way costs no kernel lines.
