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

## Results so far (06:46 UTC)

- Experiment 1: all of the hypothesis held. 8 tests in `client.test.ts`. One thing more than I guessed: with
  `recover: "refuse"` the stand-in turns a handler's death into the failure `Unanswerable`, which no Rpc declares, so
  upstream's client type is wrong about it at run time.
- Experiment 2: all of the hypothesis held, checked by `tsc` with `@ts-expect-error` in `handlers.test.ts`.

## Experiment 3, a sharper hypothesis after reading `RpcServer.ts:268-420` and the kernel's `atOnce` (`Process.ts:118`)

`RpcServer` forks one fiber for each request (`Effect.runForkWith`, line 414). The kernel runs a step with the
synchronous runner and calls any fiber left behind a defect. So a step cannot go through `RpcServer`: I expect "waits,
or leaves work running". The writer's context does reach the handler (`handlerContext` merges it), so outside a step it
would work.

## Experiment 4, one more option to test

A middleware IS in an Rpc's type, and it can say `provides`. So a read could be marked by a middleware that provides
`State.CurrentProcess` alone, in the same group as the inputs, whose middleware provides the step. I expect a read that
writes to leave `Step.CurrentStep` in the Layer's needs, which is a compile error where the Layer is used.

## Results (06:49 UTC)

- Experiment 3: the hypothesis was WRONG. `RpcServer` inside the synchronous runner works: the forked fiber ends before
  the step goes on. What does break is a handler that dies (a `Defect` for the client, no `Exit` for the request).
- Experiment 4: held, and the middleware option works at the type level: a read that writes leaves `Step.CurrentStep`
  in the Layer's needs.
- Experiment 5: held. One test.
- Extra: `standin.ts` puts experiments 1 and 2 on the real kernel. One counterexample found on the way: `accessHandler`
  provides the build's context over the call's.

Decisions made alone: the durable id rides in a header named `kalfa-message-id`. An interrupt of the caller is not
passed to the process. The stand-in reads upstream's handler entry from the context and does not call `accessHandler`.
