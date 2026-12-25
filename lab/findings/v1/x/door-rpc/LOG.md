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
