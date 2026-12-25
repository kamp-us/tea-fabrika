# Log: door-rpc

## The guess, before any run (08:30 UTC)

- Upstream can be the whole wire side: `RpcServer` in front of `process.send`, with `RpcSerialization` JSON and the
  message id in a header. A thin piece of ours stays: one handler for each declared Rpc that calls `send` or `view`.
- The judge passes for all three applications and both changed programs, after some work on questions: a question's
  declared failure is not in the declared outputs, so a question is the most likely first failure.
- The port gives a name known only at run time. Upstream's typed client does not take one without a cast. I expect
  the wire's own messages (`Request` in, `Exit` out) to be a better fit for the port than `RpcClient`.
- Upstream refuses a wrong name and a bad payload as a defect and not as a declared failure, so a host must still
  choose what to tell a caller.
- A failure with a field called `message` comes through whole, since the schema encodes it.
- Size: about 60 to 80 lines of ours, so not smaller than the hand-made 56, with fewer casts (I say 2 or 3, not 0).

What would prove me wrong: a hidden check that fails for a reason in upstream; a step that never answers; a declared
failure that loses its fields; or a door with no cast.

## What happened (all times UTC, 25 December 2026)

- 08:30. First run of the judge: 35 tests failed, all from one cause. The door sent `{}` for a question with no
  payload, and upstream's JSON takes only `null` there. Two small edits, and 129 of 129 passed.
- 08:31 to 08:33. Types. Passing tests had one type error under them. The residue of a group "of any program" is
  `unknown`, and one cast stays for it.
- 08:33. Both doors asked the same things side by side. Found: the hand-made door refuses a date sent as an input, and
  drops four field names. Mine gave no answer after a close.
- 08:34. A finalizer and a race mended the call with no answer. The hand-made door has the same hole for a call in
  flight at a kill.
- 08:35. Two calls with one request id in one body, sent as the very first call, stopped the door for every later
  caller. Cause: the call ran on the fiber of upstream's loop, since the loop had not started. One `yieldNow` mends it.
- 08:36. Seven parts of `serve.ts` taken out one at a time. Each one made at least one test fail. For
  `disableFatalDefects` the failures are about the form of the reply only.

## The guesses

| Guess                                                               | Result                                                                                |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Upstream can be the whole wire side, with a thin piece of ours      | Right                                                                                 |
| The judge passes after some work on questions                       | Right, for another reason: the empty payload, not a declared failure                  |
| The wire's own messages fit the port better than `RpcClient`        | Right for a name known at run time. The typed client works on the same door           |
| A wrong name and a bad payload come as a defect                     | Right                                                                                 |
| A field called `message` comes through whole                        | Right                                                                                 |
| 60 to 80 lines of ours, 2 or 3 casts                                | Lines wrong: 116 of code, 61 of them the door and 55 the study's port. Casts right: 2 |
| Not guessed: a call that never gets an answer, and a loop that ends | Both were real, and both are ours to mend                                             |
