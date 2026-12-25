# w-rpc log: how much of the program model can upstream `effect/rpc` own?

Hypotheses are written here before each run. Results follow each one. Effect 4.2.2, source read in
`lab/node_modules/effect/src/rpc`.

## Experiment 1: a typed client for free

Hypothesis, before the run:

- `RpcClient.makeNoSerialization(group, { onFromClient })` is the smallest seam. Its `onFromClient` gets a decoded
  `Request` (`id`, `tag`, `payload`, `headers`). An adapter of under 40 lines can call `process.send(tag, payload, { id })`
  and write back an `Exit` message. The caller gets `client.save({ text })` with upstream's types.
- The upstream request id cannot be the durable message id. It is a counter that starts at 0 in each OS process
  (`RpcClient.ts:209`). After a restart a new request gets an old id, and Kalfa then gives the old answer or dies.
  The durable id has to travel some other way: a header on the call is my guess.
- A typed failure of the Rpc comes back typed. `Stopped` and `StepRefused` are not in any Rpc's error schema, so they
  must go in the client's extra error type `E` (the failure of `onFromClient`).
- A defect in `send` becomes a defect of the call.
- Control: the same sends by `process.send` itself give the same answers.

## Experiment 2: handlers by upstream

Hypothesis, before the run:

- `group.toLayer` refuses a missing handler at compile time (`Handlers extends HandlersFrom<R>`).
- It does NOT refuse an undeclared handler: a generic bound takes extra keys. So `NoMore` stays ours.
- A handler that needs `Step.CurrentStep | State.CurrentProcess` types as a Layer that requires them, which is wrong:
  the step exists per call, not at build. A middleware declared with `provides: InStep` on the group should remove them
  from the Layer's needs (`Rpc.ExcludeProvides`). Then "the kernel's step" is a middleware in upstream's words.
- At run time, `group.accessHandler(tag)` gives the handler back, so the kernel can run it inside a step.

## Experiment 3: middleware by upstream

Hypothesis, before the run: upstream's `applyMiddleware` is not exported (`RpcServer.ts:611`), so there is no function
to call. `RpcServer.makeNoSerialization` can be fed one `Request` inside a step, but it forks the handler into its own
fiber, so the step's services may not reach it and the step would have to wait on a fiber it does not own.

## Experiment 4: reads

Hypothesis, before the run: an annotation (`Rpc.annotate(ReadOnly, true)`) is seen at run time only. The type of an Rpc
does not carry its annotations, so the type of a read's handler cannot forbid a write. A second group can. So the second
group is better for the author, and one group with an annotation is better for the caller (one client).

## Experiment 5: streams

Hypothesis, before the run: `process.events` fits an Rpc with `stream: true` on the client side: the adapter writes
`Chunk` messages and the caller gets a `Stream`. It is a read, not an input, so it belongs with the reads.
