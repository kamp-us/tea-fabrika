import { expect, it } from "@effect/vitest";
import { EntryId, Ledger, RemoteLedger, Revision } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import { Effect, Option, Result, Schema, Stream } from "effect";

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

const picky = Program.make("task").pipe(
  Program.inputs(Schema.Int, function* (n) {
    if (n < 0) yield* Effect.fail("typed refusal");
  }),
);

type Fact = "exited" | "taken_over" | "ended" | "closing" | "released";
const reason = { _tag: "defect", class: "Bad" };

/** One started job. The process facts are written by hand, so that every kind gets the same history:
 * this package's local registry starts no hosted job. The journal is a real run's, cut after an
 * answer was saved and before it was applied. */
const begun = Effect.fnUntraced(function* (
  n: number,
  { name: at, start }: (typeof kinds)[number],
  shared?: Ledger["Service"],
) {
  const ledger = shared ?? (yield* Ledger.pipe(Effect.provide(Memory.layer())));
  const name = Process.Name.make(at);
  const id = Process.Id.make(crypto.randomUUID());
  const owner = Process.Id.make(crypto.randomUUID());
  const pid = Process.Pid.make("pid" + id);
  const journal = name + "#" + id;
  const opened = yield* Effect.flatMap(Journal, (all) => all.open(journal)).pipe(
    Effect.provide(JournalLedger.layer()),
    Effect.provideService(RemoteLedger, ledger),
  );
  yield* live(program(), stopped(opened, "step_ok", true), [{ _tag: "go", data: n } as const]);
  const parent = { process: "parent", id: owner, pid: "parent" };
  const life = { process: name, id, journal, parent, program: "task", place: "test" };
  const append = (type: string, data: Schema.JsonObject, key = "") =>
    ledger.append(ProcessLedger.streamOf(name), EntryId.make(type + key + ":" + id), {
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
    ledger,
    save: (type: Fact) => append(type, bodies[type]),
    restart: append("started", { ...life, pid: "next" }, ":next"),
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

// A takeover frees the name before the old job is released. A cut between the two lets the next job
// start first, and the hosted registry then finishes the old release.
it.effect.prop(
  "S7 a late closing and release end the job they name, and never the next job of that name",
  { n: between(1, 999) },
  ({ n }) =>
    Effect.gen(function* () {
      const last = ["closing", "released"] as const;
      const over = (at: number, why: Schema.Json) => ({
        exited: true,
        events: [tick(at), { _tag: "ended", reason: why }],
      });
      for (const one of kinds)
        for (const when of ["before the next start", "while it is live", "after it ended"]) {
          const label = one.kind + " " + when;
          const old = yield* begun(n, one);
          yield* old.save("taken_over");
          const late = Effect.gen(function* () {
            for (const fact of last) yield* old.save(fact);
            // A takeover is not an ending. The new place can still apply the saved answer.
            expect(yield* old.seen, label).toEqual(Option.none());
          });
          if (when === "before the next start") yield* late;
          else expect(yield* old.seen, label).toEqual(Option.none());
          const next = yield* begun(n + 1, one, old.ledger);
          if (when === "while it is live") yield* late;
          // It would still apply its own saved answer.
          expect(yield* next.seen, label).toEqual(Option.none());
          yield* next.save("exited");
          yield* next.save("ended");
          const ended = yield* next.seen;
          expect(Option.getOrThrow(ended).exited, label).toBe(!one.held);
          if (when === "after it ended") yield* late;
          expect(yield* next.seen, label).toEqual(ended);
          for (const fact of last) yield* next.save(fact);
          expect(Option.getOrThrow(yield* next.seen), label).toEqual(over(n + 1, reason));
          expect(yield* old.seen, label).toEqual(Option.none());
        }
    }).pipe(Effect.scoped),
  { arbitrary: { runs: 12 } },
);

it.effect.prop(
  "S7 a release after a takeover settles each input once, whatever the new place saves later",
  { n: between(1, 999) },
  ({ n }) =>
    Effect.gen(function* () {
      for (const { kind, name: at, start } of kinds) {
        const ledger = yield* Ledger.pipe(Effect.provide(Memory.layer()));
        const name = Process.Name.make(at);
        const id = Process.Id.make(crypto.randomUUID());
        const life = {
          process: name,
          id,
          journal: name + "#" + id,
          program: "task",
          place: "test",
        };
        const append = (type: string, data: Schema.JsonObject) =>
          ledger.append(ProcessLedger.streamOf(name), EntryId.make(type), {
            type,
            body: { _tag: type, ...data },
          });
        const open = Effect.flatMap(Journal, (all) => all.open(life.journal)).pipe(
          Effect.provide(JournalLedger.layer()),
          Effect.provideService(RemoteLedger, ledger),
        );
        const mail = Effect.fnUntraced(function* (key: string, message: number) {
          yield* ledger.append("inbox/" + name, EntryId.make(key), { type: "go", body: message });
          return Program.deliver(message, { id: Program.DeliveryId.make(key) });
        });
        const results = Effect.gen(function* () {
          const rows = yield* Stream.runCollect(ledger.read("inbox/" + name, Revision.make(0)));
          return yield* Effect.forEach(rows, (row) =>
            ledger
              .transaction((tx) => ({
                read: ProcessLedger.deliveryResult(tx, name, id, row, row.body),
              }))
              .pipe(Effect.flatMap(({ read }) => read)),
          );
        });
        yield* append("starting", {
          ...life,
          ...start,
          version: "v",
          shutdown: 1,
          request: JSON.stringify(["app", "start"]),
        });
        const first = yield* open;
        yield* append("started", { ...life, pid: "old" });
        const running = yield* mail("running", n);
        const waiting = yield* mail("waiting", n);
        const wrong = yield* mail("wrong", -n);
        // The old place is lost before its step's answer is saved.
        yield* live(picky(), stopped(first, "step_ok", false), [running]);
        const second = yield* open;
        yield* append("taken_over", { pid: "old" });
        for (const open of yield* results)
          expect(Option.getOrThrow(open).ending, kind).toBeUndefined();
        const { position } = yield* append("released", { process: name, id });
        const settled = yield* results;
        expect(settled, kind).toMatchObject([
          Option.some({ taken: true, answered: undefined, ending: position }),
          Option.some({ taken: false, answered: undefined, ending: position }),
          Option.some({ taken: false, refused: undefined, ending: position }),
        ]);
        const next = yield* live(picky(), second, [waiting, wrong]);
        expect(next.exit._tag, kind).toBe("Success");
        expect(yield* results, kind).toEqual(settled);
      }
    }).pipe(Effect.scoped),
  { arbitrary: { runs: 12 } },
);
