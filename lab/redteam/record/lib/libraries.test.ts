/** Three libraries by a stranger, on the public surface only, all in one program, and one of them twice. */
import { it } from "@effect/vitest";
import { Context, Effect, Schema } from "effect";
import { expect } from "vitest";
import * as Undo from "../../../candidates/record/lib/Undo.ts";
import { Process, Program } from "../../../candidates/record/program/index.ts";
import { State, Store } from "../../../candidates/record/state/index.ts";
import { life, quiet } from "../kit.ts";
import * as Announce from "./Announce.ts";
import * as Lookup from "./Lookup.ts";
import * as Permission from "./Permission.ts";

class Weather extends Context.Service<Weather, { readonly of: (city: string) => Effect.Effect<string> }>()("test/Weather") {}
class Told extends Schema.TaggedClass<Told>()("told", { city: Schema.String, sky: Schema.String }) {}
const who = { who: Schema.String };
const Town = Program.make("town", {
  inputs: { grant: { ...who, to: Schema.String, inputs: Schema.Array(Schema.String) }, sky: { ...who, city: Schema.String }, note: { ...who, text: Schema.String } },
  events: [Told],
  error: Permission.Forbidden,
}).pipe(Program.include(Undo.Protocol), Program.include(Announce.Protocol));

const texts = State.make("texts", { schema: Schema.Array(Schema.String), defaultValue: () => [] });
const permission = Permission.make("town");
const [notes, asks] = [Announce.make("notes", { every: 2 }), Announce.make("asks", { every: 3 })];
const undo = Undo.make("town");
const weather = Lookup.make("sky", { schema: Schema.String, keep: "1 hour", lookup: (city) => Weather.use((all) => all.of(city)), then: (city, sky) => Effect.succeed(new Told({ city, sky })) });

const impl = Program.implement(Town, {
  uses: [texts, permission, notes, asks, weather, undo],
  start: Effect.as(permission.allow("owner", ["grant", "sky", "note"]), []),
  handlers: {
    ...permission.all({
      grant: ({ inputs, to }: { readonly to: string; readonly inputs: ReadonlyArray<string> }) => Effect.as(permission.allow(to, inputs), []),
      sky: asks.around(({ city }: { readonly city: string }) => weather.get(city)),
      note: notes.around(({ text }: { readonly text: string }) => Effect.as(State.update(texts, (all) => [...all, text]), [])),
    }),
    ...undo.handlers, // `undo` has no payload, so the check cannot ask who sent it: it stands outside
  },
});

it.effect("they compose: a check on each input, two announcers, outside work kept, undo beside them, over a restart", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    let asked = 0;
    const sky = Effect.provideService(Weather, Weather.of({ of: () => Effect.sync(() => `clear ${++asked}`) }));
    const open = Process.make(impl, { id: "town" });
    yield* life(disk, Effect.gen(function* () {
      const p = yield* open;
      expect(yield* Effect.flip(p.send("note", { who: "guest", text: "x" }))).toMatchObject({ _tag: "Forbidden", input: "note" });
      yield* p.send("grant", { who: "owner", to: "guest", inputs: ["note"] });
      yield* p.send("note", { who: "guest", text: "one" });
      expect(yield* p.send("note", { who: "guest", text: "two" })).toMatchObject([{ _tag: "milestone", of: "notes", count: 2 }]);
      expect(yield* p.ask("sky", { who: "owner", city: "Izmir" })).toMatchObject([{ _tag: "told", sky: "clear 1" }]);
    })).pipe(sky);
    yield* life(disk, Effect.gen(function* () {
      const p = yield* open;
      expect(yield* p.send("sky", { who: "owner", city: "Izmir" })).toMatchObject([{ _tag: "told", sky: "clear 1" }]);
      yield* quiet;
      expect(asked).toBe(1);
      yield* p.send("undo", {}); // takes back "two", and no count
      expect(yield* p.query(State.get(texts))).toEqual(["one"]);
    })).pipe(sky);
  }));

it.effect("HOLE: undo takes back a grant and a revoke, unless the library's author thought of `ForwardOnly`", () =>
  life(new Store.Disk(), Effect.gen(function* () {
    const p = yield* Process.make(impl, { id: "town" });
    yield* p.send("grant", { who: "owner", to: "guest", inputs: ["note"] });
    yield* p.send("grant", { who: "owner", to: "guest", inputs: [] }); // taken away
    yield* p.send("undo", {}); // anybody may send this
    expect(yield* p.send("note", { who: "guest", text: "back in" })).toEqual([]);
  })).pipe(Effect.provideService(Weather, Weather.of({ of: () => Effect.succeed("") }))));

it.effect("HOLE: the answer of a command passes no check: a grant taken away while the work is under way does not stop it", () =>
  life(new Store.Disk(), Effect.gen(function* () {
    let open!: () => void;
    const gate = new Promise<void>((done) => (open = done));
    yield* Effect.gen(function* () {
      const p = yield* Process.make(impl, { id: "town" });
      yield* p.send("grant", { who: "owner", to: "guest", inputs: ["sky"] });
      yield* p.send("sky", { who: "guest", city: "Van" });
      yield* p.send("grant", { who: "owner", to: "guest", inputs: [] });
      open();
      yield* quiet;
      const { said } = yield* Effect.promise(() => import("../kit.ts"));
      expect(yield* said(p)).toMatchObject([{ _tag: "told", city: "Van" }]);
    }).pipe(Effect.provideService(Weather, Weather.of({ of: () => Effect.as(Effect.promise(() => gate), "rain") })));
  })));
