/** Saved data that meets new code. Each test passes while the failure is there. `it.effect.fails` marks one that the builder has closed: it would turn red if the failure came back. */
import { it } from "@effect/vitest";
import { Effect, Schema, Stream } from "effect";
import { expect } from "vitest";
import * as Undo from "../../../candidates/record/lib/Undo.ts";
import { Connection, Process, Program } from "../../../candidates/record/program/index.ts";
import { Journal, State, Store } from "../../../candidates/record/state/index.ts";
import { life, quiet } from "../kit.ts";

const Doc = Program.make("doc", { inputs: { set: { text: Schema.String } } }).pipe(Program.include(Undo.Protocol));
const json = (state: State.State<any, any>) => State.get(state) as Effect.Effect<any, never, any>;

it.effect.fails("closed at e330e90, V1: a field dropped on purpose, as the README says (`version: 1`), then one undo: the process never opens again", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    const undo = Undo.make("doc");
    const old = State.make("doc", { schema: Schema.Struct({ text: Schema.String, color: Schema.String }) });
    const oldImpl = Program.implement(Doc, { uses: [old, undo], handlers: { set: ({ text }) => Effect.as(State.set(old, { text, color: "red" }), []), ...undo.handlers } });
    yield* life(disk, Effect.gen(function* () {
      const p = yield* Process.make(oldImpl, { id: "d" });
      yield* p.send("set", { text: "one" });
      yield* p.send("set", { text: "two" });
    }));
    const now = State.make("doc", { schema: Schema.Struct({ text: Schema.String }), version: 1 });
    const impl = Program.implement(Doc, { uses: [now, undo], handlers: { set: ({ text }) => Effect.as(State.set(now, { text }), []), ...undo.handlers } });
    yield* life(disk, Effect.gen(function* () {
      const p = yield* Process.make(impl, { id: "d" });
      expect(yield* p.send("undo", {})).toMatchObject([{ _tag: "undone" }]);
      expect(yield* p.query(State.get(now))).toEqual({ text: "one" });
    }));
    expect(yield* Effect.flip(life(disk, Process.make(impl, { id: "d" })))).toMatchObject({ _tag: "Refused", reason: "would-drop" });
  }));

it.effect.fails("closed at e330e90, V2: a renamed state, a snapshot, and the `renamed` line removed later: undo takes back half of an input and says `undone`", () =>
  Effect.gen(function* () {
    const run = (snapshotEvery: number) => Effect.gen(function* () {
      const disk = new Store.Disk();
      const undo = Undo.make("doc");
      const b = State.make("b", { schema: Schema.String });
      const make = <const N extends string>(name: N, renamed: Record<string, N>) => {
        const a = State.make(name, { schema: Schema.String });
        const impl = Program.implement(Doc, { uses: [a, b, undo], renamed: renamed as any, handlers: { set: ({ text }: any) => Effect.as(Effect.andThen(State.set(a, text), State.set(b, text)), []), ...undo.handlers } } as any) as any;
        return { a, impl };
      };
      const v1 = make("a", {}), v2 = make("title", { a: "title" }), v3 = make("title", {});
      const open = (impl: any) => Process.make(impl, { id: "d", snapshotEvery }) as Effect.Effect<Process.Process<typeof Doc, any>, any, any>;
      yield* life(disk, Effect.flatMap(open(v1.impl), (p) => Effect.andThen(p.send("set", { text: "one" }), p.send("set", { text: "two" }))));
      yield* life(disk, Effect.flatMap(open(v2.impl), (p) => p.send("set", { text: "three" })));
      return yield* life(disk, Effect.gen(function* () {
        const p = yield* open(v3.impl);
        yield* p.send("undo", {});
        const [second] = yield* p.send("undo", {});
        return [second!._tag, yield* p.query(Effect.all([json(v3.a), json(b)]))];
      }));
    });
    expect(yield* run(1000)).toEqual(["undone", ["one", "one"]]); // read from the records: right
    expect(yield* run(1)).toEqual(["undone", ["two", "one"]]); // read from the snapshot: one input, half taken back
  }) as any);

