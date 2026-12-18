# Named call as a real child process

This experiment uses the existing Program and Effect runtime in one memory place. The local fake tracker reads ticket 7 and replies with its title. The flow starts the child under `flow/lookup`. A second process observes the outcome.

Run these commands from the checkout root. They require Node 26.13.0 and the installed workspace dependencies.

```sh
node kalfa/program/prototype/flow-run/calls/runtime/read.ts
node kalfa/program/prototype/flow-run/calls/runtime/read.ts --spoof
pnpm exec tsc --ignoreConfig --noEmit --strict --target ES2024 --module NodeNext --moduleResolution NodeNext --allowImportingTsExtensions --skipLibCheck --types node kalfa/program/prototype/flow-run/calls/runtime/read.ts
```

The first printed error is expected in both runs. The probe asserts that starting a program whose init calls `Process.send` returns `not_started` and the tracker has read nothing. Init has no tool access or caller identity today. The test works around this by having the parent send an ordinary start message after the child starts. The test treats this message as internal. No person is asked to provide it. The runtime accepts it like any other input. The startup mechanism for fabsh is still open.

## What ran

1. The parent starts and monitors the child. Its start message prompts the child to send a read with the ticket and request id. One tracker read.
2. An app sends a wrong request id. The child rejects it. The fake tracker then sends two identical valid replies.
3. The first reply turn saves the outcome in Program state and sends a message to the parent. The second reply finds the saved outcome and does nothing.
4. The child's next turn deliberately fails. The supervisor restarts it and replays that turn. A third tracker reply now finds the saved state in the child's journal across the restart, so it also does nothing.
5. The parent sends to the observer and then deliberately fails before its own state commits. It restarts under a new pid and runs that same turn again. The runtime uses its saved send answer, so the observer receives one outcome.
6. The parent monitors the new child life, explicitly terminates it, and receives the real down message. It heard both the old pid's defect and the new pid's shutdown. A later send to the ended name fails.

The ordinary run asserts one tracker read, one child outcome, two ignored duplicate replies, two parent attempts, one observer outcome, distinct child pids, and a failed late send. The child also uses the real Program output function to show its saved state. The output function gives the same found value four times, beginning with the first valid reply and continuing after the restart. The test records those four calls in the `shown` array. The array counts output function calls. The parent gets its single outcome through an explicit send. The runtime has no saved event to inspect. Both child and parent restart within the memory runtime, using the real journals and saved tool answers. The test adds counters and picks when the crashes happen.

The second run sends a matching request id from the app, with a deliberately different title. The fake tracker never releases its own reply. The child accepts the app's injected title and the observer sees it once. The fixture matches request ids but has no identity or admission guard. Request matching alone cannot establish who answered. The finding applies to this local fixture and its memory messages. Product security is outside the experiment.

## What this cannot tell us

- The parent receives an additional explicit `Process.send` from the child. It does not subscribe to a Program event. The Program API has inputs and outputs. It lacks an event slot and a subscription for child events. The memory registry consumes each child's output stream and discards its values. See [the Program output API](../../../../src/Program.ts#L260), [the runtime output step](../../../../src/internal/process.ts#L426), and [the registry drain](../../../../src/internal/registry.ts#L632).
- The child terminates only after its parent calls `Process.terminateChild`. The resulting reason is shutdown. Finishing a child after one result and routing its final outcome only once need runtime work. The two down notices give the exit reason. The test knows which death will lead to a restart because it picked the policy.
- The test sends a reply directly using the process service. The child matches request ids and ignores duplicates. It does not check sender identity. No call adapter or input restrictions have been implemented here.
- The runtime's journal saves the outcome state at the end of the turn. The explicit send can leave before that commit, and the replay proof deliberately fails after the parent send has returned and its tool answer has been saved. The experiment does not prove atomic state and outcome dispatch or retry safety in the gap between send and saved answer.
- These are supervised process restarts within one memory place. The app and registry stay alive. The experiment uses no disk Ledger, network, hosted runner, or real OS signal.
- No fabsh compiler or new event/termination primitive was built here.
