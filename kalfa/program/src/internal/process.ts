import { run } from "@demlik/tea/effect";
import { Cause, Effect, ErrorReporter, Schema, Stream } from "effect";
import { SecureRandom, WebCrypto } from "effect/crypto";
import { Journal } from "../Journal.ts";
import type { HasInit, Program } from "../Program.ts";
import type * as State from "../State.ts";
import { type Delivery, DeliveryId, type Metadata, Step } from "../Step.ts";
import { isDelivery } from "./delivery.ts";
import { storeIn } from "./journal.ts";
import { arrival, machine } from "./machine.ts";
import { partsOf } from "./parts.ts";
import {
  type Body,
  bufferContext,
  type Message,
  Names,
  runStep,
  StepBuffer,
  type StepDelivery,
  StepFailed,
} from "./step.ts";

/** What a program is made of, with its types erased: the run is generic in none of them, since the public types carry them. */
export interface Parts {
  readonly name: string;
  readonly hasArgs: boolean;
  readonly init: ((given: object) => Effect.Effect<unknown, unknown, unknown>) | undefined;
  readonly step: Body | undefined;
  readonly output: ((given: object) => Effect.Effect<unknown, unknown, unknown>) | undefined;
}

/** The values a process was started with. The program's types say what they are; nothing saves them yet, so nothing decodes them. */
export type Args = unknown;

const given = (args: Args, hasArgs: boolean): object => (hasArgs ? { args } : {});

/**
 * Inside the package only: an output, and the delivery id of the step it follows. The public stream gives the value alone; the code that writes
 * what a process showed reads the id, to say which message it answers.
 */
export interface Shown<A = unknown> {
  readonly _tag: "shown";
  readonly answers: DeliveryId;
  readonly value: A;
}

/**
 * Inside the package only: a step that failed typed, its delivery id and its whole `Cause`. It sits on the same stream as `Shown`, in order, so
 * one writer can record both; Effect's `ErrorReporter.make` hears one error object once, so a reporter cannot be that writer.
 */
export interface Refused {
  readonly _tag: "refused";
  readonly answers: DeliveryId;
  readonly cause: Cause.Cause<unknown>;
}

/** What the package's own run gives for each step that did not die. */
export type Labelled<A = unknown> = Shown<A> | Refused;

/** The errors a program's init can fail with: none when it has no init. */
export type InitError<I> = I extends HasInit<infer E> ? E : never;

/** A value of the input stream as it arrives: its body, and the id and metadata it came with, not yet checked. */
interface Arrived {
  readonly message: Message;
  readonly id: unknown;
  readonly metadata: unknown;
}

/**
 * A new delivery id: a random UUID, from the random bytes of Effect's `WebCrypto` reference, so it adds no requirement and a test can swap
 * it. Never a count: a count starts again in a new process, and an id that repeats is a resend to the Ledger.
 */
const mint: Effect.Effect<DeliveryId> = Effect.service(WebCrypto.WebCrypto).pipe(
  Effect.flatMap((crypto) => SecureRandom.make((size) => crypto.getRandomValues(new Uint8Array(size))).uuidV4()),
  Effect.map((uuid) => DeliveryId.make(uuid)),
);

/**
 * What a value of the input stream is when it arrives: a delivery's message, id and metadata, or a plain message with a new id and no metadata.
 * A delivery with no id gets a new one too. The machine's `arrival` checks what came.
 */
const arrive = (value: unknown): Effect.Effect<Arrived> => {
  if (!isDelivery(value)) {
    return Effect.map(mint, (id) => ({ message: value, id, metadata: {} }));
  }

  const { message, id, metadata } = value;

  return id === undefined
    ? Effect.map(mint, (made) => ({ message, id: made, metadata }))
    : Effect.succeed({ message, id, metadata });
};

/**
 * What a failed step does to its process, by its `Cause`: a defect anywhere ends the stream, and each typed error beside it becomes a
 * defect too, with its value, its place and its annotations kept, by Effect's own rule (`Effect.orDie`), so no step's error reaches the
 * stream; else a typed error is reported to the app's `ErrorReporter`, with the failed step's delivery as `Program.Step` in the reporting
 * fiber's context, for logs, and the step is refused on the package's own stream, so the process goes on; else the step interrupted itself, which no type expects, so it is a defect
 * too. This is Effect's own order for recovery: a defect skips the handler, and an interrupt beside a typed error does not.
 */
const classify = (
  program: string,
  cause: Cause.Cause<unknown>,
  delivery: StepDelivery,
): Effect.Effect<ReadonlyArray<Refused>> => {
  if (Cause.hasDies(cause)) {
    return Effect.orDie(Effect.failCause(cause));
  }

  if (Cause.hasFails(cause)) {
    return ErrorReporter.report(cause).pipe(
      Effect.provideService(Step, delivery),
      Effect.as([{ _tag: "refused", answers: delivery.id, cause }]),
    );
  }

  return Effect.die(new Error(`program ${program}: a step interrupted itself`, { cause }));
};

/**
 * What a failed init does to its process: the start stops, and the stream ends, with nothing reported, since nothing goes on to hear it. A
 * defect anywhere ends it as a defect, each typed error beside it turned into one too (`Effect.orDie`), as for a step; else its typed
 * errors fail the stream, in order, and an interrupt beside them is dropped, as a step's is; else init interrupted itself, which no type
 * expects, so it is a defect.
 */
