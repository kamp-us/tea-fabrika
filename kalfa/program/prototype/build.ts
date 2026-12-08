// PROTOTYPE, throwaway, never merged. build, written Entity-style on prototype/entity.ts, with the two ways a handler
// does slow work: wait for it inside the step (a Tool), or hand it off and read the answer later as an input (deferred).
import { Context, Effect, Ref, Schema } from "effect";
import { type Program, State, Tool } from "../src/index.ts";
import * as Face from "./entity.ts";

// ── what build's status can be ──────────────────────────────────────────────

export const Status = Schema.TaggedUnion({
  writing: {},
  testing: { passed: Schema.Finite, failed: Schema.Finite },
  pushed: { head: Schema.String },
});

// ── what reaches build: each input declared once ───────────────────────────

export const Fix = Schema.TaggedStruct("fix", { head: Schema.String, notes: Schema.Array(Schema.String) });
export const Edited = Schema.TaggedStruct("edited", { file: Schema.String, spent: Schema.Finite });
export const Pushed = Schema.TaggedStruct("pushed", { head: Schema.String, spent: Schema.Finite });

// ── what build keeps ───────────────────────────────────────────────────────

const Now = State.make("status", { schema: Status, defaultValue: () => Status.cases.writing.make({}) });
const Files = State.make("files", { schema: Schema.Array(Schema.String), defaultValue: (): ReadonlyArray<string> => [] });
const Spent = State.make("spent", { schema: Schema.Finite, defaultValue: () => 0 });
const Round = State.make("round", { schema: Schema.Finite, defaultValue: () => 1 });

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

const RunTests = Tool.make("RunTests", {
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

const Write = deferred("Write", {
  parameters: Schema.Struct({ ticket: Schema.Finite, notes: Schema.Array(Schema.String) }),
  answer: Pushed, // the coder's push comes back as build's `pushed` input
  start: ({ ticket, notes }) =>
    Effect.flatMap(Effect.service(Coder), (c) =>
      Ref.update(c.briefs, (b) => [...b, `ticket ${ticket}${notes.length ? `: ${notes.join("; ")}` : ""}`]),
    ),
});

// ── the face ───────────────────────────────────────────────────────────────

export const Build = Face.make("build", {
  args: Schema.Struct({ ticket: Schema.Finite }),
  inputs: [Fix, Edited, Pushed],
  outputs: { status: Now, files: Files, spent: Spent, round: Round },
});

// ── the work ───────────────────────────────────────────────────────────────

/** How many times the setup ran: Effect reruns it on each wake, and this layer before each message. */
export const setupRuns = { count: 0 };

const pay = (n: number) => Spent.update((s) => s + n);
const touch = (f: string) => Files.update((fs) => (fs.includes(f) ? fs : [...fs, f]));

export const build = Build.toProgram(
  Effect.gen(function* () {
    const { ticket } = yield* Build.args;
    setupRuns.count += 1;

    return Build.of({
      started: () => Write({ ticket, notes: [] }),

      edited: ({ file, spent }) => touch(file).pipe(Effect.andThen(pay(spent))),

      pushed: Effect.fn(function* ({ head, spent }) {
        yield* pay(spent);
        const { passed, failed } = yield* RunTests({ head }); // way A: wait
        yield* Now.set(
          failed === 0 ? Status.cases.pushed.make({ head }) : Status.cases.testing.make({ passed, failed }),
        );
      }),

      fix: ({ notes }) =>
        Effect.all(
          [
            Round.update((r) => r + 1),
            Now.set(Status.cases.writing.make({})),
            Write({ ticket, notes }), // way B: hand off
          ],
          { discard: true },
        ),
    });
  }),
);
