/**
 * NOT TODAY'S PRODUCT. The smallest addition that lets a stranger write Undo with no list of states: two calls a step
 * can make. In the product they would sit in `kalfa/program/src/internal/step.ts`, beside `emit`, over the buffer that
 * file already has. Here they reach that private buffer by its service key, which a stranger must not do.
 */
import { State, type Program } from "@kalfa/program";
import { Context, Effect, Schema } from "effect";

interface Buffer {
  readonly model: Readonly<Record<string, Schema.Json>>;
  readonly writes: Map<string, { readonly state: State.Any; readonly value: unknown }>;
}
class PrivateBuffer extends Context.Service<PrivateBuffer, Buffer>()("@kalfa/program/StepBuffer") {}
const buffer = Effect.contextWith((context: Context.Context<Program.Step>) =>
  Effect.succeed(Context.getUnsafe(context as Context.Context<any>, PrivateBuffer) as Buffer),
);

export interface Change {
  readonly state: string;
  /** The value before this step in its JSON form: the saved one, or the state's first value. */
  readonly before: Schema.Json;
}

/** Every state this step has written so far, whoever declared it. */
export const changes: Effect.Effect<ReadonlyArray<Change>, never, Program.Step> = Effect.flatMap(buffer, (held) =>
  Effect.forEach(held.writes, ([name, { state }]) =>
    name in held.model
      ? Effect.succeed({ state: name, before: held.model[name]! })
      : Effect.map(
          Effect.orDie(Schema.encodeEffect(Schema.toCodecJson(state.schema) as Schema.Codec<any, Schema.Json>)(state.defaultValue())),
          (before) => ({ state: name, before }),
        ),
  ),
);

/** Writes a saved value back under its name, and gives the one it replaces. A program that no longer has the state keeps the value unread. */
export const restore = ({ state: name, before }: Change): Effect.Effect<Change, never, Program.Step> =>
  Effect.flatMap(buffer, (held) =>
    Effect.sync(() => {
      const now = held.model[name]!; // It was written once, so it is saved.
      held.writes.set(name, { state: State.make(name as "any", { schema: Schema.Json, defaultValue: () => null }), value: before });
      return { state: name, before: now };
    }),
  );
