# In the first build a limited room is quiet, not secret

A room can be limited to some people (0124). Decision 0076 lets every signed-in client read every stream of the Ledger,
and says no stream can be hidden from one member. We decided that in the first build a limited room is quiet, not
secret: fabsh hides it, and the `kalfa` command still reads its entries. We chose this because a read check inside the
Ledger is large, and 0076 was written when a project was one trust zone with nothing to hide.

## Consequences

- A limited room is hidden in fabsh only. It is not hidden from a signed-in command.
- A read check inside the Ledger is its own piece of work, with no ticket yet. 0076 stands until that work is done.

The full answer, with its traces, is in [What is fabsh's folder tree, and how does a bare name resolve at the
prompt?](https://github.com/kamp-us/tea-fabrika/issues/3571#issuecomment-7691006706).
