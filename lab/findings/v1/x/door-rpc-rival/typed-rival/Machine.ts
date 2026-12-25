/**
 * The rival: one model, pure steps, libraries as slices and folds. A research candidate, built to beat the author page
 * of `../../author/`, on the same kernel so that the record, replay and message ids are the same.
 *
 * - A program is ONE object. Its inputs carry their handlers. A handler is a pure function of the model and the
 *   payload. It gives the next model, an answer, events and asks for outside work, or a typed failure.
 * - Nothing is written before the handler has ended and its answer has been checked. So there is no step that wrote
 *   and then died, and a bad answer is a failure of that one message.
 * - An output is a pure read of the model, and may take an argument.
 * - A library is a `Use`: a slice of the model, a fold over every step, and inputs and outputs of its own. A fold is
 *   pure and is given the model before and after. It cannot refuse a step. One that throws is set aside: its slice
 *   stays as it was and is marked.
 */
import { Cause, Effect, type Layer, Schema } from "effect";

import { Command, Program as Joined, State } from "../../../../../candidates/joined/kalfa/index.ts";
import { Unanswerable } from "../../../rival/Machine.ts";

type Fields = Schema.Struct.Fields;
export type Model = Record<string, unknown>;
/** What a fold is told about a step. `nonce` is new for every step, for a library that needs a name nobody else has. */
export interface StepInfo {
  readonly name: string;
  readonly kind: "input" | "answer";
  readonly payload: unknown;
  readonly asked: boolean;
  readonly nonce: string;
  /** How many steps this program has kept, this one included. A library that sees a jump was away. */
  readonly count: number;
}
export class Failed<E> {
  readonly _tag = "Failed";
  readonly error: E;
  constructor(error: E) {
    this.error = error;
  }
}
/** A typed failure of a handler. Nothing is kept. */
export const fail = <E>(error: E) => new Failed(error);
export interface Next<M, A> {
  /** The keys of the model that change. */
  readonly model?: Partial<M>;
  readonly answer: A;
  readonly events?: ReadonlyArray<readonly [tag: string, event: unknown]>;
  readonly asks?: ReadonlyArray<readonly [command: string, payload: unknown]>;
}
export interface Input<M> {
  readonly payload: Fields;
  readonly success: Schema.Top;
  readonly error?: Schema.Top;
  readonly run: (model: M, payload: any) => Next<M, any> | Failed<any>;
}
export interface Output<M> {
  readonly schema: Schema.Top;
  /** What the question is asked with. Left out, it is asked with nothing. */
  readonly argument?: Schema.Top;
  readonly read: (model: M, argument?: any) => unknown;
}
export interface Outside<M> {
  readonly payload: Fields;
  readonly success: Schema.Top;
  readonly error?: Schema.Top;
  readonly run: (payload: any, request: { readonly id: string }) => Effect.Effect<any, any>;
  readonly onSuccess: (model: M, value: any, payload: any) => Omit<Next<M, void>, "answer">;
  readonly onFailure?: (model: M, error: any, payload: any) => Omit<Next<M, void>, "answer">;
}
/** The schemas of one input or question, kept for a typed caller. It is only a type: nothing of it is there at run time. */
export interface Typed<P extends Schema.Top, S extends Schema.Top, E extends Schema.Top> {
  readonly "~typed"?: readonly [payload: P, success: S, error: E];
}
/** What a library adds to a program. */
export interface Use {
  readonly key: string;
  readonly slice: Schema.Top;
  readonly init: () => unknown;
  readonly fold?: (slice: any, before: Model, after: Model, step: StepInfo) => unknown;
  readonly inputs?: Record<string, Input<any>>;
  readonly outputs?: Record<string, Output<any>>;
}
/** What stands on record for a message whose handler threw, or whose answer did not fit. Nothing of it is kept. */
export { Unanswerable };

/** Typed helpers for one model. `input` and `output` give each handler its own types. */
export const model = <const F extends Fields>(fields: F) => {
  type M = Schema.Struct<F>["Type"];
  return {
    fields,
    input: <
      const P extends Fields,
      S extends Schema.Top,
      E extends Schema.Top = Schema.Never,
    >(definition: {
      readonly payload: P;
      readonly success: S;
      readonly error?: E;
      readonly run: (
        model: M,
        payload: Schema.Struct<P>["Type"],
      ) => Next<M, S["Type"]> | Failed<E["Type"]>;
    }): Input<M> & Typed<Schema.Struct<P>, S, E> => definition,
    output: <S extends Schema.Top, A extends Schema.Top = Schema.Void>(
      schema: S,
      read: (model: M, argument: A["Type"]) => S["Type"],
      argument?: A,
    ): Output<M> & Typed<A, S, Schema.Never> => ({
      schema,
      read: read as Output<M>["read"],
      ...(argument === undefined ? {} : { argument }),
    }),
    outside: <
      const P extends Fields,
      S extends Schema.Top,
      E extends Schema.Top = Schema.Never,
    >(definition: {
      readonly payload: P;
      readonly success: S;
      readonly error?: E;
      readonly run: (
        payload: Schema.Struct<P>["Type"],
        request: { readonly id: string },
      ) => Effect.Effect<S["Type"], E["Type"]>;
      readonly onSuccess: (
        model: M,
        value: S["Type"],
        payload: Schema.Struct<P>["Type"],
      ) => Omit<Next<M, void>, "answer">;
      readonly onFailure?: (
        model: M,
        error: E["Type"],
        payload: Schema.Struct<P>["Type"],
      ) => Omit<Next<M, void>, "answer">;
    }): Outside<M> => definition,
  };
};