it.effect.fails("closed at e330e90, V3: a renamed Undo and a snapshot, `renamed` still listed: undo no longer steps back", () =>
  Effect.gen(function* () {
    const run = (snapshotEvery: number) => Effect.gen(function* () {
      const disk = new Store.Disk();
      const text = State.make("text", { schema: Schema.String });
      const make = (name: string, renamed: any) => {
        const undo = Undo.make(name);
        return Program.implement(Doc, { uses: [text, undo], renamed, handlers: { set: (now: any) => Effect.as(State.set(text, now.text), []), ...undo.handlers } } as any) as any;
      };
      const v1 = make("doc", {}), v2 = make("page", { "Undo/doc": "Undo/page" });
      const open = (impl: any) => Process.make(impl, { id: "d", snapshotEvery }) as Effect.Effect<Process.Process<typeof Doc, any>, any, any>;
      yield* life(disk, Effect.gen(function* () {
        const p = yield* open(v1);
        for (const t of ["one", "two", "three"]) yield* p.send("set", { text: t });
        yield* p.send("undo", {});
      }));
      // The first step after the rename writes it down, and the snapshot is taken under the new name.
      yield* life(disk, Effect.flatMap(open(v2), (p) => p.send("undo", {})));
      return yield* life(disk, Effect.gen(function* () {
        const p = yield* open(v2);
        const [event] = yield* p.send("undo", {});
        return [event, yield* p.query(json(text))];
      }));
    });
    const right = yield* run(1000);
    const wrong = yield* run(1);
    console.log("V3", JSON.stringify([right, wrong]));
    expect(wrong).not.toEqual(right);
  }) as any);

it.effect("V4: `version: 1` for a new meaning stops old code, and new code then misreads every old value in silence", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    const euros = State.make("price", { schema: Schema.Int });
    const cents = State.make("price", { schema: Schema.Int, version: 1 });
    yield* life(disk, Effect.flatMap(Journal.open("j", { states: [euros] }), (j) => j.step(State.set(euros, 5))));
    expect(yield* life(disk, Effect.flatMap(Journal.open("j", { states: [cents] }), (j) => j.query(State.get(cents))))).toBe(5); // five cents
  }));

it.effect.fails("closed at e330e90, V5: a union of both shapes, old one first, as the README offers: the check passes, and the new field is dropped", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    const Old = Schema.Struct({ text: Schema.String });
    const New = Schema.Struct({ text: Schema.String, pinned: Schema.Boolean });
    const one = State.make("note", { schema: New });
    const both = State.make("note", { schema: Schema.Union([Old, New]) });
    yield* life(disk, Effect.flatMap(Journal.open("j", { states: [one] }), (j) => j.step(State.set(one, { text: "tea", pinned: true }))));
    yield* life(disk, Effect.gen(function* () {
      const j = yield* Journal.open("j", { states: [both] }); // not refused
      expect(yield* j.query(State.get(both))).toEqual({ text: "tea" });
      yield* j.step(State.update(both, (note) => note));
    }));
    const [, write] = disk.records.get("j")!.texts;
    console.log("V5", write);
    expect(write).toContain("remove");
  }));

it.effect.fails("closed at e330e90, V6: the fields of a family's key declared in another order: every saved member reads empty, with no error", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    const S = Schema.String;
    const before = State.family("told", { key: Schema.Struct({ folder: S, path: S }), schema: S });
    const after = State.family("told", { key: Schema.Struct({ path: S, folder: S }), schema: S });
    const key = { folder: "src", path: "a.ts" };
    yield* life(disk, Effect.flatMap(Journal.open("j", { states: [before] }), (j) => j.step(State.set(before(key), "v1"))));
    yield* life(disk, Effect.gen(function* () {
      const j = yield* Journal.open("j", { states: [after] });
      expect(yield* j.query(State.get(after(key)))).toBeUndefined();
      yield* j.step(State.set(after(key), "v2"));
      expect(yield* j.query(State.entries(after))).toEqual([[key, "v1"], [key, "v2"]]); // one key, twice
    }));
  }));

