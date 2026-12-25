/**
 * Bad edits to an author's page, and what the compiler says of each. `tsc --noEmit -p findings/author` checks this file:
 * every `@ts-expect-error` is an error that must be there, and a line under "SLIPS THROUGH" compiles.
 * What the ones that slip through do when they run is in `test/author.test.ts`.
 */
import { Context, Effect, Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";

import { Program, State } from "./kalfa.ts";

const Note = Schema.Struct({
  id: Schema.Int,
  text: Schema.NonEmptyString,
  archived: Schema.Boolean,
});
const List = Schema.Array(Note);
class Missing extends Schema.TaggedError<Missing>()("Missing", { id: Schema.Int }) {}
class Full extends Schema.TaggedError<Full>()("Full", {}) {}
class Clock extends Context.Service<Clock, { readonly now: Effect.Effect<number> }>()(
  "author/Clock",
) {}

export const Pad = Program.make("pad", {
  inputs: RpcGroup.make(
    Rpc.make("save", { payload: { text: Schema.NonEmptyString }, success: Note }),
    Rpc.make("archive", { payload: { id: Schema.Int }, success: Note, error: Missing }),
  ),
  events: { archived: Schema.Struct({ id: Schema.Int }) },
  outputs: { active: List },
});

const parts = Effect.gen(function* () {
  const rows = yield* State.make("rows", { schema: List, defaultValue: () => [] });
  const active = Effect.map(State.get(rows), (all) => all.filter((note) => !note.archived));
  const save = ({ text }: { text: string }) =>
    Effect.as(
      State.update(rows, (all) => [...all, { id: all.length + 1, text, archived: false }]),
      { id: 1, text, archived: false },
    );
  const archive = ({ id }: { id: number }) =>
    Effect.flatMap(active, (all) =>
      all[0] === undefined ? Effect.fail(new Missing({ id })) : Effect.succeed(all[0]),
    );
  return { rows, active, save, archive };
});

// 0. The control: this compiles.
export const good = Pad.toLayer(
  Effect.gen(function* () {
    const { active, archive, save } = yield* parts;
    return { outputs: { active }, inputs: { save, archive } };
  }),
);

// 1. A missing output.
const bad1 = Effect.gen(function* () {
  const { archive, save } = yield* parts;
  return { outputs: {}, inputs: { save, archive } };
});
// @ts-expect-error
Pad.toLayer(bad1);

// 2. An output that writes. A write needs the step, and an output is given none.
const bad2 = Effect.gen(function* () {
  const { active, archive, rows, save } = yield* parts;
  return {
    outputs: { active: Effect.andThen(State.set(rows, []), active) },
    inputs: { save, archive },
  };
});
// @ts-expect-error
Pad.toLayer(bad2);

// 3. A wrong reply: `save` answers with the list and not with the note.
const bad3 = Effect.gen(function* () {
  const { active, archive } = yield* parts;
  return { outputs: { active }, inputs: { save: () => active, archive } };
});
// @ts-expect-error
Pad.toLayer(bad3);

// 4. A failure that the input did not declare.
const bad4 = Effect.gen(function* () {
  const { active, archive } = yield* parts;
  return { outputs: { active }, inputs: { save: () => Effect.fail(new Full()), archive } };
});
// @ts-expect-error
Pad.toLayer(bad4);

// 5. A missing handler.
const bad5 = Effect.gen(function* () {
  const { active, save } = yield* parts;
  return { outputs: { active }, inputs: { save } };
});
// @ts-expect-error
Pad.toLayer(bad5);

// 6. A handler that needs a service nobody gives it.
const bad6 = Effect.gen(function* () {
  const { active, archive } = yield* parts;
  return {
    outputs: { active },
    inputs: {
      save: ({ text }: { text: string }) =>
        Effect.as(
          Clock.use((clock) => clock.now),
          { id: 1, text, archived: false },
        ),
      archive,
    },
  };
});
// @ts-expect-error
Pad.toLayer(bad6);

// 7. An output that can fail.
const bad7 = Effect.gen(function* () {
  const { archive, save } = yield* parts;
  return { outputs: { active: Effect.fail(new Full()) }, inputs: { save, archive } };
});
// @ts-expect-error
Pad.toLayer(bad7);

// 8. An event that was not declared, and one with a wrong field.
// @ts-expect-error
Pad.emit("gone", { id: 1 });
// @ts-expect-error
Pad.emit("archived", { id: "1" });

// 9. A handler for an input that was never declared. A plain return type lets this through: the stand-in's `NoMore` refuses it.
const bad8 = Effect.gen(function* () {
  const { active, archive, save } = yield* parts;
  return { outputs: { active }, inputs: { save, archive, wipe: () => Effect.void } };
});
// @ts-expect-error
Pad.toLayer(bad8);

// 10. An output that was never declared.
const bad9 = Effect.gen(function* () {
  const { active, archive, save } = yield* parts;
  return { outputs: { active, all: active }, inputs: { save, archive } };
});
// @ts-expect-error
Pad.toLayer(bad9);

// ---- SLIPS THROUGH: each of these compiles.

// A. A reply of the right type and a wrong value: the id is not a whole number. The first bad edit that slips through.
export const wrongValue = Pad.toLayer(
  Effect.gen(function* () {
    const { active, archive } = yield* parts;
    return {
      outputs: { active },
      inputs: {
        save: ({ text }: { text: string }) => Effect.succeed({ id: 1.5, text, archived: false }),
        archive,
      },
    };
  }),
);

// B. A reply with a field more than was declared.
export const moreFields = Pad.toLayer(
  Effect.gen(function* () {
    const { active, archive } = yield* parts;
    return {
      outputs: { active },
      inputs: {
        save: ({ text }: { text: string }) =>
          Effect.succeed({ id: 1, text, archived: false, secret: "kept?" }),
        archive,
      },
    };
  }),
);

// C. A failure that is not typed at all.
export const dies = Pad.toLayer(
  Effect.gen(function* () {
    const { active, archive } = yield* parts;
    return {
      outputs: { active },
      inputs: { save: () => Effect.die(new Error("not declared")), archive },
    };
  }),
);

// D. An output of the right type that reads the wrong thing: every note, the archived ones too.
export const wrongRead = Pad.toLayer(
  Effect.gen(function* () {
    const { archive, rows, save } = yield* parts;
    return { outputs: { active: State.get(rows) }, inputs: { save, archive } };
  }),
);
