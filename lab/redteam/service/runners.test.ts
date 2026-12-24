/** Two copies of one process alive at once, on the memory store unless a test says otherwise. */
import { it } from "@effect/vitest";
import { Context, Effect, Fiber, Schema } from "effect";
import { TestClock } from "effect/testing";
import { expect } from "vitest";

import { Connection, Process, Program, State, Step, Store } from "../../contenders/service/kernel/index.ts";
import * as Sequence from "../../contenders/service/lib/Sequence.ts";
import { Brief, BriefLive } from "../../contenders/service/programs/brief.ts";
import { type Note, notes, NotesLive } from "../../contenders/service/programs/notes.ts";
import { Watch, WatchLive, Worktree } from "../../contenders/service/programs/watch.ts";
import { hold, life, log, names, settle, why } from "./kit.ts";

class Host extends Context.Service<Host, { readonly ask: Effect.Effect<string> }>()("rt/Host") {}

const heard = State.make("heard", { schema: Schema.Array(Schema.String), defaultValue: () => [] });
const Speaker = Program.make("speaker", { inputs: { ask: Schema.Struct({}) }, events: { told: Schema.String } });
const SpeakerLive = Program.implement(Speaker, {
  inputs: {
    ask: Effect.fnUntraced(function* () {
      yield* Speaker.say("told", yield* Step.once("answer", Schema.String, Host.use((host) => host.ask)));
    }),
  },
});
const SpeakerNaiveLive = Program.implement(Speaker, {
  inputs: { ask: () => Effect.flatMap(Host.use((host) => host.ask), (answer) => Speaker.say("told", answer)) },
});
const Listener = Program.make("listener", {
  inputs: { hear: Schema.String, audit: Schema.String },
  events: {},
});
const ListenerLive = Program.implement(Listener, {
  inputs: {
    hear: (text) => heard.update((all) => [...all, `hear ${text}`]),
    audit: (text) => heard.update((all) => [...all, `audit ${text}`]),
  },
});

it.effect("BREAKS T4: a connection delivers the events of a step that lost, so the listener hears what was never said", () =>
  Effect.gen(function* () {
    const gate = yield* hold;
    const disk = Store.makeDisk();
    yield* life(
      disk,
      Effect.gen(function* () {
        const frozen = yield* Effect.provideService(Process.make(SpeakerNaiveLive, "s"), Host, { ask: Effect.as(gate.at, "from the frozen copy") });
        yield* frozen.send("ask", {}, { id: "m1" });
        yield* gate.reached;
        const second = yield* Effect.provideService(Process.make(SpeakerNaiveLive, "s"), Host, { ask: Effect.succeed("from the second copy") });
        yield* second.call("ask", {}, { id: "m1" });
        yield* gate.open;
        yield* settle;
        expect((yield* second.events).map((event) => event.payload)).toEqual(["from the second copy"]);
        const listener = yield* Process.make(ListenerLive, "l");
        yield* Connection.make({ from: { program: Speaker, process: "s" }, event: "told", to: { program: Listener, process: "l" }, input: "hear" });
        yield* settle;
        expect(yield* listener.read(heard)).toEqual(["hear from the second copy", "hear from the frozen copy"]);
      }),
    );
  }),
);

it.effect("BREAKS law 2: two copies both run a Step.once, and the later answer replaces the recorded one", () =>
  Effect.gen(function* () {
    const gate = yield* hold;
    const disk = Store.makeDisk();
    yield* life(
      disk,
      Effect.gen(function* () {
        const one = yield* Effect.provideService(Process.make(SpeakerLive, "s"), Host, { ask: Effect.as(gate.at, "order 1") });
        yield* one.send("ask", {}, { id: "m1" });
        yield* gate.reached;
        const two = yield* Effect.provideService(Process.make(SpeakerLive, "s"), Host, { ask: Effect.succeed("order 2") });
        yield* two.call("ask", {}, { id: "m1" });
        yield* gate.open;
        yield* settle;
      }),
    );
    const answers = log(disk, "s").filter((record) => record._tag === "answer").map((record) => record.value);
    expect(answers).toEqual(["order 2", "order 1"]); // the outside did the work twice, and the fold keeps the last
  }),
);

