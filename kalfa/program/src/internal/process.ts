import { run } from "@demlik/tea/effect";
import { Cause, Effect, ErrorReporter, Exit, Schema, Stream } from "effect";
import { Journal, type Opened } from "../Journal.ts";
import { lifeOn } from "./journal.ts";
import { arrival, dropped, machine } from "./machine.ts";
import { type Args, given, messagesOf, type Parts } from "./parts.ts";
import { bufferContext, isTyped, type Message, Names, runStep, StepBuffer, StepFailed } from "./step.ts";

/**
 * What a step that died does to its process, by its `Cause`: a defect anywhere ends the stream, and each typed error beside it becomes a defect
 * too, with its value, its place and its annotations kept, by Effect's own rule (`Effect.orDie`), so the stream's error stays the input's
 * alone; else the step interrupted itself, which no type expects, so it is a defect too. A typed error alone never reaches here: its step
 * reports it and goes on.
 */
const classify = (program: string, cause: Cause.Cause<unknown>): Effect.Effect<never> => {
  if (Cause.hasDies(cause)) {
    return Effect.orDie(Effect.failCause(cause));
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
 * One life of a process on a place it opened. It boots one machine on the place's log, which runs the init once, at the log's birth, when
 * the program has one; a failed init stops the start before the input is read, and stays unconfirmed, so the next life runs it again. Then
 * it takes one message at a time from the input: each message is saved in its JSON form, then is one step. When the step ends well, the outputs read the new Model and emit. A failed step folds
 * nothing, so the next message starts from the values before it, and `classify` says whether the process goes on. The stream's own error is
 * the input's and the init's.
 *
 * A second life on the same place goes on from what the first one kept: a step confirmed before never runs again, and a step that was cut
 * off, or ended on a defect, runs again before the life is ready, with `kalfa.program.recovered` on its span, and so does an init that did not
 * end well. Then the life shows that step's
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
      const life = lifeOn(opened);
      const extras = given(options.args, options.hasArgs);
      const messages = messagesOf(parts);
      // How the last step ended, when it did not end well: its typed error was reported, or it died with this `Cause`.
      let failure:
        | { readonly _tag: "reported" }
        | { readonly _tag: "died"; readonly cause: Cause.Cause<unknown> }
        | undefined;
      let initFailure: Cause.Cause<unknown> | undefined;
      let booting = true;
      let recovered = 0;

      const keep = (cause: Cause.Cause<unknown>) => {
        failure ??= { _tag: "died", cause };
      };

      /**
       * One step, as the engine runs it. A typed error is reported to the app's `ErrorReporter` here, before it is answered as `dropped`, so the
       * log confirms the step only once someone heard why it failed: a stop between the two reports it again in the next life, never not at all.
       * Any other failure dies with `StepFailed`, which holds the `Cause` whole, so the step stays unconfirmed.
       */
      const step = (cmd: { readonly message: Schema.Json; readonly states: Readonly<Record<string, Schema.Json>> }) => {
        const body = parts.step;

        if (body === undefined) {
          return Effect.succeed({ writes: {} });
        }

        if (booting) {
          recovered += 1;
        }

        return runStep(names, body, extras, cmd, messages.read, { span: "program.step", recovered: booting }).pipe(
          Effect.flatMap((exit) => {
            if (Exit.isSuccess(exit)) {
              return Effect.succeed(exit.value);
            }

            if (isTyped(exit.cause)) {
              failure ??= { _tag: "reported" };

              return ErrorReporter.report(exit.cause).pipe(Effect.andThen(Effect.fail(dropped)));
            }

            return Effect.die(new StepFailed({ cause: exit.cause }));
          }),
        );
      };

      /**
       * The init, as the engine runs it: any failure dies, so the init stays unconfirmed, and its `Cause` is kept to stop the start. An init run
       * on a log that held records is one a past life left unconfirmed, so its span says recovered.
       */
      const init = () => {
        const body = parts.init;

        if (body === undefined) {
          return Effect.succeed({ writes: {} });
        }

        return runStep(
          names,
          (_message, handed) => body(handed),
          extras,
          { message: null, states: {} },
          Effect.succeed,
          { span: "program.init", recovered: life.found() },
        ).pipe(
          Effect.flatMap((exit) => {
            if (Exit.isSuccess(exit)) {
              return Effect.succeed(exit.value);
            }

            initFailure ??= exit.cause;

            return Effect.die(new StepFailed({ cause: exit.cause }));
          }),
        );
      };

      const booted = yield* run(machine, {
        store: life.store,
        ctx: { hasInit: parts.init !== undefined },
        // A report is kept, never rethrown: a library must not end the host's process. The run reads it once after boot, for the init or a
        // step run again, and the loop below once after each step.
        onError: (error) => {
          keep(Schema.is(StepFailed)(error) && Cause.isCause(error.cause) ? error.cause : Cause.die(error));
        },
        interpret: { step, init },
      });

      const live = yield* booted.ready.pipe(Effect.orDie);

      booting = false;

      // Boot runs its work before `ready` succeeds, so a failed init is already kept here.
      if (initFailure !== undefined) {
        return Stream.fromEffect(stopStart(parts.name, initFailure));
      }

      // A good init's answer, or a step run again at boot, is folded once the run is quiet, before the first message.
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

      /** What the last step's end shows: its outputs when it ended well, nothing after its typed error, else what `classify` says. */
      const settle = (): Effect.Effect<ReadonlyArray<unknown>, unknown, unknown> => {
        const ended = failure;

        failure = undefined;

        if (ended === undefined) {
          return outputs();
        }

        return ended._tag === "reported" ? Effect.succeed([]) : classify(parts.name, ended.cause);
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
