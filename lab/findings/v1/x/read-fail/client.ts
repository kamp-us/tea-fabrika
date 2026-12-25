/** An upstream `RpcClient` over the READS of a Kalfa process: `w-rpc/client.ts`, with `view` where it has `send`. */
import { Effect, Exit, type Scope } from "effect";
import { type Rpc, RpcClient, type RpcGroup } from "effect/rpc";

import type { Process } from "../../../../candidates/joined/kalfa/index.ts";

const troubles = new Set(["Stopped", "StepRefused", "TakenOver", "Unavailable"]);
export const reads = <Rpcs extends Rpc.Any>(
  group: RpcGroup.RpcGroup<Rpcs>,
  process: { readonly view: (view: any, argument?: unknown) => Effect.Effect<any, any> },
): Effect.Effect<
  RpcClient.RpcClient<Rpcs, Process.Trouble>,
  never,
  Scope.Scope | Rpc.MiddlewareClient<Rpcs>
> =>
  Effect.gen(function* () {
    const made: Effect.Success<
      ReturnType<typeof RpcClient.makeNoSerialization<Rpcs, Process.Trouble, false>>
    > = yield* RpcClient.makeNoSerialization(group, {
      onFromClient: ({ message }) => {
        if (message._tag !== "Request") return Effect.void;
        return Effect.flatMap(
          Effect.exit(process.view(`read:${message.tag}`, message.payload)),
          (exit): Effect.Effect<void, Process.Trouble> => {
            if (Exit.isFailure(exit)) {
              const failure = exit.cause.reasons.find((reason) => reason._tag === "Fail");
              if (failure !== undefined && troubles.has((failure.error as any)?._tag))
                return Effect.fail(failure.error as Process.Trouble);
            }
            return made.write({
              _tag: "Exit",
              clientId: 0,
              requestId: message.id,
              exit: exit as never,
            });
          },
        );
      },
    });
    return made.client;
  });
