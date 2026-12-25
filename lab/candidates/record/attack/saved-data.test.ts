/** Attacks on saved data: every test here says what should be, and is red when the promise breaks. */
import { it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { expect } from "vitest";
import { Journal, State, Store } from "../state/index.ts";
import { life } from "../test/kit.ts";

/** One life of a journal. */
const run = <A, E>(disk: Store.Disk, states: ReadonlyArray<any>, body: (journal: Journal.Journal<any>) => Effect.Effect<A, E>, options: object = {}) =>
  life(disk, Effect.flatMap(Journal.open("j", { states, ...options } as any), body as any)) as Effect.Effect<A, E | Journal.StepError>;
const text = <const N extends string>(name: N) => State.make(name, { schema: Schema.String, defaultValue: () => "none" });
/** Either the right answer, or an honest refusal. */
const honest = <A, E>(effect: Effect.Effect<A, E>) =>
  Effect.map(Effect.exit(effect), (exit) =>
    exit._tag === "Success" ? exit.value : exit.cause.reasons.some((reason) => reason._tag === "Fail" && (reason.error as any)?._tag === "Refused") ? "Refused" : `other: ${exit.cause}`);

it.effect("a snapshot after a rename whose old name is used again: both values are there after a restart", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    const [notes, cards] = [text("notes"), text("cards")];
    yield* run(disk, [notes], (j) => j.step(State.set(notes, "the first notes")));
    yield* run(disk, [cards], (j) => j.step(State.set(cards, "moved")), { renamed: { notes: "cards" } });
    // The rename is a fact of the journal now, so the old name is free, and a snapshot is taken after it was used again.
    yield* run(disk, [cards, notes], (j) => j.step(State.set(notes, "another thing")), { settings: { snapshotEvery: 1 } });
    const now = yield* run(disk, [cards, notes], (j) => j.query(Effect.all([State.get(cards), State.get(notes)])));
    expect(now).toEqual(["moved", "another thing"]);
  }));

it.effect("a family key whose fields are listed in another order still finds its value", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    const old = State.family("seat", { key: Schema.Struct({ row: Schema.Int, col: Schema.Int }), schema: Schema.String });
    const now = State.family("seat", { key: Schema.Struct({ col: Schema.Int, row: Schema.Int }), schema: Schema.String });
    yield* run(disk, [old], (j) => j.step(State.set(old({ row: 1, col: 2 }), "taken")));
    expect(["taken", "Refused"]).toContain(yield* honest(run(disk, [now], (j) => j.query(State.get(now({ row: 1, col: 2 }))))));
  }));

it.effect("a record key is the same key whatever the order of its properties", () =>
  Effect.gen(function* () {
    const labels = State.family("labels", { key: Schema.Record(Schema.String, Schema.String), schema: Schema.Int });
    const seen = yield* run(new Store.Disk(), [labels], (j) =>
      Effect.andThen(
        j.step(Effect.andThen(State.set(labels({ a: "1", b: "2" }), 1), State.set(labels({ b: "2", a: "1" }), 2))),
        j.query(State.entries(labels)),
      ));
    expect(seen.length).toBe(1);
  }));

it.effect("a field with a default added to a key: the old value is found under the key it reads as", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    const old = State.family("told", { key: Schema.Struct({ path: Schema.String }), schema: Schema.String });
    const now = State.family("told", {
      key: Schema.Struct({ path: Schema.String, kind: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed("file"))) }),
      schema: Schema.String,
    });
    yield* run(disk, [old], (j) => j.step(State.set(old({ path: "a" }), "yes")));
    // `entries` lists the key { path: "a", kind: "file" }, and `get` of that very key must agree.
    expect(["yes", "Refused"]).toContain(yield* honest(run(disk, [now], (j) => j.query(State.get(now({ path: "a", kind: "file" }))))));
  }));

it.effect("a field dropped from a key does not make two members one", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    const old = State.family("told", { key: Schema.Struct({ path: Schema.String, kind: Schema.String }), schema: Schema.Int });
    const now = State.family("told", { key: Schema.Struct({ path: Schema.String }), schema: Schema.Int });
    yield* run(disk, [old], (j) => j.step(Effect.andThen(State.set(old({ path: "a", kind: "x" }), 1), State.set(old({ path: "a", kind: "y" }), 2))));
    expect(yield* honest(run(disk, [now], (j) => j.query(State.entries(now))))).toBe("Refused");
  }));

