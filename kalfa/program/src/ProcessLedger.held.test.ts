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

// The process facts are written by hand, so that every kind gets the same history: this package's
// local registry starts no hosted job. The journal is a real run's, cut after an answer was saved
// and before it was applied.
it.effect.prop(
  "S7 out of restarts, a job that can be held is over only when it closes",
  { n: between(1, 999) },
  ({ n }) =>
    Effect.gen(function* () {
      for (const { kind, name: at, held, start } of kinds) {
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
        yield* live(program(), stopped(opened, "step_ok", true), [
          { _tag: "go", data: n } as const,
        ]);
        const parent = { process: "parent", id: owner, pid: "parent" };
        const life = { process: name, id, journal, parent, program: "task", place: "test" };
        const append = (type: string, data: Schema.JsonObject) =>
          ledger.append(ProcessLedger.streamOf(name), EntryId.make(type), {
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
        const reason = { _tag: "defect", class: "Bad" };
        const decision = { _tag: "stop", delivery: "go", restarts: 0, at: 1 };
        yield* append("exited", {
          pid,
          down: true,
          reason,
          ...("restart" in start ? { decision } : {}),
        });
        const seen = ledger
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
          );
        const tick = { _tag: "event", name: "tick", data: { n } };
        // The next life would apply the saved answer, so a reader waits for it.
        expect(yield* seen, kind).toEqual(Option.none());
        yield* append("ended", { pid });
        const parked = Option.getOrThrow(yield* seen);
        expect(parked.exited, kind).toBe(!held);
        // No life will apply it soon now. The saved event is told, and a held job tells no ending.
        expect(parked.events[0], kind).toEqual(tick);
        if (held) expect(parked.events, kind).toHaveLength(1);
        yield* append("closing", { process: name, id });
        expect(Option.getOrThrow(yield* seen).exited, kind).toBe(true);
        yield* append("released", { process: name, id });
        expect(Option.getOrThrow(yield* seen), kind).toEqual({
          exited: true,
          events: [tick, { _tag: "ended", reason }],
        });
      }
    }).pipe(Effect.scoped),
  { arbitrary: { runs: 12 } },
);
