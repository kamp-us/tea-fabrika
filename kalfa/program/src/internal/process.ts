import { run } from "@demlik/tea/effect";
import { Cause, Effect, ErrorReporter, Exit, Schema, Stream } from "effect";
import { Journal, type Opened } from "../Journal.ts";
import { storeFor } from "./journal.ts";
import { arrival, dropped, machine } from "./machine.ts";
import type { Parts } from "./parts.ts";
import { bufferContext, isTyped, type Message, Names, runStep, StepBuffer, StepFailed } from "./step.ts";

/** The values a process was started with. The program's types say what they are; nothing saves them yet, so nothing decodes them. */
export type Args = unknown;

const given = (args: Args, hasArgs: boolean): object => (hasArgs ? { args } : {});

/**
 * What a failed step does to its process, by its `Cause`: a defect anywhere ends the stream, and each typed error beside it becomes a
 * defect too, with its value, its place and its annotations kept, by Effect's own rule (`Effect.orDie`), so the stream's error stays the
 * input's alone; else a typed error is reported to the app's `ErrorReporter` and nothing is shown, so the process goes on; else the step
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
 * One process of a program, as a stream: it opens its own place in the journal and lives one life on it (`runLife`).
 */
export const runProcess = (
  parts: Parts,
  options: { readonly args: Args; readonly hasArgs: boolean },
  input: Stream.Stream<Message, unknown, unknown>,
): Stream.Stream<unknown, unknown, unknown> =>
  Stream.unwrap(
    Effect.map(
      Effect.flatMap(Journal, (journal) => journal.open),
      (opened) => runLife(parts, options, opened, input),
    ),
  );

/**
 * The codec of a program's messages for the journal: a message to and from the JSON form the log keeps. A program with no inputs takes no
 * message, so its codec only checks JSON.
 */
const messagesOf = (parts: Parts) => {
  const codec = parts.input === undefined ? Schema.Json : Schema.toCodecJson(parts.input);

  return {
    save: (message: Message): Effect.Effect<Schema.Json, unknown, unknown> =>
      Schema.encodeUnknownEffect(codec)(message),
    read: (json: Schema.Json): Effect.Effect<Message, unknown, unknown> => Schema.decodeUnknownEffect(codec)(json),
  };
};

/**
 * One life of a process on a place it opened. It boots one machine on the place's log, and takes one message at a time from the input: each
 * message is saved in its JSON form, then is one step. When the step ends well, the outputs read the new Model and emit. A failed step folds
 * nothing, so the next message starts from the values before it, and `classify` says whether the process goes on. The stream's own error is
 * only the input's.
 *
 * A second life on the same place goes on from what the first one kept: a step confirmed before never runs again, and a step that was cut
 * off, or ended on a defect, runs again before the life is ready, with `kalfa.program.recovered` on its span. Then the life shows that step's
 * end once, as any step's, before it takes its first message.
 */
export const runLife = (
  parts: Parts,
  options: { readonly args: Args; readonly hasArgs: boolean },
  opened: Opened,
  input: Stream.Stream<Message, unknown, unknown>,
): Stream.Stream<unknown, unknown, unknown> =>
  Stream.unwrap(
    Effect.gen(function* () {
      const names = new Names(parts.name);
      const extras = given(options.args, options.hasArgs);
      const messages = messagesOf(parts);
      let failure: Cause.Cause<unknown> | undefined;
      let booting = true;
      let recovered = 0;

      const keep = (cause: Cause.Cause<unknown>) => {
        failure ??= cause;
      };

      /**
       * One step, as the engine runs it. A typed error is kept for the loop and answered as `dropped`, so the log confirms the step; any other
       * failure dies with `StepFailed`, which holds the `Cause` whole, so the step stays unconfirmed.
       */
      const step = (cmd: { readonly message: Schema.Json; readonly states: Readonly<Record<string, Schema.Json>> }) => {
        const body = parts.step;

        if (body === undefined) {
          return Effect.succeed({ writes: {} });
        }

        if (booting) {
          recovered += 1;
        }

        return runStep(names, body, extras, cmd, messages.read, booting).pipe(
          Effect.flatMap((exit) => {
            if (Exit.isSuccess(exit)) {
              return Effect.succeed(exit.value);
            }

            if (isTyped(exit.cause)) {
              keep(exit.cause);

              return Effect.fail(dropped);
            }

            return Effect.die(new StepFailed({ cause: exit.cause }));
          }),
        );
      };

      const booted = yield* run(machine, {
        store: storeFor(opened),
        // A report is kept, never rethrown: a library must not end the host's process. The loop reads it once, after its step.
        onError: (error) => {
          keep(Schema.is(StepFailed)(error) && Cause.isCause(error.cause) ? error.cause : Cause.die(error));
        },
        interpret: { step },
      });

      const live = yield* booted.ready.pipe(Effect.orDie);

      booting = false;
      // A step run again at boot has answered; its answer is folded once the run is quiet.
      yield* live.idle();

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

      /** What the last step's end shows: its outputs when it ended well, else what `classify` says. */
      const settle = (): Effect.Effect<ReadonlyArray<unknown>, unknown, unknown> => {
        const cause = failure;

        failure = undefined;

        return cause === undefined ? outputs() : classify(parts.name, cause);
      };

      const again = recovered > 0 ? Stream.fromEffect(settle()) : Stream.empty;

      const taken = input.pipe(
        Stream.mapEffect((message) =>
          Effect.gen(function* () {
            const json = yield* messages.save(message).pipe(Effect.orDie);

            yield* live.dispatch(arrival(json)).pipe(Effect.orDie);

            return yield* settle();
          }),
        ),
      );

      return Stream.concat(again, taken).pipe(Stream.flattenIterable);
    }),
  ).pipe(Stream.withSpan("program.run", { attributes: { "kalfa.program.name": parts.name } }));
