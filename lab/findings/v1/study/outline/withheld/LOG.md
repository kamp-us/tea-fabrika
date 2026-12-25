# Log of `spec-outline`

## Guess, written before reading the reservations spec

I expect an outline to fit the port without a new reply shape: every input answers with one tagged reply, and
every question answers with a list or one item. I expect the hard part to be identity. An item that is moved or
indented must keep its id, its text and its children, so ids must come from the program and never from a path.

What would prove me wrong: a reply the port cannot carry (for example a whole tree with nesting, if the port only
carries flat values), or a move whose failure needs two declared errors at once (a cycle and a missing parent).

I expect the withheld change to be "move a whole item to another outline or restore a removed item", and that a
lost reply in the middle of it will test whether a resend makes a second copy.
