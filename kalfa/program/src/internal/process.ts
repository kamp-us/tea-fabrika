import { run } from "@demlik/tea/effect";
import { Cause, Effect, Schema, Stream } from "effect";
import { Journal } from "../Journal.ts";
import { storeIn } from "./journal.ts";
import { arrival, machine } from "./machine.ts";
import { type Body, bufferContext, type Message, Names, runStep, StepBuffer, StepFailed } from "./step.ts";

/** What a program is made of, with its types erased: the run is generic in none of them, since the public types carry them. */
export interface Parts {
  readonly name: string;
  readonly hasArgs: boolean;
  readonly step: Body | undefined;
  readonly output: ((given: object) => Effect.Effect<unknown, unknown, unknown>) | undefined;
}

/** The values a process was started with. The program's types say what they are; nothing saves them yet, so nothing decodes them. */
export type Args = unknown;

const given = (args: Args, hasArgs: boolean): object => (hasArgs ? { args } : {});

/**
 * One process of a program, as a stream: it opens its own place in the journal, boots one machine, and takes one message at a time from
 * the input. Each message is one step. When the step ends well, the outputs read the new Model and emit. A typed failure of a step fails
 * the stream with that failure, and a defect ends it with that defect.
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
        // A report is kept, never rethrown: a library must not end the host's process. The loop below turns it into the stream's failure.
        onError: (error) => {
          failure ??= Schema.is(StepFailed)(error) && Cause.isCause(error.cause) ? error.cause : Cause.die(error);
        },
        interpret: {
          step: (cmd) => stepFor(names, parts, extras, cmd),
        },
      });

      const live = yield* booting.ready.pipe(Effect.orDie);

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

            if (failure !== undefined) {
              return yield* Effect.failCause(failure);
            }

            return yield* outputs();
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
