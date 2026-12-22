/** The kernel checks one start. Only the host knows who is calling and how to decide. */
import * as Hidden from "@kalfa/diagnostics/Hidden";
import { Process, Program } from "@kalfa/program";
import { Context, Effect, Schema, Stream } from "effect";

export const Target = Schema.Struct({
  room: Schema.NonEmptyString,
  name: Process.Name,
  id: Program.DeliveryId,
});
type Target = typeof Target.Type;

export class StartRefused extends Schema.TaggedError<StartRefused>()("StartRefused", {
  reason: Schema.Literals(["invalid", "unauthenticated", "denied", "unavailable", "too-large"]),
  cause: Schema.optional(Hidden.Cause),
}) {}

export class Door extends Context.Service<
  Door,
  {
    readonly check: (target: Target) => Effect.Effect<Program.Metadata, StartRefused>;
  }
>()("@kalfa/kernel/Door") {}

/** Dispatch exactly the values the door saw, even if the caller changes its object while waiting. */
export const start = Effect.fn("kernel.start")(function* <
  N extends string,
  O,
  E,
  R,
  I extends Program.NoInit | Program.HasInit<never>,
>(
  { room, name, id }: Target,
  program: Program.Program<N, never, typeof Process.Name.Type, O, E, R, I>,
) {
  const door = yield* Door;
  const metadata = yield* door.check(Object.freeze({ room, name, id }));
  const delivery = Program.deliver(name, { id, metadata });
  const shown = yield* Stream.fromIterable([delivery]).pipe(program(), Stream.runCollect);
  if (shown.length !== 1) return yield* new StartRefused({ reason: "unavailable" });
  return shown;
});
export * from "./Tree.ts";
export * from "./Control.ts";
export { roomAt } from "./Room.ts";
