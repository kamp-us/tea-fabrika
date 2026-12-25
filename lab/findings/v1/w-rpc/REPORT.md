# w-rpc: how much of the program model can upstream `effect/rpc` own?

**The answer.** Upstream can own the caller's side whole, and the types of the author's side. It cannot own the step,
the durable message id, or the refusal of an undeclared handler. Few lines of ours go away (about 20 of the 340 in the
two stand-ins). What goes away is concepts: our own client, our own handler types and our own word for "this handler
runs in a step" all become upstream's words. Effect 4.2.2. 19 tests pass, and `tsc` is clean over `findings/v1`.

| Part                                                            | Upstream can own it?                                                       | Lines of ours                                                                                                        |
| --------------------------------------------------------------- | -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| A typed client for callers                                      | Yes, all of it. `RpcClient.makeNoSerialization` over `process.send`        | Adds a 66-line adapter (`client.ts`), about 30 of logic. Deletes no stand-in lines: there was no typed client before |
| The message id                                                  | No. Upstream's request id is a per-process counter. Ours rides in a header | 1 header name                                                                                                        |
| `Stopped`, `StepRefused`, `TakenOver`, `Unavailable`            | Yes, as the client's extra error type `E`                                  | 0                                                                                                                    |
| Handler types (`Handlers`, `In`, `Implementation.inputs`, `of`) | Yes: `RpcGroup.HandlersFrom`, `group.toHandlers`, `group.of`               | Deletes about 12 lines of `author/kalfa.ts`                                                                          |
| "A handler runs in a step" (`InStep` in every handler type)     | Yes: one middleware with `provides`, no code                               | Adds 3, and the type is then upstream's                                                                              |
| Refusing an undeclared handler (`NoMore`)                       | No. Upstream takes extra keys in silence                                   | Keeps 1 mapped type (4 lines)                                                                                        |
| Applying middleware to a handler                                | No function is exported. `RpcServer` in a step works but is worse          | Keeps the 15-line loop                                                                                               |
| Reads as a typed thing                                          | Yes: a second middleware that provides less                                | Deletes `Readers` and the second `NoMore` of `candidate2/kalfa.ts`, about 10 lines                                   |
| Events as a stream                                              | Yes on the caller's side: `stream: true`                                   | Adds about 15 lines to the adapter                                                                                   |

How sure: high for what a test or the compiler shows below. Lower for the line counts, which I counted by reading and
did not prove by rewriting the full stand-in. `standin.ts` (71 lines) is the part I did rewrite: inputs only.

## 1. A typed client for free

It works, and it is small. `client.ts` builds an upstream `RpcClient` with `RpcClient.makeNoSerialization(group, {
onFromClient })`. For each `Request` it calls `process.send(tag, payload, { id })` and writes the `Exit` back. A caller
writes `client.save({ text })` and gets upstream's types, spans and interrupt. Tests: `client.test.ts` (8) and
`standin.test.ts` (1).

- **Plain call and typed failure:** the answer is typed, and `Effect.catchTag("Missing", ...)` compiles and runs.
- **The message id** rides in a header, `kalfa-message-id`, given per call (`{ headers }`) or with
  `RpcClient.withHeaders`. The same id twice gives one step and the first answer, a typed failure too. A message that
  was kept by a copy that was then killed gives its first answer to the client after a reopen.
- **Smallest counterexample, the request id as message id:** upstream's id is `requestIdCounter++` (`RpcClient.ts:209`),
  which starts at 0 in each OS process. After a restart, `save("a")` again is swallowed (the caller gets note 1 and no
  second note), and `save("b")` is a defect (same id, other content). So the request id cannot be the durable id.
- **`Stopped` and a refused step** fail the call through `onFromClient`'s own failure. Upstream types that as the
  client's `E`, so `Effect.catchTag("Stopped", ...)` compiles. A step refused as too big arrives as `StepRefused`.
- **A defect** in `send` is a defect of the call.
- **Counterexample for the types:** with the stand-in's `recover: "refuse"`, a handler's death becomes the failure
  `Unanswerable`. No Rpc declares it, so it arrives in the error channel and upstream's type does not list it. If
  `Unanswerable` stays, it has to be in the client's `E`, or declared on the group.
- An interrupt of the caller is not passed on, by choice: a kept message is handled whoever waits.

## 2. Handlers by upstream

Upstream's types can replace ours, with one hole. All checked by the compiler in `handlers.test.ts`.

- `group.toLayer` and `group.toHandlers` refuse a missing handler, a wrong answer and an undeclared failure.
- **Smallest counterexample:** `group.toLayer({ save, archive, neverDeclared })` compiles, and the extra handler is
  dropped in silence at run time. `Handlers extends HandlersFrom<R>` takes extra keys. So `NoMore` stays, as one mapped
  type over upstream's `HandlersFrom` (4 lines, `strict` in the test, and `standin.ts`).
