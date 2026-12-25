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

## What ran

- 08:03 UTC. `Listen.ts`, the notebook with a `wrote` event and an `edit` input, Brief with a `hear` input, a new
  host. Typecheck clean and the 12 hidden checks and the client's script passed on the first run. Tries: 1.
- 08:04. Seven attacks. All passed as written but one count of mine. A hearing that dies was then refused for good:
  the same message id gave the same refusal to mended code after a reopen. I changed the id to carry the place of
  the listener at open, so each open tries again. The saved place keeps the event from being handled twice.
- 08:05. The same feed on a copy of the rival's build. One wrong name in my own test file, then green. Tries: 2.
- 08:06. I wrote `@ts-expect-error` lines for a wrong event and a wrong input. Both were unused: my first type for
  the declaration checked nothing, since a candidate 2 program's `program` field is typed as any program. I moved
  the check to the `declaration` field. Now four wrong declarations fail to compile.

## Decisions I made alone

- The notebook says a second event, `wrote`, with the note's text. The spec's `saved` has only the id, and the
  checks compare it exactly. The host shows `saved` and hides `wrote`.
- The place is a state of the listener, not a record of the feed as in the kernel's `Connection`.
- A hearing that fails stops the feed at that event. Nothing later is carried until new code is opened.
- `edit` is mine. The spec has none. Its failures are `Empty` and `NoNote`.