export interface Machine<I = Record<string, Input<any>>, O = Record<string, Output<any>>> {
  /** The author's inputs and outputs with their types. Only a type. */
  readonly "~typed"?: readonly [inputs: I, outputs: O];
  readonly name: string;
  /** The public contract, as data: every input, output and event, the libraries' included. */
  readonly declaration: {
    readonly inputs: Record<
      string,
      { readonly payload: Fields; readonly success: Schema.Top; readonly error?: Schema.Top }
    >;
    readonly outputs: Record<string, Schema.Top>;
    readonly questions: Record<string, Schema.Top>;
    readonly events: Record<string, Schema.Top>;
  };
  readonly program: Joined.Any;
  readonly layer: Layer.Layer<any, never, never>;
  /** Reads an output from a model. Pure. */
  readonly read: (model: unknown, output: string, argument?: unknown) => unknown;
  /** What a test may set to see a fold fail. */
  readonly behind: (model: unknown) => ReadonlyArray<string>;
}

export const make = <
  const F extends Fields,
  const I extends Record<string, Input<Schema.Struct<F>["Type"]>>,
  const O extends Record<string, Output<Schema.Struct<F>["Type"]>> = {},
>(
  name: string,
  spec: {
    readonly model: F;
    readonly init: () => Schema.Struct<F>["Type"];
    readonly inputs: I;
    readonly outputs?: O;
    readonly events?: Record<string, Schema.Top>;
    readonly outside?: Record<string, Outside<Schema.Struct<F>["Type"]>>;
    readonly uses?: ReadonlyArray<Use>;
    /** The keys of libraries that were here before and are gone on purpose. Their slices stay where they are. */
    readonly retired?: ReadonlyArray<string>;
  },
): Machine<I, O> => {
  const uses = [...(spec.uses ?? [])].toSorted((a, b) => (a.key < b.key ? -1 : 1));
  const inputs: Record<string, Input<any>> = { ...spec.inputs };
  const outputs: Record<string, Output<any>> = { ...spec.outputs };
  for (const use of uses) {
    for (const [tag, input] of Object.entries(use.inputs ?? {})) {
      if (tag in inputs)
        throw new Error(
          `"${name}": the input "${tag}" is declared twice, the second time by "${use.key}"`,
        );
      inputs[tag] = input;
    }
    for (const [output, read] of Object.entries(use.outputs ?? {})) {
      if (output in outputs)
        throw new Error(
          `"${name}": the output "${output}" is declared twice, the second time by "${use.key}"`,
        );
      outputs[output] = read;
    }
    if (use.key in spec.model)
      throw new Error(`"${name}": the key "${use.key}" is the author's and a library's`);
  }
  if (new Set(uses.map(({ key }) => key)).size !== uses.length)
    throw new Error(`"${name}": two libraries under one key`);
  const Whole = Schema.Struct({
    ...spec.model,
    // A library may be added to a program that has a record already, so its slice may be missing. It is filled at the next step.
    ...Object.fromEntries(uses.map((use) => [use.key, Schema.optionalKey(use.slice)])),
    ...Object.fromEntries(
      (spec.retired ?? []).map((key) => [key, Schema.optionalKey(Schema.Unknown)]),
    ),
    /** The libraries whose fold threw, and are behind. */
    $behind: Schema.Array(Schema.String),
    $steps: Schema.Int,
  });
  const filled = (model: Model): Model => ({
    ...Object.fromEntries(
      uses.filter((use) => !(use.key in model)).map((use) => [use.key, use.init()]),
    ),
    ...model,
  });
  const first = (): Model => ({
    ...spec.init(),
    ...Object.fromEntries(uses.map((use) => [use.key, use.init()])),
    $behind: [],
    $steps: 0,
  });
  const failures = Object.values(inputs).flatMap((input) =>
    input.error === undefined ? [] : [input.error],
  );
  const program = Joined.make(name, {
    inputs: Object.fromEntries(Object.entries(inputs).map(([tag, input]) => [tag, input.payload])),
    replies: Object.fromEntries(Object.entries(inputs).map(([tag, input]) => [tag, input.success])),
    events: spec.events ?? {},
    views: { model: Whole },
    error: Schema.Union([...failures, Unanswerable]),
  } as never) as any;
  const fits = (schema: Schema.Top, value: unknown) =>
    Schema.encodeUnknownExit(Schema.toCodecJson(schema) as never)(value);
  const problem = (cause: Cause.Cause<unknown>) =>
    String(Cause.squash(cause)).split("\n").slice(0, 2).join(" ").slice(0, 160);

  const layer = program.toLayer(
    Effect.gen(function* () {
      const state = yield* State.make("model", {
        schema: Whole as never,
        defaultValue: first as never,
      });
      yield* program.view(
        "model",
        Effect.map(State.get(state), (model) => filled(model as Model)),
      );
      /** Applies what a handler gave: the folds, then one write, the events and the asks. */
      const keep = (
        before: Model,
        next: Omit<Next<any, unknown>, "answer">,
        step: Pick<StepInfo, "name" | "kind" | "payload">,
      ) =>
        Effect.gen(function* () {
          const count = (before.$steps as number) + 1;
          let after: Model = { ...before, ...next.model, $steps: count };
          const info: StepInfo = {
            ...step,
            asked: (next.asks ?? []).length > 0,
            nonce: globalThis.crypto.randomUUID().slice(0, 8),
            count,
          };
          const behind = new Set(before.$behind as ReadonlyArray<string>);
          for (const use of uses) {
            if (use.fold === undefined) continue;
            try {
              after = { ...after, [use.key]: use.fold(after[use.key], before, after, info) };
              behind.delete(use.key);
            } catch {
              behind.add(use.key);
            }
          }
          after = { ...after, $behind: [...behind].toSorted() };
          yield* State.set(state, after as never);
          for (const [tag, event] of next.events ?? []) yield* program.emit(tag, event);
          for (const [command, payload] of next.asks ?? [])
            yield* Command.request(commands[command]!, payload as never);
        });
      const commands: Record<string, Command.Command<any>> = {};
      for (const [command, outside] of Object.entries(spec.outside ?? {})) {
        const settle =
          (handler: Outside<any>["onSuccess"] | undefined) => (value: unknown, payload: unknown) =>
            Effect.flatMap(State.get(state), (saved) => {
              const before = filled(saved as Model);
              return handler === undefined
                ? Effect.void
                : keep(before, handler(before, value, payload), {
                    name: command,
                    kind: "answer",
                    payload,
                  });
            });
        commands[command] = yield* Command.make(command, {
          payload: outside.payload,
          success: outside.success as never,
          error: (outside.error ?? Schema.Never) as never,
          run: outside.run,
          onSuccess: settle(outside.onSuccess),
          onFailure: settle(outside.onFailure),
        } as never) as Effect.Effect<Command.Command<any>>;
      }
      return program.of(
        Object.fromEntries(
          Object.entries(inputs).map(([tag, input]) => [
            tag,
            (payload: unknown) =>
              Effect.gen(function* () {
                const before = filled((yield* State.get(state)) as Model);
                let next: Next<any, unknown> | Failed<unknown>;
                try {
                  next = input.run(before, payload);
                } catch (error) {
                  return yield* new Unanswerable({
                    input: tag,
                    problem: `threw: ${error instanceof Error ? error.message : String(error)}`,
                  });
                }
                if (next instanceof Failed) return yield* Effect.fail(next.error);
                const fit = fits(input.success, next.answer);
                if (fit._tag === "Failure")
                  return yield* new Unanswerable({ input: tag, problem: problem(fit.cause) });
                yield* keep(before, next, { name: tag, kind: "input", payload });
                return next.answer;
              }),
          ]),
        ),
      );
    }) as never,
  ) as Layer.Layer<any, never, never>;

  return {
    name,
    declaration: {
      inputs: Object.fromEntries(
        Object.entries(inputs).map(([tag, { error, payload, success }]) => [
          tag,
          { payload, success, ...(error === undefined ? {} : { error }) },
        ]),
      ),
      outputs: Object.fromEntries(
        Object.entries(outputs).map(([output, { schema }]) => [output, schema]),
      ),
      questions: Object.fromEntries(
        Object.entries(outputs).map(([output, { argument }]) => [output, argument ?? Schema.Void]),
      ),
      events: spec.events ?? {},
    },
    program,
    layer,
    read: (model, output, argument) => outputs[output]!.read(model, argument),
    behind: (model) => (model as { $behind: ReadonlyArray<string> }).$behind,
  };
};
