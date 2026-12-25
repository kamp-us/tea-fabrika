/** Candidate 3: the mends that are new here, and my own attack on them. Cases A1 to A7 are named in `LOG.md`. */
import { Context, Effect, Schema } from "effect";
import { Rpc, RpcGroup, RpcMiddleware } from "effect/rpc";
import { afterEach, describe, expect, it } from "vitest";

import * as UndoContract from "../../candidate2/UndoContract.ts";
import { folder, open, rows } from "../../test/kit.ts";
import { client, ReadFailed } from "../client.ts";
import { Program, State } from "../kalfa.ts";
import { type Missing, Notes, notesLayer } from "../pages.ts";

const start = async (dir: string, layer = notesLayer()) => {
  const p = await open(dir, Notes, layer);
  return { p, notes: client(Notes, p) };
};

describe("the typed client", () => {
  it("asks, reads and outputs are typed from the contract, with no cast in this file", async () => {
    const { notes, p } = await start(folder());
    const note = await notes.ask("save", { text: "buy milk" });
    // `note.id` is a number and `active` is a list of notes: the compiler knows both.
    const id: number = note.id;
    const active: ReadonlyArray<{ readonly text: string }> = await notes.read("active");
    expect([id, active.map((each) => each.text)]).toEqual([1, ["buy milk"]]);
    const found: ReadonlyArray<number> = await notes.query("find", { word: "milk" });
    expect(found).toEqual([1]);
    await p.kill();
  });

  it("A6: a wrong payload, an input or a read or an output that is not declared: each is a compile error", async () => {
    const { notes, p } = await start(folder());
    const never = false as boolean;
    if (never) {
      // @ts-expect-error the payload of `save` has `text`, a string
      await notes.ask("save", { text: 1 });
      // @ts-expect-error `delete` is not an input
      await notes.ask("delete", { id: 1 });
      // @ts-expect-error `count` is not a read
      await notes.query("count", {});
      // @ts-expect-error `total` is not an output of Notes
      await notes.read("total");
    }
    await p.kill();
  });
});

describe("a read that may fail", () => {
  it("fails with its declared error, typed, and answers when it can. A7: neither leaves a row", async () => {
    const dir = folder();
    const { notes, p } = await start(dir);
    await notes.ask("save", { text: "one" });
    const before = rows(dir, "steps/p").length;
    expect((await notes.query("get", { id: 1 })).text).toBe("one");
    const failed = await notes.query("get", { id: 9 }).catch((error: unknown) => error);
    expect(failed).toBeInstanceOf(ReadFailed);
    const error = (failed as ReadFailed<Missing>).error;
    expect([error._tag, error.id]).toEqual(["Missing", 9]);
    expect(rows(dir, "steps/p").length).toBe(before);
    await p.kill();
  });
});

describe("a duplicate input name", () => {
  const other = RpcGroup.make(
    Rpc.make("undo", { payload: { steps: Schema.Int }, success: Schema.Boolean }),
  );
  it("M1 CURED for a list: two groups that both give `undo` are refused when the program is made, in either order", () => {
    const made = (groups: ReadonlyArray<RpcGroup.RpcGroup<any>>) => () =>
      Program.make("twice", { inputs: groups });
    expect(made([other, UndoContract.inputs])).toThrow(`two groups both give the input "undo"`);
    expect(made([UndoContract.inputs, other])).toThrow(`two groups both give the input "undo"`);
  });
  it("A2 STANDS: a page that calls `merge` itself is as silent as before", () => {
    const made = Program.make("merged", { inputs: other.merge(UndoContract.inputs) });
    expect([...made.declaration.inputs.requests.keys()]).toEqual(["undo", "redo"]);
  });
  it("A3 STANDS: an output named `read:find` next to a read `find` is not refused when the program is made", () => {
    const made = () =>
      Program.make("clash", {
        inputs: other,
        reads: RpcGroup.make(Rpc.make("find", { success: Schema.Int })),
        outputs: { "read:find": Schema.String },
      });
    expect(made).not.toThrow();
  });
});

describe("a fold added to a record that has data", () => {
  it("A4: `find` answers right before the next step, and the audit's first line says `late`", async () => {
    const dir = folder();
    let { notes, p } = await start(dir, notesLayer(["undo"]));
    await notes.ask("save", { text: "old milk" });
    await p.kill();
    ({ notes, p } = await start(dir, notesLayer(["undo", "audit", "search"])));
    // Candidate 2 answered [] here: the new index said it was fresh.
    expect(await notes.query("find", { word: "milk" })).toEqual([1]);
    await notes.ask("save", { text: "new milk" });
    expect(await notes.query("find", { word: "milk" })).toEqual([1, 2]);
    await notes.ask("save", { text: "third" });
    const trail = await notes.read("trail");
    expect(trail.lines.map((line) => line.late ?? false)).toEqual([true, false]);
    await p.kill();
  });
});

// ---- A1: a middleware that catches the once guard ----
class Odd extends Schema.TaggedError<Odd>()("Odd", { n: Schema.Int }) {}
class Denied extends Schema.TaggedError<Denied>()("Denied", { input: Schema.String }) {}
class Check extends RpcMiddleware.Service<Check>()("Check", { error: Denied }) {}
const mode = { how: "pass" as "pass" | "twice" | "twiceCaught" };
afterEach(() => {
  mode.how = "pass";
});
const Gate = Program.make("gate", {
  inputs: RpcGroup.make(
    Rpc.make("save", { payload: { n: Schema.Int }, success: Schema.Int, error: Odd }),
  ).middleware(Check),
  outputs: { list: Schema.Array(Schema.Int) },
});
const gateLayer = Gate.toLayer(
  Effect.gen(function* () {
    const list = yield* State.make("list", {
      schema: Schema.Array(Schema.Int),
      defaultValue: () => [],
    });
    const check = Check.of(
      // Mend 5 is not in: the middleware's result still needs this cast.
      (effect) =>
        (mode.how === "twice"
          ? Effect.andThen(effect, effect)
          : mode.how === "twiceCaught"
            ? Effect.andThen(
                effect,
                Effect.catchDefect(effect, () => Effect.succeed(7)),
              )
            : effect) as never,
    );
    return {
      middleware: Context.make(Check, check),
      outputs: { list: State.get(list) },
      reads: {},
      inputs: {
        save: Effect.fnUntraced(function* ({ n }) {
          if (n % 2 === 1) return yield* new Odd({ n });
          yield* State.update(list, (all) => [...all, n]);
          return n;
        }),
      },
    };
  }),
);
describe("the once guard", () => {
  it("a second run in one step dies and nothing is kept, and the next message runs once as before", async () => {
    const p = await open(folder(), Gate, gateLayer);
    const gate = client(Gate, p);
    mode.how = "twice";
    expect(await p.how("save", { n: 2 })).toContain("was run twice in one step");
    mode.how = "pass";
    expect(await gate.ask("save", { n: 4 })).toBe(4);
    expect(await gate.read("list")).toEqual([4]);
    await p.kill();
  });
  it("A1: a middleware that catches the guard's defect. What the caller sees and what is kept", async () => {
    const p = await open(folder(), Gate, gateLayer);
    const gate = client(Gate, p);
    mode.how = "twiceCaught";
    const how = await p.how("save", { n: 2 });
    expect({ how: how.slice(0, 160), list: await gate.read("list") }).toMatchSnapshot();
    await p.kill();
  });
});
