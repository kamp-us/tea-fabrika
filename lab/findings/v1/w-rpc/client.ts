/**
 * Experiment 1. An upstream `RpcClient` whose other end is a Kalfa process. Nothing of the client is ours: the types,
 * the spans and the interrupt are upstream's. Ours is the adapter under it.
 *
 * The durable message id rides in a header, because upstream's request id is a counter that starts again at 0 in each
 * OS process. `idFromRequest` is the wrong way, kept for the counterexample.
 */
import { Effect, Exit, type Scope } from "effect";
import { type Rpc, RpcClient, type RpcGroup } from "effect/rpc";

import type { Process } from "../../../candidates/joined/kalfa/index.ts";

/** The header that names the message. The same name again gives the first answer. */
export const MessageId = "kalfa-message-id";
/** What a call can fail with besides its Rpc's own failure: the process, not the handler, said no. */
export type Trouble = Process.Trouble;
const troubles = new Set(["Stopped", "StepRefused", "TakenOver", "Unavailable"]);
const isTrouble = (error: unknown): error is Trouble =>
  typeof error === "object" && error !== null && troubles.has((error as { _tag?: string })._tag!);

export const make = <Rpcs extends Rpc.Any>(
  group: RpcGroup.RpcGroup<Rpcs>,
  process: Pick<Process.Process<any>, "send">,
  options: { readonly idFromRequest?: boolean; readonly generateRequestId?: () => number } = {},
): Effect.Effect<
  RpcClient.RpcClient<Rpcs, Trouble>,
  never,
  Scope.Scope | Rpc.MiddlewareClient<Rpcs>
> =>
  Effect.gen(function* () {
    const made: Effect.Success<
      ReturnType<typeof RpcClient.makeNoSerialization<Rpcs, Trouble, false>>
    > = yield* RpcClient.makeNoSerialization(group, {
      ...(options.generateRequestId === undefined
        ? {}
        : { generateRequestId: options.generateRequestId as never }),
      onFromClient: ({ message }) => {
        // An interrupt is not passed on: a message that was kept is handled, whoever waits for it.
        if (message._tag !== "Request") return Effect.void;
        const id = options.idFromRequest ? `rpc-${message.id}` : message.headers[MessageId];
        return Effect.flatMap(
          Effect.exit(
            (process.send as any)(
              message.tag,
              message.payload,
              id === undefined ? undefined : { id },
            ) as Effect.Effect<unknown, unknown>,
          ),
          (exit): Effect.Effect<void, Trouble> => {
            if (Exit.isFailure(exit)) {
              const failure = exit.cause.reasons.find((reason) => reason._tag === "Fail");
              if (failure !== undefined && isTrouble(failure.error))
                return Effect.fail(failure.error);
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
