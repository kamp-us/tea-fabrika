# Log: spec-inbox

## Guess, before reading the port closely

I expect the port can carry a build inbox with no change. The runner's answer is one more input with its own
message id, so "work that starts outside the program" needs nothing new.

I expect one weak spot: a snooze that ends by itself. The port has no clock I know of, so time must come in as an
input, or as a field of the message.

What would prove me wrong: a reply the port cannot express (for example a reply that must arrive later with no
input to carry it), or a rule after `reopen` that needs the program to know the time by itself.
