/**
 * Keeps what each input answers in a state, under the id of its message, and answers an old id from there.
 *
 * In the program, one line around the handlers: `return yield* Answers.keep(Desk, { ... })`.
 * In the host, one line around the process: `const desk = Answers.door(process)`, and then `desk.send(...)` as before.
 */
import { Cause, Effect, Exit, Schema } from "effect";

import { codec, strict } from "../join2/kernel/Construction.ts";
import { type Process, type Program, State, Step } from "../join2/kernel/index.ts";

/**
 * The message was taken in, and its answer cannot be given any more. `ran`: whether its step is known to be kept. A
 * caller that hears `maybe` must look before it sends again under a new id.
 */
export class AnswerLost extends Schema.TaggedError<AnswerLost>("@kalfa/lab/x/AnswerLost")(
  "AnswerLost",
  { id: Schema.String, ran: Schema.Literals(["yes", "maybe"]) },
) {}

/** An input with no reply is kept as `null`: that it ran is an answer too. In a migration `Schema.Void` says "no reply". */
const held = (reply: Schema.Top | undefined) =>
  Schema.NullOr(
    Schema.Struct({ reply: reply === undefined || reply === Schema.Void ? Schema.Null : reply }),
  ) as unknown as Schema.Codec<any, any>;
const nameOf = (input: string) => `answers/${input}`;

export interface Options<Tag extends string = string> {
  /** For a reply that has another shape or meaning now: the migrations of each input's reply, as a state has them. */
  readonly migrations?:
    | { readonly [K in Tag]?: Readonly<Record<number, State.Migration>> }
    | undefined;
  /** Keep only the last so many answers. Left out: all of them. */
  readonly last?: number | undefined;
}

/** Wraps the handlers of a program. A handler that fails or dies keeps nothing, so its answer is not here. */
export const keep = <P extends Program.Any, H extends object>(
  program: P,
  handlers: H,
  options: Options<keyof P["inputs"] & string> = {},
) =>
  Effect.gen(function* () {
    const kept: Record<string, State.Family<any>> = {};
    for (const input of Object.keys(program.inputs)) {
      const silent = program.replies[input] === undefined;
      const migrations = Object.entries(
        (options.migrations as Options["migrations"])?.[input] ?? {},
      ).map(([to, { from, to: move }]) => [
        to,
        State.migration(held(from), (old) => old && { reply: silent ? null : move(old.reply) }),
      ]);
      kept[input] = yield* State.family(nameOf(input), {
        schema: held(program.replies[input]),
        defaultValue: () => null,
        // What was answered was answered: an undo of the step does not take it back.
        reversible: false,
        renamedFrom: Object.keys(program.renamed)
          .filter((old) => program.renamed[old] === input)
          .map(nameOf),
        migrations: Object.fromEntries(migrations),
      });
    }
    const { last } = options;
    // A family cannot be listed, so a ring of the last ids says which answer has to go.
    const next = yield* State.make("answers-next", {
      schema: Schema.Int,
      defaultValue: () => 0,
      reversible: false,
    });
    const ring = yield* State.family("answers-ring", {
      schema: Schema.NullOr(Schema.Struct({ input: Schema.String, id: Schema.String })),
      defaultValue: () => null,
      reversible: false,
    });
    const wrap =
      (input: string, handler: (payload: unknown) => Effect.Effect<unknown, unknown, any>) =>
      (payload: unknown) =>
        Effect.gen(function* () {
          const reply = yield* handler(payload);
          const { id } = yield* Step.CurrentMessage;
          yield* State.set(kept[input]!(id), {
            reply: program.replies[input] === undefined ? null : reply,
          });
          if (last !== undefined) {
            const n = yield* State.get(next);
            const slot = ring(String(n % last));
            const old = yield* State.get(slot);
            if (old !== null && kept[old.input] !== undefined)
              yield* State.remove(kept[old.input]!(old.id));
            yield* State.set(slot, { input, id });
            yield* State.set(next, n + 1);
          }
          return reply;
        });
    return Object.fromEntries(
      Object.entries(handlers).map(([input, handler]) => [input, wrap(input, handler)]),
    ) as H;
  });

type Send<P extends Program.Any> = Process.Process<P>["send"];

/** Sends as the process does, and gives what the state holds for the id. With nothing there, the kernel's word stands for a failure and a refusal. */
export const door = <P extends Program.Any>(process: Process.Process<P>) => ({
  send: ((input: string, payload: any, options?: { readonly id?: string }) =>
    Effect.gen(function* () {
      const id = options?.id ?? crypto.randomUUID();
      // The kernel takes the message in, refuses another content under the same id, and waits for the step.
      const said = yield* Effect.exit(process.send(input, payload, { id }));
      if (Exit.isFailure(said) && Cause.hasDies(said.cause)) return yield* said;
      const json = yield* process.saved(nameOf(input), `in:${id}`);
      const answer = yield* Effect.orDie(
        Schema.decodeUnknownEffect(codec(held(process.program.replies[input])))(json, strict),
      );
      if (answer !== null)
        return process.program.replies[input] === undefined ? undefined : answer.reply;
      // Kept, and not here: from before the library, or cleared. The kernel's copy may mean something else by now.
      if (Exit.isSuccess(said)) return yield* new AnswerLost({ id, ran: "yes" });
      const error = Cause.findErrorOption(said.cause);
      if (
        error._tag === "Some" &&
        error.value instanceof Step.StepRefused &&
        error.value.reason === "outdated"
      )
        return yield* new AnswerLost({ id, ran: "maybe" });
      return yield* said;
    })) as unknown as (
    ...args: Parameters<Send<P>>
  ) => Effect.Effect<any, P["error"]["Type"] | Process.Trouble | AnswerLost>,
});
