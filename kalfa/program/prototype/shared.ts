// PROTOTYPE, throwaway, never merged. What the three variants share, so only the program part differs between them:
// build's inputs, states, its outside world, and the two ways a handler does slow work.
import { Context, Effect, Ref, Schema } from "effect";
import { type Program, State, Tool } from "../src/index.ts";
import * as Input from "./input.ts";

// ── what build's status can be ──────────────────────────────────────────────

export const Status = Schema.TaggedUnion({
  writing: {},
  testing: { passed: Schema.Finite, failed: Schema.Finite },
  pushed: { head: Schema.String },
});

// ── what reaches build: each input declared once ───────────────────────────

export const Fix = Input.make("fix", { head: Schema.String, notes: Schema.Array(Schema.String) });
export const Edited = Input.make("edited", { file: Schema.String, spent: Schema.Finite });
export const Pushed = Input.make("pushed", { head: Schema.String, spent: Schema.Finite });
export const { Started } = Input;

// ── what build keeps ───────────────────────────────────────────────────────

export const Now = State.make("status", { schema: Status, defaultValue: () => Status.cases.writing.make({}) });
export const Files = State.make("files", {
  schema: Schema.Array(Schema.String),
  defaultValue: (): ReadonlyArray<string> => [],
});
export const Spent = State.make("spent", { schema: Schema.Finite, defaultValue: () => 0 });
export const Round = State.make("round", { schema: Schema.Finite, defaultValue: () => 1 });

export const pay = (n: number) => Spent.update((s) => s + n);
export const touch = (f: string) => Files.update((fs) => (fs.includes(f) ? fs : [...fs, f]));

// ── the outside world (fakes for the prototype) ────────────────────────────

export class Coder extends Context.Service<
  Coder,
  {
    readonly briefs: Ref.Ref<ReadonlyArray<string>>;
    readonly test: (head: string) => Effect.Effect<{ passed: number; failed: number }>;
  }
>()("prototype/Coder") {}

// ── slow work, way A: wait inside the step ─────────────────────────────────
// A Tool: the step waits for the answer, and the journal keeps it, so a step run again does not test twice.
// The inbox waits too: no other message is read until the tests finish.

export const RunTests = Tool.make("RunTests", {
  parameters: Schema.Struct({ head: Schema.String }),
  success: Schema.Struct({ passed: Schema.Finite, failed: Schema.Finite }),
  execute: Effect.fn(function* ({ head }) {
    const coder = yield* Coder;
    return yield* coder.test(head);
  }),
});

// ── slow work, way B: hand it off, read the answer later as an input ───────
// Today's timers already work this way: `startTimer` needs `Listed<Timeout>`, which only a program that lists
// `Timeout` among its inputs can meet. A deferred tool is the same idea for any outside work.

const deferred = <const Name extends string, P extends Schema.Top & { readonly Type: any }, A>(
  name: Name,
  options: {
    readonly parameters: P;
    readonly answer: Schema.Codec<A, any, never, never>;
    readonly start: (params: P["Type"]) => Effect.Effect<void, never, Coder>;
  },
) => {
  const tool = Tool.make(name, {
    parameters: options.parameters as any,
    execute: (params: P["Type"]) => options.start(params),
  });
  return (params: P["Type"]): Effect.Effect<void, never, Coder | Program.Listed<A>> => tool(params) as any;
};

export const Write = deferred("Write", {
  parameters: Schema.Struct({ ticket: Schema.Finite, notes: Schema.Array(Schema.String) }),
  answer: Pushed, // an Input used as a schema: the coder's push comes back as build's `pushed` input
  start: ({ ticket, notes }) =>
    Effect.flatMap(Effect.service(Coder), (c) =>
      Ref.update(c.briefs, (b) => [...b, `ticket ${ticket}${notes.length ? `: ${notes.join("; ")}` : ""}`]),
    ),
});

/** How many times a variant's setup ran, where it has one. */
export const setupRuns = { count: 0 };

/** The types the three layers share. */
export type Tagged = Schema.Top & { readonly Type: { readonly _tag: string } };


/** A message type from a list of input schemas. */
export type InOf<In extends ReadonlyArray<Tagged>> = In[number]["Type"];

/** One handler per input, picked by its tag; `started` is the init, a message the runtime sends once. */
export type Handlers<In extends ReadonlyArray<Tagged>, E = any, R = any> = {
  readonly [K in InOf<In>["_tag"]]: (message: Extract<InOf<In>, { _tag: K }>) => Effect.Effect<void, E, R>;
} & { readonly started?: () => Effect.Effect<void, E, R> };

/** The errors and the services a set of handlers needs. */
export type ErrOf<H> = { [K in keyof H]-?: H[K] extends ((...a: any) => Effect.Effect<any, infer E, any>) | undefined ? E : never }[keyof H];
export type ReqOf<H> = { [K in keyof H]-?: H[K] extends ((...a: any) => Effect.Effect<any, any, infer R>) | undefined ? R : never }[keyof H];

/** Any `Listed<X>` in R whose X is not among the inputs: a hand-off whose answer this program cannot read. */
export type Unlisted<R, In> = R extends Program.Listed<infer A> ? ([A] extends [In] ? never : R) : never;

/** What a layer gives instead of a program when a hand-off's answer is not listed. */
export interface NotListed<R> {
  readonly error: "a hand-off answers with a message this program does not list";
  readonly missing: R;
}

/** The value each output field shows: the state's own value. */
export type OutOf<Out extends Record<string, State.Any>> = { readonly [K in keyof Out]: Effect.Success<Out[K]> };

/** The schema of a struct of states: each state's own schema. */
export const outputSchema = (outputs: Record<string, State.Any>) =>
  Schema.Struct(Object.fromEntries(Object.entries(outputs).map(([k, s]) => [k, s.schema])));