const stopStart = (program: string, cause: Cause.Cause<unknown>): Effect.Effect<never, unknown> => {
  if (Cause.hasDies(cause)) {
    return Effect.orDie(Effect.failCause(cause));
  }

  if (Cause.hasFails(cause)) {
    return Effect.failCause(Cause.fromReasons(cause.reasons.filter(Cause.isFailReason)));
  }

  return Effect.die(new Error(`program ${program}: init interrupted itself`, { cause }));
};

/**
 * One process of a program, as a stream: it opens its own place in the journal, boots one machine, which runs the init once when the
 * program has one, and then takes one message at a time from the input. A failed init stops the start before the input is read. Each
 * message arrives with its delivery (`arrive`) and is one step. When the step ends well, the outputs read the new Model and emit, each
 * with the step's delivery id; a step that fails typed is refused with it. A failed step folds nothing, so the next message starts from the values before it, and `classify` says
 * whether the process goes on. The stream's own error is the input's and the init's.
 */
export const runProcess = (
  parts: Parts,
  options: { readonly args: Args; readonly hasArgs: boolean },
  input: Stream.Stream<unknown, unknown, unknown>,
): Stream.Stream<Labelled, unknown, unknown> =>
  Stream.unwrap(
    Effect.gen(function* () {
      const journal = yield* Journal;
      const opened = yield* journal.open;
      const names = new Names(parts.name);
      const extras = given(options.args, options.hasArgs);
      let failure: Cause.Cause<unknown> | undefined;

      const booting = yield* run(machine, {
        store: storeIn(opened),
        ctx: { hasInit: parts.init !== undefined },
        // A report is kept, never rethrown: a library must not end the host's process. The run reads it once after boot, for the init, and
        // the loop below once after each step.
        onError: (error) => {
          failure ??= Schema.is(StepFailed)(error) && Cause.isCause(error.cause) ? error.cause : Cause.die(error);
        },
        interpret: {
          step: (cmd) => stepFor(names, parts, extras, cmd),
          init: () => initFor(names, parts, extras),
        },
      });

      // Boot runs its Cmds before `ready` succeeds, so a failed init is already kept here; a good init's result is folded before the first
      // message, which queues behind it.
      const live = yield* booting.ready.pipe(Effect.orDie);
      const stopped = failure;

      failure = undefined;

      if (stopped !== undefined) {
        return Stream.fromEffect(stopStart(parts.name, stopped));
      }

      const outputs = (answers: DeliveryId): Effect.Effect<ReadonlyArray<Labelled>, unknown, unknown> => {
        const output = parts.output;

        if (output === undefined) {
          return Effect.succeed([]);
        }

        const buffer = new StepBuffer(names, live.getState(), false);

        return output(extras).pipe(
          Effect.provideContext(bufferContext(buffer)),
          Effect.withSpan("program.outputs", { attributes: { "kalfa.program.name": names.program } }),
          Effect.map((value) => [{ _tag: "shown", answers, value } as const]),
        );
      };

      return input.pipe(
        Stream.mapEffect((value) =>
          Effect.gen(function* () {
            const arrived = yield* arrive(value);
            const input = yield* arrival(parts.name, arrived.message, arrived.id, arrived.metadata);
            const delivery = { id: input.id, metadata: input.metadata };

            yield* live.dispatch(input).pipe(Effect.orDie);

            const cause = failure;

            failure = undefined;

            return cause === undefined ? yield* outputs(delivery.id) : yield* classify(parts.name, cause, delivery);
          }),
        ),
        Stream.flattenIterable,
      );
    }),
  ).pipe(Stream.withSpan("program.run", { attributes: { "kalfa.program.name": parts.name } }));

const stepFor = (
  names: Names,
  parts: Parts,
  extras: object,
  cmd: {
    readonly message: Message;
    readonly id: DeliveryId;
    readonly metadata: Metadata;
    readonly states: Readonly<Record<string, unknown>>;
  },
) =>
  parts.step === undefined
    ? Effect.succeed({ writes: {} })
    : runStep(names, parts.step, extras, {
        message: cmd.message,
        states: cmd.states,
        delivery: { id: cmd.id, metadata: cmd.metadata },
      });

const initFor = (names: Names, parts: Parts, extras: object) => {
  const body = parts.init;

  return body === undefined
    ? Effect.succeed({ writes: {} })
    : runStep(
        names,
        (_message, given) => body(given),
        extras,
        { message: undefined, states: {}, delivery: undefined },
        "program.init",
      );
};

/**
 * Inside the package only: a program's run call, giving each output, and each step refused with its typed error, with the delivery id of the
 * step. It takes a program with no args; the public run call gives the shown values alone.
 */
export const labelled: <Name extends string, In, Out, E, R, I>(
  program: Program<Name, never, In, Out, E, R, I>,
) => <E2, R2>(
  input: Stream.Stream<In | Delivery<In>, E2, R2>,
) => Stream.Stream<Labelled<Out>, E2 | InitError<I>, Exclude<R, State.Any | State.Write> | R2 | Journal> =
  (program: object) =>
  (input: Stream.Stream<unknown, unknown, unknown>): any =>
    runProcess(partsOf(program), { args: undefined, hasArgs: false }, input);
