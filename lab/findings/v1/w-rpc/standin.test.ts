/** Experiments 1 and 2 together on the real kernel: upstream's client, the kernel's step, upstream's handler types. */
import { Effect, Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";
import { describe, expect, it } from "vitest";

import * as Sequence from "../../../candidates/joined/lib/Sequence.ts";
import { folder, open } from "../test/kit.ts";
import * as Client from "./client.ts";
import { make, State } from "./standin.ts";

class Missing extends Schema.TaggedError<Missing>()("Missing", { id: Schema.Int }) {}
const Note = Schema.Struct({ id: Schema.Int, text: Schema.String });
const Notes = make(
  "notes",
  RpcGroup.make(
    Rpc.make("save", { payload: { text: Schema.String }, success: Note }),
    Rpc.make("drop", { payload: { id: Schema.Int }, success: Note, error: Missing }),
  ),
);
const NotesLive = Notes.toLayer(
  Effect.gen(function* () {
    const notes = yield* State.make("notes", {
      schema: Schema.Array(Note),
      defaultValue: () => [],
    });
    const ids = yield* Sequence.make("ids");
    return {
      // The payload's type comes from upstream: nothing is written twice.
      save: Effect.fnUntraced(function* ({ text }: { readonly text: string }) {
        const note = { id: yield* ids.next, text };
        yield* State.update(notes, (all) => [...all, note]);
        return note;
      }),
      drop: Effect.fnUntraced(function* ({ id }: { readonly id: number }) {
        const note = (yield* State.get(notes)).find((each) => each.id === id);
        if (note === undefined) return yield* new Missing({ id });
        yield* State.update(notes, (all) => all.filter((each) => each.id !== id));
        return note;
      }),
    };
  }),
);
// A missing handler and an undeclared one are refused at compile time.
// @ts-expect-error `drop` has no handler
Notes.toLayer(Effect.succeed({ save: () => Effect.succeed({ id: 1, text: "" }) }));
Notes.toLayer(
  // @ts-expect-error `more` was never declared
  Effect.succeed({
    save: () => Effect.succeed({ id: 1, text: "" }),
    drop: ({ id }: { readonly id: number }) => Effect.fail(new Missing({ id })),
    more: () => Effect.succeed(1),
  }),
);

describe("upstream's client, the kernel's step, upstream's handler types", () => {
  it("answers, a typed failure, the same id twice, and a reopen: the state written inside the step is still there", async () => {
    const dir = folder();
    let p = await open(dir, Notes, NotesLive);
    const work = (q: typeof p) =>
      q.run(
        Effect.scoped(
          Effect.gen(function* () {
            const client = yield* Client.make(Notes.inputs, q.p);
            const headers = { [Client.MessageId]: "m1" };
            const one = yield* client.save({ text: "a" }, { headers });
            const again = yield* client.save({ text: "a" }, { headers });
            const two = yield* client.save({ text: "b" });
            const gone = yield* Effect.flip(client.drop({ id: 9 }));
            const dropped = yield* client.drop({ id: 1 });
            return [one.id, again.id, two.id, gone._tag, dropped.text];
          }),
        ),
      );
    expect(await work(p)).toEqual([1, 1, 2, "Missing", "a"]);
    await p.kill();
    p = await open(dir, Notes, NotesLive);
    // After the reopen: `m1` still gives the first answer, the next id is 3, and note 1 is still gone.
    const after = await p.run(
      Effect.scoped(
        Effect.gen(function* () {
          const client = yield* Client.make(Notes.inputs, p.p);
          const again = yield* client.save(
            { text: "a" },
            { headers: { [Client.MessageId]: "m1" } },
          );
          const three = yield* client.save({ text: "c" });
          const gone = yield* Effect.flip(client.drop({ id: 1 }));
          return [again.id, three.id, gone._tag];
        }),
      ),
    );
    expect(after).toEqual([1, 3, "Missing"]);
  });
});
