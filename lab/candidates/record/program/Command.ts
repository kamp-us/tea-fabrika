/**
 * A command is a piece of outside work, asked for as data. A step requests it. The request is kept with the step, the
 * work runs outside any step, and its answer is handled in a step of its own.
 *
 * Work whose answer was kept never runs again. A stop before that runs it again under the same request id, so work
 * that must not happen twice hands that id to whoever does it.
 */
import { Effect, Schema } from "effect";
import { State } from "../state/index.ts";
import { Current } from "../state/internal.ts";
import { type Payload as PayloadInput, type Said, type ToSchema, toSchema } from "./Program.ts";

/** The requirement of code that requests the command `Name`. A program provides it for the commands it lists. */
export interface Request<out Name extends string> {
  readonly "~kalfa/Command/Request": Name;
}

export interface Command<out Name extends string, in out Payload, out Event, out Needs, out StepNeeds> {
  readonly name: Name;
  readonly payload: Schema.Codec<Payload, any>;
  readonly success: Schema.Codec<any, any>;
  readonly error: Schema.Codec<any, any>;
  readonly mode: "queue" | "concurrent";
  readonly run: (payload: any, request: { readonly id: string }) => Effect.Effect<any, any, any>;
  readonly onSuccess: (value: any, payload: any) => Effect.Effect<Said<any>, never, any>;
  readonly onFailure: (error: any, payload: any) => Effect.Effect<Said<any>, never, any>;
  readonly "~Event": Event;
  readonly "~Needs": Needs;
  readonly "~StepNeeds": StepNeeds;
}
export type Any = Command<string, any, any, any, any>;

type Step = Effect.Effect<any, never, any>;
type EventIn<S> = S extends Effect.Effect<infer A, any, any> ? (A extends ReadonlyArray<infer X> ? X : A) : never;
type NeedsOf<S> = S extends Effect.Effect<any, any, infer R> ? R : never;

/**
 * Declares a command.
 *
 * - `run` does the work. It is an ordinary Effect: it may wait, retry, time out and use the host's services.
 * - `onSuccess` and `onFailure` are steps. They get the answer and the payload, and return the events they say.
 * - `mode` is `queue` when left out: one at a time, in the order asked, so that an old answer never lands after a new
 *   one. `concurrent` runs them side by side.
 *
 * A defect in `run` is logged and the work is tried again.
 */
export const make: {
  <
    const Name extends string,
    const Payload extends PayloadInput,
    Success extends Schema.Codec<any, any>,
    Failure extends Schema.Codec<any, any>,
    Needs,
    Ok extends Step,
    Bad extends Step,
  >(
    name: Name,
    options: {
      readonly payload: Payload;
      readonly success: Success;
      readonly error: Failure;
      readonly mode?: "queue" | "concurrent";
      readonly run: (payload: ToSchema<Payload>["Type"], request: { readonly id: string }) => Effect.Effect<Success["Type"], Failure["Type"], Needs>;
      readonly onSuccess: (value: Success["Type"], payload: ToSchema<Payload>["Type"]) => Ok;
      readonly onFailure: (error: Failure["Type"], payload: ToSchema<Payload>["Type"]) => Bad;
    },
  ): Command<Name, ToSchema<Payload>["Type"], EventIn<Ok> | EventIn<Bad>, Needs, NeedsOf<Ok> | NeedsOf<Bad>>;
  <
    const Name extends string,
    const Payload extends PayloadInput,
    Success extends Schema.Codec<any, any>,
    Needs,
    Ok extends Step,
  >(
    name: Name,
    options: {
      readonly payload: Payload;
      readonly success: Success;
      readonly mode?: "queue" | "concurrent";
      readonly run: (payload: ToSchema<Payload>["Type"], request: { readonly id: string }) => Effect.Effect<Success["Type"], never, Needs>;
      readonly onSuccess: (value: Success["Type"], payload: ToSchema<Payload>["Type"]) => Ok;
    },
  ): Command<Name, ToSchema<Payload>["Type"], EventIn<Ok>, Needs, NeedsOf<Ok>>;
} = (name: string, options: any): any => ({
  error: Schema.Never,
  mode: "queue",
  onFailure: () => Effect.succeed([]),
  ...options,
  name,
  payload: toSchema(options.payload),
});

const Asked = Schema.Struct({
  command: Schema.String,
  payload: Schema.Json,
  root: Schema.optionalKey(Schema.Int),
  /** The answer of the outside world, when a step could not take it yet. */
  answer: Schema.optionalKey(Schema.Union([Schema.Struct({ success: Schema.Json }), Schema.Struct({ failure: Schema.Json })])),
});
export type Asked = typeof Asked.Type;

/** Every request whose answer is not handled yet. It is a state like any other, so it is kept with the step. */
export const pending = State.family("Kalfa/pending", {
  schema: Asked,
}).annotate(State.ForwardOnly, true);

/** Asks for a command. It runs once this step is kept, and not at all if the step fails. */
export const request = <Name extends string, Payload>(
  self: Command<Name, Payload, any, any, any>,
  payload: NoInfer<Payload>,
): Effect.Effect<void, never, Request<Name>> =>
  Effect.map(Current, (step) => {
    const { root, seq } = step.info;
    step.set(pending(`${seq}.${step.serial()}`), {
      command: self.name,
      payload: Schema.encodeUnknownSync(Schema.toCodecJson(self.payload))(payload) as Schema.Json,
      ...(root === undefined ? {} : { root }),
    });
  }) as any;

/** The payloads of this command's requests that are not answered yet, oldest first. */
export const waiting = <Name extends string, Payload>(
  self: Command<Name, Payload, any, any, any>,
): Effect.Effect<ReadonlyArray<Payload>, never, Request<Name>> =>
  Effect.map(State.entries(pending), (all) =>
    all.filter(([, each]) => each.command === self.name).map(([, each]) => Schema.decodeUnknownSync(Schema.toCodecJson(self.payload))(each.payload)),
  ) as any;
