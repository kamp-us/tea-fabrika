# listen: log

## Guess, written before any run (08:02 UTC)

I expect that Brief can hear the notebook through a declared piece of about 40 to 80 lines on candidate 2, built on
the journal of events the kernel already keeps. The cursor is a state of Brief, so it is saved with the step that
moves it. The message id for each heard event comes from the event's place in the notebook's journal, not from a
count of notes, so an edit is heard and a resend is dropped as a repeat. I expect most of the host's listening
lines in `study/notes/c2/open.ts` to leave the host, and the hidden checks and client to pass unchanged.

What would prove me wrong:

- The notebook's events cannot be read in order with a stable place after a reopen. Then there is no cursor to save.
- A crash between "Brief heard it" and "the cursor moved" loses or doubles an event.
- The piece needs a change in the kernel, not only in the wiring.
- The rival needs no more lines than candidate 2 for the same thing.
