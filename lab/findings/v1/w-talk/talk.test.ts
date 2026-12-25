/** Brief and a notebook, two processes over one ledger file. Only messages, events and reads pass between them. */
import { Effect, Layer, Scope } from "effect";
import { describe, expect, it } from "vitest";

import { Connection } from "../../../candidates/joined/kalfa/index.ts";
import { Notes, notesLayer } from "../candidate2/pages.ts";
import { folder, open, rows, until } from "../test/kit.ts";
import { secondLayer } from "../w-replace/notes2.ts";
import * as Client from "../w-rpc/client.ts";
import { Brief, briefLayer } from "./Brief.ts";
import * as Peer from "./Peer.ts";
import { Watch, watchLayer, world } from "./Watch.ts";

type Book = Awaited<ReturnType<typeof open>>;
const book = (dir: string, id = "notes", layer = notesLayer()) => open(dir, Notes, layer, id);
/** The host's wire. `fresh` is the wrong way: a new id for each run. `hold` never answers. */
const wire = (
  books: Record<string, () => Book>,
  how: { readonly fresh?: boolean; readonly hold?: boolean; readonly slow?: boolean } = {},
) =>
  Layer.succeed(Peer.Wire, (peer, kind, tag, payload, id) => {
    const to = books[peer]!();
    const work =
      kind === "read"
        ? to.run((to.p.view as any)(`read:${tag}`, payload))
        : to.run(
            (to.p.send as any)(tag, payload, {
              id: how.fresh ? `${id}-${Math.random()}` : id,
            }),
          );
    return Effect.flatMap(
      Effect.promise(() => work as Promise<unknown>),
      (answer) =>
        how.hold
          ? Effect.never
          : how.slow
            ? Effect.delay(Effect.succeed(answer), "100 millis")
            : Effect.succeed(answer),
    );
  });
const brief = (
  dir: string,
  books: Record<string, () => Book>,
  how: Parameters<typeof wire>[1] & Parameters<typeof briefLayer>[0] = {},
) => open(dir, Brief, briefLayer(how).pipe(Layer.provide(wire(books, how))) as never, "brief");
const connect = (name: string, from: Book, to: Book, since?: "now" | "first") =>
  from.run(
    Effect.provideService(
      Connection.make(name, {
        from: from.p,
        event: "saved",
        to: to.p,
        input: "heard",
        since,
      } as never),
      Scope.Scope,
      from.scope,
    ) as never,
  );
const texts = async (notes: Book) => (await notes.read("active")).map((note: any) => note.text);

describe("1. asking", () => {
  it("control: Brief saves through the contract, and a kill between ask and answer saves once", async () => {
    const dir = folder();
    const notes = await book(dir);
    const first = await brief(dir, { notebook: () => notes }, { hold: true });
    await first.ask("note", { text: "buy tea" });
    await until(async () => (await texts(notes)).length === 1);
    await first.kill(); // The note is in the notebook. Brief never got the answer.
    const again = await brief(dir, { notebook: () => notes });
    await until(async () => (await again.read("saved")).length === 1);
    expect(await texts(notes)).toEqual(["buy tea"]);
    expect(await again.read("saved")).toEqual([1]);
  });

  it("counterexample: a wire that names the message anew on each run saves twice", async () => {
    const dir = folder();
    const notes = await book(dir);
    const first = await brief(dir, { notebook: () => notes }, { hold: true, fresh: true });
    await first.ask("note", { text: "buy tea" });
    await until(async () => (await texts(notes)).length === 1);
    await first.kill();
    const again = await brief(dir, { notebook: () => notes }, { fresh: true });
    await until(async () => (await again.read("saved")).length === 1);
    expect(await texts(notes)).toEqual(["buy tea", "buy tea"]);
    expect(await again.read("saved")).toEqual([2]); // Brief knows of one. The other is an orphan.
  });

  it("a read's answer is kept in Brief's record: a reopen sees the old answer, not the notebook of now", async () => {
    const dir = folder();
    const notes = await book(dir);
    await notes.ask("save", { text: "oat milk" });
    const first = await brief(dir, { notebook: () => notes });
    await first.ask("look", { word: "milk" });
    await until(async () => (await first.read("found")).milk !== undefined);
    await notes.ask("save", { text: "more milk" });
    await first.kill();
    const again = await brief(dir, { notebook: () => notes });
    expect(await again.read("found")).toEqual({ milk: [1] });
    expect(rows(dir, "inbox/notes").length).toBe(2); // The read left no message in the notebook.
  });
});

