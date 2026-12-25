/**
 * Experiment 4. The library moves: a record written with one version of a library is opened with another.
 * Experiment 5. Two programs, one contract.
 */
import { Effect, Schema } from "effect";
import { describe, expect, it } from "vitest";

import * as Fold from "../candidate2/Fold.ts";
import { State } from "../candidate2/kalfa.ts";
import { Notes, notesLayer } from "../candidate2/pages.ts";
import { flat, folder, type Started, start, tryStart } from "./kit.ts";
import { pad } from "./pad.ts";

/** A history library in two versions. The second one's acts have one more field. */
const history = (how: "v1" | "required" | "optional" | "migrated") => {
  const Old = Schema.Array(Schema.Struct({ name: Schema.String }));
  const New = Schema.Array(Schema.Struct({ name: Schema.String, at: Schema.Number }));
  return State.library(
    "hist",
    `History.make("hist")`,
    Effect.gen(function* () {
      const log = yield* State.make("hist/log", {
        schema: (how === "v1"
          ? Old
          : how === "optional"
            ? Schema.Array(
                Schema.Struct({ name: Schema.String, at: Schema.optionalKey(Schema.Number) }),
              )
            : New) as typeof Old,
        defaultValue: () => [],
        ...(how === "migrated"
          ? {
              migrations: {
                1: State.migration(Old, (old) => old.map((act) => ({ ...act, at: 0 }))),
              },
            }
          : {}),
      });
      return log;
    }),
  );
};
/** A program over the library. Its own page is the same for every version of the library. */
const host = (how: Parameters<typeof history>[0], fold?: "words" | "count" | "renamed") => {
  const [program] = pad({ undo: false });
  const layer = (program.toLayer as any)(
    Effect.gen(function* () {
      const items = yield* State.make("items", {
        schema: Schema.Array(Schema.String),
        defaultValue: () => [],
      });
      const log = yield* history(how);
      if (fold === "renamed") yield* State.retire("tally");
      const tally =
        fold === undefined
          ? undefined
          : yield* Fold.make(fold === "renamed" ? "tally2" : "tally", {
              // Version 1 keeps the words. Version 2 keeps how many there are.
              schema: (fold === "words" ? Schema.Array(Schema.String) : Schema.Int) as never,
              init: () => (fold === "words" ? [] : 0) as never,
              over: [items],
              fold: (_: unknown, step) =>
                (fold === "words"
                  ? step.after.items
                  : (step.after.items as ReadonlyArray<string>).length) as never,
            });
      return {
        outputs: {},
        reads: {
          count: () =>
            tally === undefined
              ? Effect.map(State.get(log), (all) => all.length)
              : Effect.map(tally.value, (value: unknown) =>
                  Array.isArray(value) ? value.length : value,
                ),
        },
        inputs: {
          add: Effect.fnUntraced(function* ({ text }: { readonly text: string }) {
            yield* State.update(items, (all) => [...all, text]);
            yield* State.update(log, (all) => [
              ...all,
              (how === "v1" ? { name: "add" } : { name: "add", at: 1 }) as never,
            ]);
            return { id: (yield* State.get(items)).length };
          }),
        },
      };
    }),
  ) as ReturnType<typeof program.toLayer>;
  return [program, layer] as const;
};
const reopen = async (
  first: ReturnType<typeof host>,
  second: ReturnType<typeof host>,
): Promise<string> => {
  const dir = folder();
  const p = await start(dir, ...first);
  await p.ask("add", { text: "a" });
  await p.kill();
  const next = await tryStart(dir, ...second);
  if (typeof next === "string") return next;
  await next.how("add", { text: "b" });
  const count = flat(await next.query("count"));
  await next.kill();
  return `opened, count ${count}`;
};

