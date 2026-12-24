/**
 * The complete Watch: `watch.fab.ts` plus a timer of its own, the change it last told for each path, and `changed`.
 * `poll` is one round by hand. A round by timer is the same code.
 */
import { Process, Program, State } from "@kalfa/program";

const { Schema } = Program;
const Path = Schema.NonEmptyString;
const Change = Schema.Struct({ path: Path, change: Schema.NonEmptyString });
export const changes = {
  role: "worktree",
  operation: "changes",
  path: [],
  version: "1",
  input: Schema.Struct({ folder: Schema.NonEmptyString }),
  answer: Schema.Array(Change),
  events: {},
} as const;
export class Worktree extends Program.Service<Worktree, Program.Provider<typeof changes>>()("lab/today/Worktree") {}

/** The change last told for each path. One state holds every path: a state for each path cannot be declared (T8). */
const told = State.make("told", { schema: Schema.Record(Schema.String, Schema.String), defaultValue: () => ({}) });

export const declaration = Program.make("watch", {
  /** `every` is the wait between two rounds, in milliseconds. */
  args: { folder: Schema.NonEmptyString, every: Program.PositiveInt },
  events: { scanned: Schema.Struct({ changes: Schema.Array(Change) }), changed: Change },
  outputs: {},
  startup: { actions: [] },
  inputs: {
    scan: Schema.Struct({}).annotate({ actions: ["changes"], description: "Look once." }),
    poll: Schema.Struct({}).annotate({ actions: ["changes"], description: "Tell what is new now." }),
  },
  needs: [{ service: Worktree, contract: changes }],
});

const round = ({ folder }: { readonly folder: string }) =>
  Program.gen(function* () {
    const found = yield* (yield* Worktree).call({ folder });
    for (const { path, change } of found) {
      if ((yield* told)[path] === change) continue;
      yield* told.update((before) => ({ ...before, [path]: change }));
      yield* Program.emit(declaration, "changed", { path, change });
    }
  });

export const implementation = Program.implement(declaration, {
  init: ({ args }) =>
    Program.gen(function* () {
      yield* Process.startTimer(args.every);
    }),
  inputs: {
    scan: (_, { args }) =>
      Program.gen(function* () {
        const found = yield* (yield* Worktree).call({ folder: args.folder });
        yield* Program.emit(declaration, "scanned", { changes: found });
      }),
    poll: (_, { args }) => round(args),
  },
  // One step: the round, and the timer for the next one. Both are kept, or neither.
  timeout: (_, { args }) =>
    Program.gen(function* () {
      yield* round(args);
      yield* Process.startTimer(args.every);
    }),
});
