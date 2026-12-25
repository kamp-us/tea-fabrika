/**
 * The second form of the library. Each answer is kept as it was saved, with the version its shape had, and is brought to
 * today's shape when somebody asks for it. So an open never moves or refuses the answers. A declared failure is kept
 * too, with 10 lines more in the kernel (`kernel.patch`).
 */
import { Cause, Effect, Exit, Schema } from "effect";

import { codec, strict, toSaved } from "./kernel/Construction.ts";
import { type Process, type Program, State, Step } from "./kernel/index.ts";

/**
 * The message was taken in, and its answer cannot be given in today's shape. `ran`: `yes`, its step is kept. `no`, it
 * failed as declared and nothing of it is kept. `maybe`: look before you send again.
 */
export class AnswerLost extends Schema.TaggedError<AnswerLost>("@kalfa/lab/x/AnswerLostLate")(
  "AnswerLost",
  { id: Schema.String, ran: Schema.Literals(["yes", "no", "maybe"]) },
) {}

type Migrations = Readonly<Record<number, State.Migration>>;
export interface Options {
  /** For each input whose reply has another shape or meaning now, by the version it leads to. */
  readonly replies?: { readonly [input: string]: Migrations } | undefined;
  readonly failure?: Migrations | undefined;
  /** Keep only the last so many answers. Left out: all of them. */
  readonly last?: number | undefined;
}
const Kept = Schema.NullOr(
  Schema.Struct({
    input: Schema.String,
    version: Schema.Int,
    /** The saved reply, or the saved failure. A reply that is not there: the input has none. */
    reply: Schema.optionalKey(Schema.Json),
    failure: Schema.optionalKey(Schema.Json),
  }),
);
const newest = (migrations: Migrations = {}) => Math.max(0, ...Object.keys(migrations).map(Number));

/** What the door has to know of the program: `keep` is given it, and the door has the program only. */
const known = new WeakMap<object, Options>();

/** Wraps the handlers of a program. A step that dies or is refused keeps nothing, so its answer is not here. */
export const keep = <P extends Program.Any, H extends object>(
  program: P,
  handlers: H,
  options: Options = {},
) =>
  Effect.gen(function* () {
    known.set(program, options);
    const mine = { defaultValue: () => null, reversible: false } as const;
    const answers = yield* State.family("answers", { ...mine, schema: Kept });
    const next = yield* State.make("answers-next", {
      ...mine,
      schema: Schema.Int,
      defaultValue: () => 0,
    });
    const ring = yield* State.family("answers-ring", {
      ...mine,
      schema: Schema.NullOr(Schema.String),
    });
    type Set = <A>(
      state: State.State<A>,
      value: A | undefined,
    ) => Effect.Effect<void, never, Step.CurrentStep>;
    const write = (set: Set, answer: typeof Kept.Type) =>
      Effect.gen(function* () {
        const { id } = yield* Step.CurrentMessage;
        yield* set(answers(id), answer);
        if (options.last === undefined) return;
        const n = yield* State.get(next);
        const slot = ring(String(n % options.last));
        const old = yield* State.get(slot);
        if (old !== null) yield* set(answers(old), undefined);
        yield* set(slot, id);
        yield* set(next, n + 1);
      });
    const ifKept: Set = (state, value) =>
      value === undefined ? State.remove(state) : State.set(state, value);
    const ifFailed: Set = (state, value) =>
      Step.CurrentStep.use((step) => step.keepIfFailed(state, value));
    const wrap = (
      input: string,
      handler: (payload: unknown) => Effect.Effect<unknown, unknown, any>,
    ) => {
      const schema = program.replies[input];
      const version = newest(options.replies?.[input]);
      return (payload: unknown) =>
        handler(payload).pipe(
          Effect.tap((reply) =>
            write(ifKept, { input, version, ...(schema && { reply: toSaved(schema, reply) }) }),
          ),
          Effect.tapError((error) =>
            write(ifFailed, {
              input,
              version: newest(options.failure),
              failure: toSaved(program.error, error),
            }),
          ),
        );
    };
    return Object.fromEntries(
      Object.entries(handlers).map(([input, handler]) => [input, wrap(input, handler)]),
    ) as H;
  });

/** A saved value of one version in today's shape. It throws when there is no way there. */
const today = (
  schema: Schema.Top,
  migrations: Migrations = {},
  version: number,
  saved: Schema.Json,
): unknown => {
  const read = (from: Schema.Top, value: Schema.Json) =>
    Schema.decodeUnknownSync(codec(from))(value, strict);
  const end = newest(migrations);
  if (version > end) throw new Error("a later version wrote it");
  if (version === end) return read(schema, saved);
  let value = read(migrations[version + 1]!.from, saved);
  for (let to = version + 1; to <= end; to++) value = migrations[to]!.to(value);
  return read(schema, toSaved(schema, value));
};

/** Sends as the process does, and gives what the state holds for the id. */
export const door = <P extends Program.Any>(process: Process.Process<P>) => ({
  send: ((input: string, payload: any, options?: { readonly id?: string }) =>
    Effect.gen(function* () {
      const { program } = process;
      const id = options?.id ?? crypto.randomUUID();
      const said = yield* Effect.exit(process.send(input, payload, { id }));
      if (Exit.isFailure(said) && Cause.hasDies(said.cause)) return yield* said;
      const lost = (ran: AnswerLost["ran"]) => new AnswerLost({ id, ran });
      const json = yield* process.saved("answers", `in:${id}`);
      const answer = yield* Effect.orDie(Schema.decodeUnknownEffect(Kept)(json));
      if (answer === null) {
        if (Exit.isSuccess(said)) return yield* lost("yes");
        const error = Cause.findErrorOption(said.cause);
        const { value } = error as { readonly value?: unknown };
        return yield* value instanceof Step.StepRefused && value.reason === "outdated"
          ? lost("maybe")
          : said;
      }
      const { failure, replies } = known.get(program) ?? {};
      if (answer.failure !== undefined) {
        const saved = answer.failure;
        const error = yield* Effect.try({
          try: () => today(program.error, failure, answer.version, saved),
          catch: () => lost("no"),
        });
        return yield* Effect.fail(error);
      }
      const schema = program.replies[input];
      // Whatever it answered then, today it answers nothing, and it ran.
      if (schema === undefined) return undefined;
      return yield* Effect.try({
        try: () => today(schema, replies?.[input], answer.version, answer.reply ?? null),
        catch: () => lost("yes"),
      });
    })) as unknown as (
    ...args: Parameters<Process.Process<P>["send"]>
  ) => Effect.Effect<any, P["error"]["Type"] | Process.Trouble | AnswerLost>,
});
