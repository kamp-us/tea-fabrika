import { run } from "@demlik/tea/effect";
import { Cause, Effect, ErrorReporter, Schema, Stream } from "effect";
import { Journal } from "../Journal.ts";
import { storeIn } from "./journal.ts";
import { arrival, machine } from "./machine.ts";
import { type Body, bufferContext, type Message, Names, runStep, StepBuffer, StepFailed } from "./step.ts";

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
 * What a failed step does to its process, by its `Cause`: a defect anywhere ends the stream, and each typed error beside it becomes a
 * defect too, with its value, its place and its annotations kept, by Effect's own rule (`Effect.orDie`), so no step's error reaches the
 * stream; else a typed error is reported to the app's `ErrorReporter` and nothing is shown, so the process goes on; else the step
 * interrupted itself, which no type expects, so it is a defect too. This is Effect's own order for recovery: a defect skips the handler,
 * and an interrupt beside a typed error does not.
 */
const classify = (program: string, cause: Cause.Cause<unknown>): Effect.Effect<ReadonlyArray<never>> => {
  if (Cause.hasDies(cause)) {
    return Effect.orDie(Effect.failCause(cause));
  }

  if (Cause.hasFails(cause)) {
    return ErrorReporter.report(cause).pipe(Effect.as([]));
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
 * message is one step. When the step ends well, the outputs read the new Model and emit. A failed step folds nothing, so the next message
 * starts from the values before it, and `classify` says whether the process goes on. The stream's own error is the input's and the init's.
 */
export const runProcess = (
  parts: Parts,
  options: { readonly args: Args; readonly hasArgs: boolean },
  input: Stream.Stream<Message, unknown, unknown>,
): Stream.Stream<unknown, unknown, unknown> =>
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

      const outputs = (): Effect.Effect<ReadonlyArray<unknown>, unknown, unknown> => {
        const output = parts.output;

        if (output === undefined) {
          return Effect.succeed([]);
        }

        const buffer = new StepBuffer(names, live.getState(), false);

        return output(extras).pipe(
          Effect.provideContext(bufferContext(buffer)),
          Effect.withSpan("program.outputs", { attributes: { "kalfa.program.name": names.program } }),
          Effect.map((shown) => [shown]),
        );
      };

      return input.pipe(
        Stream.mapEffect((message) =>
          Effect.gen(function* () {
            yield* live.dispatch(arrival(message)).pipe(Effect.orDie);

            const cause = failure;

            failure = undefined;

            return cause === undefined ? yield* outputs() : yield* classify(parts.name, cause);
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
  cmd: { readonly message: Message; readonly states: Readonly<Record<string, unknown>> },
) => (parts.step === undefined ? Effect.succeed({ writes: {} }) : runStep(names, parts.step, extras, cmd));

const initFor = (names: Names, parts: Parts, extras: object) => {
  const body = parts.init;

  return body === undefined
    ? Effect.succeed({ writes: {} })
    : runStep(names, (_message, given) => body(given), extras, { message: undefined, states: {} }, "program.init");
};