it.effect("BREAKS T4 and T7: the old version keeps running after the new one opened, and an answered save is lost", () =>
  Effect.gen(function* () {
    const disk = Store.makeDisk();
    // The next version, with the builder's own tools: the program is renamed and `notes` is now `entries`.
    const entries = State.make("entries", { schema: notes.schema as State.Codec<ReadonlyArray<Note>>, defaultValue: () => [], formerly: ["notes"] });
    const ids = Sequence.make("notes/ids");
    const Next = Program.make("notes2", { formerly: ["notes"], inputs: { save: Schema.Struct({ text: Schema.String }) }, events: {} });
    const NextLive = Program.implement(Next, {
      inputs: {
        save: Effect.fnUntraced(function* ({ text }) {
          const id = yield* ids.next;
          yield* entries.update((all) => [...all, { id, text, archived: false }]);
        }),
      },
    });
    yield* life(
      disk,
      Effect.gen(function* () {
        const old = yield* Process.make(NotesLive, "n");
        yield* old.call("save", { text: "one" });
        const next = yield* Process.make(NextLive, "n");
        // The new version moves the state on its first write, here in a background step.
        yield* next.run(entries.update((all) => [...all, { id: 100, text: "two", archived: false }]));
        yield* settle;
        // Which copy takes an input is a race. Here the new one is busy with a slow background step.
        const busy = yield* hold;
        yield* Effect.forkScoped(next.run(busy.at));
        yield* busy.reached;
        // Nothing fences the old copy. It says `saved`, and the note goes under a name nobody reads any more.
        expect(yield* old.call("save", { text: "lost" })).toMatchObject([{ name: "saved", payload: { text: "lost" } }]);
        yield* busy.open;
        yield* settle;
        expect((yield* next.read(entries)).map((note) => note.text)).toEqual(["one", "two"]);
        yield* next.run(entries.update((all) => [...all, { id: 101, text: "three", archived: false }]));
      }),
    );
    const last = log(disk, "n").at(-1);
    expect(last.writes.notes).toBe(null); // and the next write of the new version deletes it
    expect(last.writes.entries.value.map((note: Note) => note.text)).toEqual(["one", "two", "three"]);
  }),
);

it.effect("BREAKS T7: an input sent to the new version is run by the old version's code, and the caller dies on its events", () =>
  Effect.gen(function* () {
    const Next = Program.make("notes2", { formerly: ["notes"], inputs: { save: Schema.Struct({ text: Schema.String }) }, events: { kept: Schema.String } });
    const NextLive = Program.implement(Next, { inputs: { save: ({ text }) => Next.say("kept", text) } });
    yield* life(
      Store.makeDisk(),
      Effect.gen(function* () {
        const old = yield* Process.make(NotesLive, "n");
        const next = yield* Process.make(NextLive, "n");
        const busy = yield* hold; // the new copy is in a slow background step, so the old one takes the input
        yield* Effect.forkScoped(next.run(busy.at));
        yield* busy.reached;
        const call = yield* Effect.forkScoped(Effect.exit(next.call("save", { text: "x" })));
        yield* settle;
        yield* busy.open;
        const exit = yield* Fiber.join(call);
        expect(String(why(exit))).toContain("Cannot read properties of undefined"); // `saved` is no event of the new version
        expect(names(yield* old.events)).toEqual(["saved"]);
      }),
    );
  }),
);

it.effect("WEAKER T12: with two copies, both keep polling the host, and the loser of a tick asks once more", () =>
  Effect.gen(function* () {
    const asks = (copies: number) =>
      Effect.gen(function* () {
        yield* TestClock.setTime(copies * 10_000_000);
        let asked = 0;
        let change = 0;
        const host = Worktree.of({ changes: () => Effect.delay(Effect.sync(() => (asked++, [{ path: "a", change: `c${change}` }])), "1 second") });
        const said = yield* life(
          Store.makeDisk(),
          Effect.gen(function* () {
            const all: Array<Process.Process<typeof Watch>> = [];
            for (let n = 0; n < copies; n++)
              all.push(yield* Effect.provideService(Process.make(WatchLive("src", "30 seconds"), "w"), Worktree, host));
            yield* settle;
            for (let n = 0; n < 165; n++) {
              if (n % 30 === 20) change++;
              yield* TestClock.adjust("1 second");
              yield* settle;
            }
            return names(yield* all[0]!.events);
          }),
        );
        return { asked, said: said.length };
      });
    const one = yield* asks(1);
    const two = yield* asks(2);
    expect(two.said).toBe(one.said); // told once each: that part holds
    expect({ one: one.asked, two: two.asked }).toEqual({ one: 6, two: 18 });
  }),
);

