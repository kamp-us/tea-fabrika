import { expect, it } from "@effect/vitest";
import { EntryId, Ledger, RemoteLedger } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import { Effect, Option, Result, Schema } from "effect";

import { Journal, Process, Program } from "./index.ts";
import { stopped } from "./laws/deferred.test-support.ts";
import { between, live } from "./laws/support.test-support.ts";
import { JournalLedger, ProcessLedger } from "./ledger.ts";

const declaration = Program.make("task", {
  args: {},
  outputs: {},
  startup: { actions: [] },
  needs: [],
  inputs: { go: Schema.Int.annotate({ actions: [] }) },
  events: { tick: Schema.Struct({ n: Schema.Int }) },
});
const program = Result.getOrThrow(
  Program.bind({
    declaration,
    implementation: Program.implement(declaration, {
      inputs: { go: (n) => Program.emit(declaration, "tick", { n }) },
    }),
  }),
);
const policy = (exhaustion: "end" | "hold" | "room") => ({ restart: { waits: [], exhaustion } });
const kinds = [
  { kind: "project service", name: "service", held: true, start: { role: "root" } },
  { kind: "shared flow", name: "rooms/a", held: true, start: { role: "flow" } },
  { kind: "hosted hold", name: "hosted", held: true, start: policy("hold") },
  { kind: "hosted room", name: "hosted", held: true, start: policy("room") },
  { kind: "hosted end", name: "hosted", held: false, start: policy("end") },
  { kind: "ordinary flow", name: "flow", held: false, start: { role: "flow" } },
  { kind: "step", name: "step", held: false, start: {} },
];

type Fact = "exited" | "taken_over" | "ended" | "closing" | "released";
const reason = { _tag: "defect", class: "Bad" };

/** One started job. The process facts are written by hand, so that every kind gets the same history:
 * this package's local registry starts no hosted job. The journal is a real run's, cut after an
 * answer was saved and before it was applied. */
const begun = Effect.fnUntraced(function* (n: number, { name: at, start }: (typeof kinds)[number]) {
  const ledger = yield* Ledger.pipe(Effect.provide(Memory.layer()));
  const name = Process.Name.make(at);
  const id = Process.Id.make(crypto.randomUUID());
  const owner = Process.Id.make(crypto.randomUUID());
  const pid = Process.Pid.make("pid" + n);
  const journal = name + "#" + id;
  const opened = yield* Effect.flatMap(Journal, (all) => all.open(journal)).pipe(
    Effect.provide(JournalLedger.layer()),
    Effect.provideService(RemoteLedger, ledger),
  );
  yield* live(program(), stopped(opened, "step_ok", true), [{ _tag: "go", data: n } as const]);
  const parent = { process: "parent", id: owner, pid: "parent" };
  const life = { process: name, id, journal, parent, program: "task", place: "test" };
  const append = (type: string, data: Schema.JsonObject, key = type) =>
    ledger.append(ProcessLedger.streamOf(name), EntryId.make(key), {
      type,
      body: { _tag: type, ...data },
    });
  yield* append("starting", {
    ...life,
    ...start,
    version: "v",
    shutdown: 1,
    request: JSON.stringify([owner, "start"]),
  });
  yield* append("started", { ...life, pid });
  const decision = { _tag: "stop", delivery: "go", restarts: 0, at: 1 };
  const bodies = {
    exited: { pid, down: true, reason, ...("restart" in start ? { decision } : {}) },
    ended: { pid },
    taken_over: { pid },
    closing: { process: name, id },
    released: { process: name, id },
  };
  return {
    save: (type: Fact) => append(type, bodies[type]),
    restart: append("started", { ...life, pid: "next" }, "started:next"),
    seen: ledger
      .transaction((tx) => ({
        read: ProcessLedger.observation(
          tx,
          { name, id, version: "v", owner, program },
          undefined,
          true,
        ),
      }))
      .pipe(
        Effect.flatMap(({ read }) => read),
        Effect.map(
          Option.map(({ exited, events }) => ({ exited, events: events.map((e) => e.event) })),
        ),
      ),
  };
});
const tick = (n: number) => ({ _tag: "event", name: "tick", data: { n } });

it.effect.prop(
  "S7 out of restarts, a job that can be held is over only when it closes",
  { n: between(1, 999) },
  ({ n }) =>
    Effect.gen(function* () {
      for (const one of kinds) {
        const { kind, held } = one;
        const { save, seen } = yield* begun(n, one);
        yield* save("exited");
        // The next life would apply the saved answer, so a reader waits for it.
        expect(yield* seen, kind).toEqual(Option.none());
        yield* save("ended");
        const parked = Option.getOrThrow(yield* seen);
        expect(parked.exited, kind).toBe(!held);
        // No life will apply it soon now. The saved event is told, and a held job tells no ending.
        expect(parked.events[0], kind).toEqual(tick(n));
        if (held) expect(parked.events, kind).toHaveLength(1);
        yield* save("closing");
        expect(Option.getOrThrow(yield* seen).exited, kind).toBe(true);
        yield* save("released");
        expect(Option.getOrThrow(yield* seen), kind).toEqual({
          exited: true,
          events: [tick(n), { _tag: "ended", reason }],
        });
      }
    }).pipe(Effect.scoped),
  { arbitrary: { runs: 12 } },
);

// A crash between two writes, or one failed write, leaves out the entry that says a job ended.
const cuts: readonly (readonly Fact[])[] = [
  ["exited", "closing"],
  ["exited"],
  ["closing"],
  ["ended", "closing"],
  ["taken_over"],
  [],
];
it.effect.prop(
  "S7 a released job is over even when nothing saved its ending",
  { n: between(1, 999) },
  ({ n }) =>
    Effect.gen(function* () {
      for (const one of kinds)
        for (const facts of cuts) {
          const label = [one.kind, ...facts].join(" ");
          const { save, seen } = yield* begun(n, one);
          for (const fact of facts) yield* save(fact);
          // While it is live or down, its next life would apply the saved answer.
          if (!facts.includes("ended")) expect(yield* seen, label).toEqual(Option.none());
          yield* save("released");
          expect(Option.getOrThrow(yield* seen), label).toEqual({
            exited: true,
            // With no saved exit, all that is known is that the registry shut it down.
            events: [
              tick(n),
              { _tag: "ended", reason: facts.includes("exited") ? reason : { _tag: "shutdown" } },
            ],
          });
        }
    }).pipe(Effect.scoped),
  { arbitrary: { runs: 12 } },
);

it.effect.prop(
  "S7 a held job that starts again applies its own saved answer",
  { n: between(1, 999) },
  ({ n }) =>
    Effect.gen(function* () {
      for (const one of kinds.filter((kind) => kind.held)) {
        const { save, restart, seen } = yield* begun(n, one);
        yield* save("exited");
        yield* save("ended");
        expect(Option.isSome(yield* seen), one.kind).toBe(true);
        yield* restart;
        expect(yield* seen, one.kind).toEqual(Option.none());
      }
    }).pipe(Effect.scoped),
  { arbitrary: { runs: 12 } },
);
