# Log: spec-inbox

## Guess, before reading the port closely

I expect the port can carry a build inbox with no change. The runner's answer is one more input with its own
message id, so "work that starts outside the program" needs nothing new.

I expect one weak spot: a snooze that ends by itself. The port has no clock I know of, so time must come in as an
input, or as a field of the message.

What would prove me wrong: a reply the port cannot express (for example a reply that must arrive later with no
input to carry it), or a rule after `reopen` that needs the program to know the time by itself.

## What I decided, and why

- **The runner is the caller of `result`.** The port has no way for the program to call out or to push. So the
  outside work starts when a client reads `asked` or `waiting` and ends when it sends `result`. This fits the port.
- **Time comes in from the caller** (`until` in `snooze`, `now` in `inbox` and `mine`). My guess about the weak
  spot was right: the port has no clock. A snooze that wakes by itself and announces it cannot be said here.
- **Failures have a fixed order** in each row, so two builds cannot both be right with different replies.
- **Five inputs, four questions, five announcements.** Reservations has two, three and two. The task names five
  acts (ask, answer, take, snooze, close) and I did not find a way to keep all of them in fewer inputs.
- **The change uses new names** (`again`, `attempts`, `asked-again`, `finished-again`) and one optional field, so
  no old reply changes shape and the old client can play unchanged.

## The hand check against the port

Every `ok` is a JSON value: an object, a list, or `null`. Every failure is a tag with an object of fields or with
no `data`. `waiting` takes no argument, and the port's `argument` is optional. No reply must arrive later without
an input to carry it. I found no reply the port cannot express.

## Was the guess wrong

No on the main point: the port carries it with no change. The weak spot was as guessed.

## What this cannot tell us

- Nobody built it. A rule here may still be unclear or cost far more on one API than I think.
- The port cannot tell who sent a message, so anyone can send `result`. The spec does not guard the runner.
- With time as an argument, the spec does not test a program that must act when time passes.
- I did not check that the change is about fifty lines, or that it splits the two APIs.