it.effect("WEAKER T4: a step slower than the other copy's tick never lands", () =>
  Effect.gen(function* () {
    const beat = State.make("beat", { schema: Schema.Int, defaultValue: () => 0 });
    const Slow = Program.make("slow", { inputs: { work: Schema.Struct({}) }, events: { done: Schema.Struct({}) } });
    let tries = 0;
    const live = Program.implement(Slow, {
      inputs: {
        work: Effect.fnUntraced(function* () {
          tries++;
          yield* Effect.sleep("10 seconds");
          yield* Slow.say("done", {});
        }),
      },
    });
    yield* life(
      Store.makeDisk(),
      Effect.gen(function* () {
        const one = yield* Process.make(live, "p");
        yield* one.send("work", {});
        yield* settle;
        // A second copy that only ticks: it opened before the input came to its turn, so it is stuck on the same input too.
        const Tick = Program.implement(Slow, { inputs: { work: () => Effect.never } });
        void Tick;
        const store = yield* Store.Store;
        for (let n = 0; n < 20; n++) {
          yield* TestClock.adjust("5 seconds");
          const length = (yield* store.read("p", 0)).length;
          yield* store.append(
            "p",
            JSON.stringify({ _tag: "step", key: `tick-${n}`, base: length, writes: { beat: { version: 1, value: n } }, events: [] }),
          );
          yield* settle;
        }
        expect(yield* one.events).toEqual([]);
        expect(yield* one.read(beat)).toBeGreaterThan(15);
      }),
    );
    expect(tries).toBeGreaterThan(5);
  }),
);

it.effect("BREAKS delivery: one event connected to two inputs of one receiver reaches only one of them", () =>
  Effect.gen(function* () {
    yield* life(
      Store.makeDisk(),
      Effect.gen(function* () {
        const speaker = yield* Effect.provideService(Process.make(SpeakerLive, "s"), Host, { ask: Effect.succeed("hi") });
        const listener = yield* Process.make(ListenerLive, "l");
        const from = { program: Speaker, process: "s" } as const;
        const to = { program: Listener, process: "l" } as const;
        yield* Connection.make({ from, event: "told", to, input: "hear" });
        yield* Connection.make({ from, event: "told", to, input: "audit" });
        yield* speaker.call("ask", {});
        yield* settle;
        expect(yield* listener.read(heard)).toEqual(["hear hi"]); // "audit hi" had the same id, so it was dropped as a repeat
      }),
    );
  }),
);

it.effect("BREAKS delivery: a receiver of a connection that has a full world: Brief hears a change twice when Watch had two copies", () =>
  Effect.gen(function* () {
    const gate = yield* hold;
    const change = [{ path: "a.ts", change: "c1" }];
    const Poll = Program.make("watch", { inputs: { go: Schema.Struct({}) }, events: { changed: Watch.events.changed } });
    const PollLive = Program.implement(Poll, {
      inputs: {
        go: Effect.fnUntraced(function* () {
          for (const each of yield* Worktree.use((host) => host.changes("src"))) yield* Poll.say("changed", each);
        }),
      },
    });
    yield* life(
      Store.makeDisk(),
      Effect.gen(function* () {
        const one = yield* Effect.provideService(Process.make(PollLive, "w"), Worktree, { changes: () => Effect.as(gate.at, change) });
        yield* one.send("go", {}, { id: "m" });
        yield* gate.reached;
        const two = yield* Effect.provideService(Process.make(PollLive, "w"), Worktree, { changes: () => Effect.succeed(change) });
        yield* two.call("go", {}, { id: "m" });
        yield* gate.open;
        yield* settle;
        const brief = yield* Process.make(BriefLive, "b");
        yield* Connection.make({ from: { program: Poll, process: "w" }, event: "changed", to: { program: Brief, process: "b" }, input: "changed" });
        yield* settle;
        expect(names(yield* two.events)).toEqual(["changed"]);
        expect(names(yield* brief.events)).toEqual(["unmatched", "repeated"]);
      }),
    );
  }),
);
