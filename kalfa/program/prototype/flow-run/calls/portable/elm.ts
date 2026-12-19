// Throwaway. A full Tea machine behind the same public declaration.
import { Cmd, Machine, run } from "@demlik/tea/effect";
import { Effect, Schema } from "effect";

import { Build, Commit } from "./Build.ts";
import { Attempt, Outcome, Work } from "./turn.ts";

const Fix = Schema.TaggedStruct("fix", Build.inputs.fix.fields);
const Try = Cmd.make("attempt", {
  input: Schema.Struct({ notes: Attempt.fields.notes }),
  ok: Schema.toType(Outcome),
  err: [],
});
const model = Schema.Struct({ head: Schema.NullOr(Commit) });
const machine = Machine.make({
  model,
  msg: Fix,
  cmds: [Try],
  init: (saved) => (saved ? [saved, []] : [{ head: null }, [Try({ notes: null })]]),
  update: {
    fix: (m, { notes }) => [m, [Try({ notes })]],
    attempt_ok: (m, { value }) => [value._tag === "pushed" ? { ...m, head: value.head } : m, []],
    attempt_err: (m) => [m, []],
  },
});
export const elm = Build.toLayer(
  Effect.gen(function* () {
    const work = yield* Work;
    return Build.of((flags, publish) =>
      Effect.gen(function* () {
        const boot = yield* run(machine, {
          interpret: { attempt: ({ notes }) => work({ ...flags, notes }) },
          events: (msg) => (msg._tag === "attempt_ok" ? [msg.value] : []),
        });
        // Listen before ready. Startup can already push.
        boot.on("pushed", publish);
        boot.on("stuck", publish);
        const runtime = yield* boot.ready;
        return { fix: (fields) => runtime.dispatch(Fix.make(fields)) };
      }),
    );
  }),
);