- **The step fits upstream's handler context, by a middleware.** A handler that needs `Step.CurrentStep |
  State.CurrentProcess` makes the Layer need them, at build time, where nobody can give them. Declare
  `class KalfaStep extends RpcMiddleware.Service<KalfaStep, { provides: InStep }>()("KalfaStep")` and put it on the
  group: upstream's `Rpc.ExcludeProvides` takes the step out of the Layer's needs. The middleware has no code. The
  kernel is its code.
- **Counterexample at run time:** `group.accessHandler(tag)` provides the context of build time OVER the one of call
  time (`RpcGroup.ts:359`). A service present at build wins over the step's (test: 101, not 2). So the kernel should
  read the handler entry from the context itself (`standin.ts`), not call `accessHandler`.
- **On the real kernel:** `standin.ts` does this for inputs. `standin.test.ts` runs upstream's client, the kernel's
  step and upstream-typed handlers together, over a reopen.

Lines upstream deletes from `author/kalfa.ts`: `In`, `Handlers`, the `inputs` half of `Implementation` and `NoMore`,
and `of`. About 12 of 244. The page of an author does not change shape.

## 3. Middleware by upstream

No exported function does it. `applyMiddleware` is private (`RpcServer.ts:611`). Tests: `server.test.ts` (5).

- **Control:** our loop over `rpc.middlewares` runs at once inside a step. It stays, at about 6 lines of logic.
- **My hypothesis was wrong.** I expected `RpcServer` to fail inside a step, because it forks a fiber for each request.
  It works: under the synchronous runner the forked fiber runs to its end before the step goes on, and the kernel's
  check for fibers left behind sees none. The step's services reach the handler, and a middleware's refusal is typed.
- **What `RpcServer` brings:** a server span for each request, the concurrency setting, `discard`, streams, and
  upstream's middleware order.
- **What breaks, smallest counterexample:** a handler that dies. With the defaults `RpcServer` sends one `Defect`
  message for the whole client and no `Exit` for the request. Inside a step nothing ever answers, so the step ends as
  "waits", and the real cause is lost. `disableFatalDefects: true` gives an `Exit` again.
- It also needs a `Scope` that outlives the step, a fake client id, and a `Deferred` for each request to get the answer
  back out. That is more of our code than the loop, not less.

Recommendation: keep the loop. Cost: 15 lines stay ours. Sure: high.

## 4. Reads

A middleware is better than both an annotation and a second group. `reads.test.ts`, checked by the compiler.

- **Annotation** (`Rpc.annotate(ReadOnly, true)`): the marked Rpc has the same type as the plain one. Smallest
  counterexample: a read whose handler writes compiles. Good for run time only.
- **Second group** (candidate 2): the type knows, but it needs our own `Readers` type, and a caller holds two things.
- **Middleware** (`KalfaRead`, `provides: State.CurrentProcess`): one group, one client, and the type knows. A read
  that writes leaves `Step.CurrentStep` in the Layer's needs, which is a compile error where the Layer is used. A host
  tells a read from an input at run time by `rpc.middlewares.has(KalfaRead)`.
- The two shapes are the same type: `inputs.merge(reads)` equals the one group. So an author may still write two
  groups on the page, and a caller still gets one client.

A caller would rather have one client. An author would rather have the compiler stop a write in a read. The middleware
gives both. What it costs: the error for a read that writes shows where the Layer is used, not on the handler's line.

## 5. Streams

It fits on the caller's side. `events.test.ts` (1): an Rpc with `stream: true`, and the adapter feeds `process.events`
to the client as `Chunk` messages. The caller gets a typed `Stream` of every event from the first, the old ones and
those said while it is open. After a reopen the same events come again. When the caller stops, upstream sends an
`Interrupt` and stops the feed.

## What this cannot tell us

- The client was run in one OS process only. Nothing here goes over a wire, so `RpcSerialization` and the `Protocol`
  seam were not run. A remote host would put `RpcServer` in front of `process.send`, outside any step. I did not build it.
- The stream test has no back pressure (`supportsAck: false`), no failure in the middle of the stream, and no
  `Unreadable` event. Program outputs as a stream were not tried: the kernel has no stream of a view.
- `standin.ts` covers inputs only. Outputs, events, `recover`, real middleware next to `KalfaStep`, and reads through
  `KalfaRead` on the real kernel were not wired. The read marker is proven at the type level and by a run-time lookup.
- The line counts are read off the stand-ins, not measured by a full rewrite.
- `RpcServer` inside a step was run against a copy of the kernel's `atOnce`, not inside a real kernel step.
- Whether the compile errors read well to an author was not judged. Upstream's errors for a wrong handler are long.
- The two laws of saved state were not tested again here. Nothing in the adapter keeps state, and the reopen tests pass.
- `pnpm lint-prose` was not run: lychee is not on this machine.