describe("experiment 4: the library moves", () => {
  it("control: the same version opens its own history", async () => {
    expect(await reopen(host("v1"), host("v1"))).toMatchInlineSnapshot(`"opened, count 2"`);
  });
  it("a new REQUIRED field in an act: refused at open, and the refusal speaks to whoever owns the state's options", async () => {
    expect(await reopen(host("v1"), host("required"))).toMatchInlineSnapshot(
      `"REFUSED {"_tag":"NotOpened","process":"p","problems":["the saved value of \\"hist/log\\" does not fit its schema: SchemaError(Missing key at [0][\\"at\\"]). A new field? Give it a default with Schema.withDecodingDefaultKey. Another shape or meaning? Write migrations: { 1:"`,
    );
  });
  it("a new optional field in an act: opens, as Undo's `asked` and `id` did in question 8", async () => {
    expect(await reopen(host("v1"), host("optional"))).toMatchInlineSnapshot(`"opened, count 2"`);
  });
  it("a new required field with a migration in the LIBRARY: opens, and the program's page did not change", async () => {
    expect(await reopen(host("v1"), host("migrated"))).toMatchInlineSnapshot(`"opened, count 2"`);
  });
  it("and back: the old library cannot open what the migrated one left", async () => {
    expect(await reopen(host("migrated"), host("v1"))).toMatchInlineSnapshot(
      `"REFUSED {"_tag":"NotOpened","process":"p","problems":["the saved value of \\"hist/log\\" is of version 1, and this code knows 0. It is private to History.make(\\"hist\\"), so this is for the author of that library"]}"`,
    );
  });
  it("control: a fold reopened with the same value schema", async () => {
    expect(await reopen(host("v1", "words"), host("v1", "words"))).toMatchInlineSnapshot(
      `"opened, count 2"`,
    );
  });
  it("a fold whose value schema changes: refused at open, and `Fold.make` has no place for the migration the refusal asks for", async () => {
    expect(await reopen(host("v1", "words"), host("v1", "count"))).toMatchInlineSnapshot(
      `"REFUSED {"_tag":"NotOpened","process":"p","problems":["the saved value of \\"tally/fold\\" does not fit its schema: SchemaError(Expected number at [\\"value\\"]). A new field? Give it a default with Schema.withDecodingDefaultKey. Another shape or meaning? Write migrations"`,
    );
  });
  it("the way out today: retire the fold and make it under a new name. Its value starts again from nothing", async () => {
    expect(await reopen(host("v1", "words"), host("v1", "renamed"))).toMatchInlineSnapshot(
      `"opened, count 2"`,
    );
  });
  it("a fold ADDED to a record that has notes already: what `find` says before the next step", async () => {
    const dir = folder();
    let p: Started = await start(dir, Notes, notesLayer(["undo", "audit"]));
    await p.ask("save", { text: "buy milk" });
    await p.kill();
    p = await start(dir, Notes, notesLayer(["undo", "audit", "search"]));
    const first = flat(await p.query("find", { word: "milk" }));
    await p.ask("save", { text: "more" });
    expect({ first, afterAStep: flat(await p.query("find", { word: "milk" })) })
      .toMatchInlineSnapshot(`
      {
        "afterAStep": "[1]",
        "first": "[]",
      }
    `);
    await p.kill();
  });
});

describe("experiment 5: two programs, one contract", () => {
  it("the contract is a value two programs share, and one caller holds either", async () => {
    // One contract, as data: the inputs, the reads and the outputs of Notes, taken from its declaration.
    const contract = Notes.declaration;
    const caller = async (book: Started) => {
      const note = await book.ask("save", { text: "buy milk" });
      return `${flat(note)} ${flat(await book.query("find", { word: "milk" }))} ${flat(await book.read("active"))}`;
    };
    const { secondLayer } = await import("./notes2.ts");
    const one = await start(folder(), Notes, notesLayer());
    const two = await start(
      folder(),
      Notes,
      secondLayer({ notes: "migrate", undo: "keep", folds: "keep" }),
    );
    expect(await caller(one)).toBe(await caller(two));
    expect([...contract.inputs.requests.keys()]).toEqual(["save", "archive", "undo", "redo"]);
    await one.kill();
    await two.kill();
  });
  it("two programs of two NAMES and one contract, each on its own record: one caller, the same answers", async () => {
    const caller = async (book: Started) =>
      `${await book.how("add", { text: "a" })} ${flat(await book.query("count"))}`;
    const one = await start(folder(), ...pad());
    const two = await start(folder(), ...pad({ name: "jotter" }));
    expect(await caller(one)).toBe(await caller(two));
    await one.kill();
    await two.kill();
  });
  it("but the program's NAME is on the record: a program of another name with the same contract cannot open it, unless it says the old name", async () => {
    const dir = folder();
    const p = await start(dir, ...pad());
    await p.ask("add", { text: "a" }, "m1");
    await p.kill();
    const other = await tryStart(dir, ...pad({ name: "jotter" }));
    const heir = await tryStart(dir, ...pad({ name: "jotter", renamedFrom: ["pad"] }));
    expect({
      other: typeof other === "string" ? other : "opened",
      heir:
        typeof heir === "string"
          ? heir
          : `opened, m1 again ${await heir.how("add", { text: "a" }, "m1")}`,
    }).toMatchInlineSnapshot(`
      {
        "heir": "REFUSED {"_tag":"NotOpened","process":"p","problems":["p is a process of \\"pad\\", and not of \\"jotter\\""]}",
        "other": "REFUSED {"_tag":"NotOpened","process":"p","problems":["p is a process of \\"pad\\", and not of \\"jotter\\""]}",
      }
    `);
    for (const each of [other, heir]) if (typeof each !== "string") await each.kill();
  });
});