it.effect("a family that becomes a single state of that name is refused, not read as empty", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    const old = State.family("count", { schema: Schema.Int });
    const now = State.make("count", { schema: Schema.Int, defaultValue: () => 0 });
    yield* run(disk, [old], (j) => j.step(State.set(old("a"), 5)));
    expect(yield* honest(run(disk, [now], (j) => j.query(State.get(now))))).toBe("Refused");
  }));

it.effect("a union of both shapes, as the README advises, drops nothing of the old one", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    const Old = Schema.Struct({ id: Schema.Int, text: Schema.String });
    const New = Schema.Struct({ id: Schema.Int, body: Schema.optionalKey(Schema.String) });
    const old = State.make("note", { schema: Old });
    const now = State.make("note", { schema: Schema.Union([New, Old]) });
    yield* run(disk, [old], (j) => j.step(State.set(old, { id: 1, text: "tea" })));
    const seen = yield* honest(run(disk, [now], (j) => j.query(State.get(now))));
    expect([JSON.stringify({ id: 1, text: "tea" }), '"Refused"']).toContain(JSON.stringify(seen));
  }));

it.effect("a value the caller froze only on top cannot be changed from outside after its step", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    const doc = State.make("doc", { schema: Schema.Json, defaultValue: () => null });
    const tags = ["a"];
    const live = yield* run(disk, [doc], (j) =>
      Effect.gen(function* () {
        yield* j.step(State.set(doc, Object.freeze({ tags })));
        try { tags.push("never saved"); } catch { /* a frozen list says so, which is fine */ }
        return yield* j.query(State.get(doc));
      }));
    expect(live).toEqual(yield* run(disk, [doc], (j) => j.query(State.get(doc))));
  }));

it.effect("a state that may be undefined, set to undefined, reads undefined", () =>
  Effect.gen(function* () {
    const choice = State.make("choice", { schema: Schema.UndefinedOr(Schema.String), defaultValue: () => "tea" });
    const seen = yield* run(new Store.Disk(), [choice], (j) => Effect.andThen(j.step(State.set(choice, undefined)), j.query(State.get(choice))));
    expect(seen).toBe(undefined);
  }));

it.effect("a state renamed to a name that was used once and emptied can be opened", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    const [a, b] = [text("a"), text("b")];
    yield* run(disk, [a, b], (j) => Effect.andThen(j.step(Effect.andThen(State.set(a, "tea"), State.set(b, "gone"))), j.step(State.remove(b))));
    expect(yield* honest(run(disk, [b], (j) => j.query(State.get(b)), { renamed: { a: "b" } }))).toBe("tea");
  }));

it.effect("a live old copy that writes another state under the new name: nobody reads it as the renamed one", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    const [a, b] = [text("a"), text("b")];
    yield* run(disk, [a, b], (old) =>
      Effect.gen(function* () {
        yield* old.step(State.set(a, "from a"));
        const seen = yield* honest(run(disk, [b], (young) => Effect.andThen(old.step(State.set(b, "from the old b")), young.query(State.get(b))), { renamed: { a: "b" } }));
        expect(["from a", "Refused"]).toContain(seen);
      }));
  }));

it.effect("the order of a record's entries is the same live and after a restart", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    const ranks = State.make("ranks", { schema: Schema.Record(Schema.String, Schema.Int), defaultValue: () => ({}) });
    const read = (j: Journal.Journal<any>) => Effect.map(j.query(State.get(ranks)), (all) => Object.keys(all));
    const live = yield* run(disk, [ranks], (j) =>
      Effect.andThen(Effect.andThen(j.step(State.set(ranks, { a: 1, b: 2 })), j.step(State.set(ranks, { b: 2, a: 1, c: 3 }))), read(j)));
    expect(yield* run(disk, [ranks], read)).toEqual(live);
  }));

it.effect("a renamed again state: the newest copy goes on when a middle copy keeps its own rename beside it", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    const [a, b, c] = [text("a"), text("b"), text("c")];
    yield* run(disk, [a], (j) => j.step(State.set(a, "one")));
    // The newest code knows both old names, so it can read whatever the middle one writes. A restart can.
    const seen = yield* run(disk, [c], (young) =>
      Effect.andThen(run(disk, [b], (middle) => middle.step(State.set(b, "two")), { renamed: { a: "b" } }), honest(young.query(State.get(c)))), { renamed: { a: "c", b: "c" } });
    expect(seen).toBe("two");
  }));