it.effect.fails("closed at e330e90, V7: a family's key gains a field with a decoding default: the old members can be listed and not found", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    const S = Schema.String;
    const before = State.family("told", { key: Schema.Struct({ path: S }), schema: S });
    const after = State.family("told", { key: Schema.Struct({ path: S, side: S.pipe(Schema.withDecodingDefaultKey(Effect.succeed("left"))) }), schema: S });
    yield* life(disk, Effect.flatMap(Journal.open("j", { states: [before] }), (j) => j.step(State.set(before({ path: "a" }), "v1"))));
    yield* life(disk, Effect.gen(function* () {
      const j = yield* Journal.open("j", { states: [after] });
      const [[key]] = (yield* j.query(State.entries(after))) as any;
      expect(key).toEqual({ path: "a", side: "left" });
      expect(yield* j.query(State.get(after(key)))).toBeUndefined();
    }));
  }));

it.effect("V8, broken at 9b7d553 and fixed at a33787f: a sender's own retry over an upgrade, under the same id, is a repeat", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    const list = State.make("list", { schema: Schema.Array(Schema.String), defaultValue: () => [] });
    const make = (fields: any) => Program.implement(Program.make("p", { inputs: { save: fields } }), { uses: [list], handlers: { save: ({ text }: any) => Effect.as(State.update(list, (all) => [...all, text]), []) } } as any) as any;
    const v1 = make({ text: Schema.String });
    const v2 = make({ text: Schema.String, pinned: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))) });
    const send = (impl: any, payload: any) => life(disk, Effect.flatMap(Process.make(impl, { id: "p" }) as any, (p: any) => p.send("save", payload, { id: "m1" })) as any);
    yield* send(v1, { text: "tea" });
    expect(yield* send(v2, { text: "tea", pinned: false })).toEqual([]);
  }) as any);

it.effect.fails("closed at e330e90, V9: an event renamed with `renamedEvents`, on a wire that is already running: the receiver handles every old event again", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    class Said extends Schema.TaggedClass<Said>()("said", { n: Schema.Int }) {}
    class Spoke extends Schema.TaggedClass<Spoke>()("spoke", { n: Schema.Int }) {}
    const n = { n: Schema.Int };
    const got = State.make("got", { schema: Schema.Array(Schema.Int), defaultValue: () => [] });
    const to = Program.implement(Program.make("to", { inputs: { take: n } }), { uses: [got], handlers: { take: ({ n }) => Effect.as(State.update(got, (all) => [...all, n]), []) } });
    const v1 = Program.implement(Program.make("from", { inputs: { say: n }, events: [Said] }), { uses: [], handlers: { say: ({ n }) => Effect.succeed(new Said({ n })) } });
    const v2 = Program.implement(Program.make("from", { inputs: { say: n }, events: [Spoke], renamedEvents: { said: "spoke" } }), { uses: [], handlers: { say: ({ n }) => Effect.succeed(new Spoke({ n })) } });
    yield* life(disk, Effect.gen(function* () {
      const from = yield* Process.make(v1, { id: "from" });
      yield* Connection.make(from, yield* Process.make(to, { id: "to" }), { said: "take" });
      for (const n of [1, 2, 3]) yield* from.send("say", { n });
      yield* quiet;
    }));
    yield* life(disk, Effect.gen(function* () {
      const from = yield* Process.make(v2, { id: "from" });
      const receiver = yield* Process.make(to, { id: "to" });
      yield* Connection.make(from, receiver, { spoke: "take" });
      yield* quiet;
      expect(yield* receiver.query(State.get(got))).toEqual([1, 2, 3, 1, 2, 3]);
    }));
  }));

it.effect("V9b: the receiver renames an input and forgets `renamedInputs` (new at e330e90): every old event is handled again, and nothing says so", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    class Said extends Schema.TaggedClass<Said>()("said", { n: Schema.Int }) {}
    const n = { n: Schema.Int };
    const got = State.make("got", { schema: Schema.Array(Schema.Int), defaultValue: () => [] });
    const from = Program.implement(Program.make("from", { inputs: { say: n }, events: [Said] }), { uses: [], handlers: { say: ({ n }) => Effect.succeed(new Said({ n })) } });
    const take = ({ n }: { readonly n: number }) => Effect.as(State.update(got, (all) => [...all, n]), []);
    const v1 = Program.implement(Program.make("to", { inputs: { take: n } }), { uses: [got], handlers: { take } });
    const v2 = Program.implement(Program.make("to", { inputs: { accept: n } }), { uses: [got], handlers: { accept: take } });
    yield* life(disk, Effect.gen(function* () {
      const sender = yield* Process.make(from, { id: "from" });
      yield* Connection.make(sender, yield* Process.make(v1, { id: "to" }), { said: "take" });
      for (const n of [1, 2, 3]) yield* sender.send("say", { n });
      yield* quiet;
    }));
    yield* life(disk, Effect.gen(function* () {
      const receiver = yield* Process.make(v2, { id: "to" });
      yield* Connection.make(yield* Process.make(from, { id: "from" }), receiver, { said: "accept" });
      yield* quiet;
      expect(yield* receiver.query(State.get(got))).toEqual([1, 2, 3, 1, 2, 3]);
    }));
  }));