describe("1. asking, with upstream's client as the wire", () => {
  it("the request id rides in the header: a kill between ask and answer saves once", async () => {
    const dir = folder();
    const notes = await book(dir);
    const typed = (hold: boolean) =>
      Layer.succeed(Peer.Wire, (_peer, _kind, tag, payload, id) =>
        Effect.flatMap(
          Effect.promise(() =>
            notes.run(
              Effect.scoped(
                Effect.flatMap(Client.make(Notes.declaration.inputs, notes.p), (client) =>
                  (client as any)[tag](payload, { headers: { [Client.MessageId]: id } }),
                ),
              ) as never,
            ),
          ),
          (answer) => (hold ? Effect.never : Effect.succeed(answer)),
        ),
      );
    const run = (hold: boolean) =>
      open(dir, Brief, briefLayer().pipe(Layer.provide(typed(hold))) as never, "brief");
    const first = await run(true);
    await first.ask("note", { text: "buy tea" });
    await until(async () => (await texts(notes)).length === 1);
    await first.kill();
    const again = await run(false);
    await until(async () => (await again.read("saved")).length === 1);
    expect(await texts(notes)).toEqual(["buy tea"]);
  });
});

describe("2. listening", () => {
  const ten = async (notes: Book) => {
    for (let n = 0; n < 10; n++) await notes.ask("save", { text: `note ${n}` });
  };
  it("a late listener gets none by default, all ten with `first`, and it is the host that says which", async () => {
    const dir = folder();
    const notes = await book(dir);
    await ten(notes);
    const late = await brief(dir, { notebook: () => notes });
    await connect("feed", notes, late);
    await notes.ask("save", { text: "eleven" });
    await until(async () => (await late.read("heard")).length >= 1);
    expect(await late.read("heard")).toEqual([11]);

    const dir2 = folder();
    const notes2 = await book(dir2);
    await ten(notes2);
    const all = await brief(dir2, { notebook: () => notes2 });
    await connect("feed", notes2, all, "first");
    await until(async () => (await all.read("heard")).length >= 10);
    expect(await all.read("heard")).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it("each event once across a kill of Brief: what was said while it was down comes after the reopen", async () => {
    const dir = folder();
    const notes = await book(dir);
    const first = await brief(dir, { notebook: () => notes });
    await connect("feed", notes, first);
    await notes.ask("save", { text: "one" });
    await until(async () => (await first.read("heard")).length === 1);
    await first.kill();
    await notes.ask("save", { text: "two" });
    const again = await brief(dir, { notebook: () => notes });
    // The connection holds the dead process object, so nothing comes until the host connects again.
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(await again.read("heard")).toEqual([1]);
    await connect("feed", notes, again);
    await until(async () => (await again.read("heard")).length >= 2);
    await notes.ask("save", { text: "three" });
    await until(async () => (await again.read("heard")).length >= 3);
    expect(await again.read("heard")).toEqual([1, 2, 3]);
    // The place read so far is the connection's, kept under the receiver's id. Brief holds none of it.
    expect(rows(dir, "connections/brief/feed").length).toBeGreaterThan(0);
  });
});

describe("2. listening, round 2", () => {
  it("each event once across a kill of Notes, and of both", async () => {
    const dir = folder();
    let notes = await book(dir);
    let b = await brief(dir, { notebook: () => notes });
    await connect("feed", notes, b);
    await notes.ask("save", { text: "one" });
    await until(async () => (await b.read("heard")).length === 1);
    await notes.kill();
    notes = await book(dir);
    await notes.ask("save", { text: "two" }); // Said before anything is connected again.
    await connect("feed", notes, b);
    await until(async () => (await b.read("heard")).length >= 2);
    await notes.kill();
    await b.kill();
    notes = await book(dir);
    await notes.ask("save", { text: "three" });
    b = await brief(dir, { notebook: () => notes });
    await connect("feed", notes, b);
    await until(async () => (await b.read("heard")).length >= 3);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(await b.read("heard")).toEqual([1, 2, 3]);
  });

  it("an event the handler dies on is refused on Brief's record, the stream goes on, and the event is lost to Brief", async () => {
    const dir = folder();
    const notes = await book(dir);
    const b = await brief(dir, { notebook: () => notes }, { chokes: 2 });
    await connect("feed", notes, b);
    for (const text of ["one", "two", "three"]) await notes.ask("save", { text });
    await until(async () => (await b.read("heard")).length >= 2);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(await b.read("heard")).toEqual([1, 3]);
    expect(rows(dir, "inbox/brief").length).toBe(3); // All three came in. One was refused.
  });
});

describe("6. watch", () => {
  it("a scan that answers after the notebook was replaced saves into the new one, once, also across a kill of Watch", async () => {
    const dir = folder();
    let notes = await book(dir);
    let release!: () => void;
    world.hold = new Promise<void>((resolve) => (release = resolve));
    world.runs = 0;
    const watch = (how = {}) =>
      open(
        dir,
        Watch,
        watchLayer.pipe(Layer.provide(wire({ notebook: () => notes }, how))) as never,
        "watch",
      );
    const first = await watch();
    await first.ask("scan", { folder: "src" });
    await until(() => world.runs === 1);
    await first.kill(); // Watch dies while the scan is out.
    await notes.kill();
    notes = await book(
      dir,
      "notes",
      secondLayer({ notes: "migrate", undo: "keep", folds: "keep" }) as never,
    );
    const again = await watch();
    await until(() => world.runs === 2);
    release();
    await until(async () => (await again.read("told")).length === 1);
    world.hold = undefined;
    expect(world.runs).toBe(2); // The outside work ran twice.
    expect(await texts(notes)).toEqual(["changed: src/a.ts"]); // The note was saved once, in the new notebook.
  });
});

describe("3. any notebook", () => {
  it("two notebooks with the same local ids: Brief hears 1 and 1 and cannot tell them apart", async () => {
    const dir = folder();
    const a = await book(dir, "a");
    const b = await book(dir, "b");
    const both = await brief(dir, { notebook: () => a });
    await connect("from-a", a, both);
    await connect("from-b", b, both);
    await a.ask("save", { text: "in a" });
    await b.ask("save", { text: "in b" });
    await until(async () => (await both.read("heard")).length === 2);
    expect(await both.read("heard")).toEqual([1, 1]);
  });

  it("the notebook's code is swapped under a running Brief: the next ask and the next event still work", async () => {
    const dir = folder();
    let notes = await book(dir);
    const running = await brief(dir, { notebook: () => notes });
    await connect("feed", notes, running);
    await running.ask("note", { text: "before" });
    await until(async () => (await running.read("saved")).length === 1);
    await notes.kill();
    notes = await book(
      dir,
      "notes",
      secondLayer({ notes: "migrate", undo: "keep", folds: "keep" }) as never,
    );
    await connect("feed", notes, running);
    await running.ask("note", { text: "after" });
    await until(async () => (await running.read("saved")).length === 2);
    expect(await texts(notes)).toEqual(["before", "after"]);
    await until(async () => (await running.read("heard")).length === 2);
    expect(await running.read("heard")).toEqual([1, 2]);
  });
});

describe("4. cycles", () => {
  it("nothing stops a loop: Brief answers each note with a note, and the notebook grows by itself", async () => {
    const dir = folder();
    const notes = await book(dir);
    const loud = await brief(dir, { notebook: () => notes }, { answers: "always" });
    await connect("feed", notes, loud);
    await notes.ask("save", { text: "one" });
    await until(async () => (await texts(notes)).length >= 6);
    expect((await texts(notes)).slice(0, 3)).toEqual(["one", "seen 1", "seen 2"]);
  });

  it("the author's guard holds while the answer to a save comes before its event", async () => {
    const dir = folder();
    const notes = await book(dir);
    const quiet = await brief(dir, { notebook: () => notes }, { answers: "others" });
    await connect("feed", notes, quiet);
    await notes.ask("save", { text: "one" });
    await until(async () => (await texts(notes)).length >= 2);
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(await texts(notes)).toEqual(["one", "seen 1"]);
  });

  it("counterexample: an answer 100 ms late lets the event come first, the guard misses, and the loop is back", async () => {
    const dir = folder();
    const notes = await book(dir);
    const quiet = await brief(dir, { notebook: () => notes }, { answers: "others", slow: true });
    await connect("feed", notes, quiet);
    await notes.ask("save", { text: "one" });
    await until(async () => (await texts(notes)).length >= 5);
    expect((await texts(notes)).slice(0, 3)).toEqual(["one", "seen 1", "seen 2"]);
  });
});

describe("5. undo across programs", () => {
  it("the take back is a second ask, the notebook's own `archive`: the note leaves both sides, once", async () => {
    const dir = folder();
    const notes = await book(dir);
    const b = await brief(dir, { notebook: () => notes });
    await b.ask("note", { text: "by brief" });
    await until(async () => (await b.read("saved")).length === 1);
    await b.ask("retract", { id: 1 }, "take-back-1");
    await b.ask("retract", { id: 1 }, "take-back-1"); // The same message again.
    await until(async () => (await b.read("saved")).length === 0);
    expect(await texts(notes)).toEqual([]);
    expect(rows(dir, "inbox/notes").length).toBe(2); // One save, one archive.
  });
});