it.effect("V10: a record from a later kernel, with something this kernel does not know, is read without complaint", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    const s = State.make("s", { schema: Schema.Int });
    yield* life(disk, Effect.flatMap(Journal.open("j", { states: [s] }), (j) => j.step(State.set(s, 1))));
    const { texts } = disk.records.get("j")!;
    texts[0] = JSON.stringify({ ...JSON.parse(texts[0]!), sealedBy: "a later kernel", dropped: ["s"] });
    expect(yield* life(disk, Effect.flatMap(Journal.open("j", { states: [s] }), (j) => j.query(State.get(s))))).toBe(1);
  }));

it.effect("holds: a rename and a new shape in one release, a rename over two releases at once, and a loosened then tightened schema", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    const a = State.make("a", { schema: Schema.Int });
    const c = State.make("c", { schema: Schema.Struct({ n: Schema.Int }) as any });
    yield* life(disk, Effect.flatMap(Journal.open("j", { states: [a] }), (j) => j.step(State.set(a, 1))));
    const Both = Schema.Union([Schema.Struct({ n: Schema.Int }), Schema.Int]);
    const both = State.make("c", { schema: Both });
    expect(yield* life(disk, Effect.flatMap(Journal.open("j", { states: [both], renamed: { a: "c", b: "c" } }), (j) => Effect.andThen(j.step(State.update(both, (v) => (typeof v === "number" ? { n: v } : v))), j.query(State.get(both)))))).toEqual({ n: 1 });
    expect(yield* life(disk, Effect.flatMap(Journal.open("j", { states: [c] }), (j) => j.query(State.get(c))))).toEqual({ n: 1 });
    const loose = State.make("x", { schema: Schema.Number }), tight = State.make("x", { schema: Schema.Int });
    yield* life(disk, Effect.flatMap(Journal.open("k", { states: [loose] }), (j) => j.step(State.set(loose, 1.5))));
    expect(yield* Effect.flip(life(disk, Journal.open("k", { states: [tight] })))).toMatchObject({ reason: "unreadable" });
  }));

it.effect("holds: an event gains a needed field: the process opens, a reader sees one `UnreadableEvent`, a wire goes on", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    const event = (fields: any) => Schema.Struct({ _tag: Schema.tag("said"), ...fields }) as any;
    const make = (fields: any, more: any) => Program.implement(Program.make("from", { inputs: { say: { n: Schema.Int } }, events: [event(fields)] }), { uses: [], handlers: { say: ({ n }: any) => Effect.succeed({ _tag: "said", n, ...more }) } } as any) as any;
    const got = State.make("got", { schema: Schema.Array(Schema.Int), defaultValue: () => [] });
    const to = Program.implement(Program.make("to", { inputs: { take: { n: Schema.Int } } }), { uses: [got], handlers: { take: ({ n }) => Effect.as(State.update(got, (all) => [...all, n]), []) } });
    yield* life(disk, Effect.flatMap(Process.make(make({ n: Schema.Int }, {}), { id: "from" }) as any, (p: any) => p.send("say", { n: 1 })) as any);
    yield* life(disk, Effect.gen(function* () {
      const from: any = yield* Process.make(make({ n: Schema.Int, why: Schema.String }, { why: "because" }), { id: "from" }) as any;
      const receiver = yield* Process.make(to, { id: "to" });
      yield* from.send("say", { n: 2 });
      yield* (Connection.make as any)(from, receiver, { said: "take" });
      yield* quiet;
      const said = [...(yield* Stream.runCollect(from.events()) as any)] as Array<any>;
      expect(said.map(({ event }) => event._tag)).toEqual(["UnreadableEvent", "said"]);
      expect(yield* receiver.query(State.get(got))).toEqual([1, 2]);
    }) as any);
  }) as any);
