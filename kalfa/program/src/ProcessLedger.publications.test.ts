import { expect, it } from "@effect/vitest";
import { EntryId, Ledger } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import { runsFor } from "@kalfa/quality/vitest";
import { Effect, Option, Schema } from "effect";

import { Process, Program } from "./index.ts";
import { between } from "./laws/support.test-support.ts";
import { ProcessLedger } from "./ledger.ts";

it.effect.prop(
  "S7 only the first permanent outcome of the exact registration wins",
  { n: between(1, 999) },
  ({ n }) =>
    Effect.gen(function* () {
      const ledger = yield* Ledger.pipe(Effect.provide(Memory.layer()));
      const program: Program.Any = Program.make("task");
      const place = Process.Place.make("test");
      const owner = Process.Id.make(crypto.randomUUID());
      const parent = { id: owner, process: "parent", pid: Process.Pid.make("p") };
      for (const mode of [
        "normal",
        "shutdown",
        "killed",
        "exhausted",
        "taken_over",
        "owed",
        "down",
        "restart",
      ]) {
        const name = Process.Name.make("test" + n + mode);
        const id = Process.Id.make(crypto.randomUUID());
        const version = "v" + n;
        const source = { name, id, version, owner, program };
        const pid = Process.Pid.make("pid" + n);
        const life = {
          process: name,
          id,
          journal: name + "#" + id,
          parent,
          program: "task",
          place,
        };
        const append = (tag: string, key: string, data: Schema.JsonObject) =>
          ledger.append(ProcessLedger.streamOf(name), EntryId.make(tag + ":" + key), {
            type: tag,
            body: { _tag: tag, ...data },
          });
        yield* append("starting", id, {
          ...life,
          version,
          shutdown: 1,
          request: JSON.stringify([owner, mode]),
        });
        yield* ledger.append("journal/" + life.journal, EntryId.make("opened:1"), {
          type: "opened",
          body: { record: { _tag: "opened", count: 1, id: "first" } },
        });
        yield* append("started", pid, { ...life, pid });
        const read = (change: Partial<typeof source> = {}) =>
          ledger
            .transaction((tx) => ({
              read: ProcessLedger.publications(tx, { ...source, ...change }),
            }))
            .pipe(Effect.flatMap((snapshot) => snapshot.read));
        for (const change of [
          { owner: id },
          { id: owner },
          { version: "bad" },
          { program: Program.make("other") },
        ])
          expect(Option.isNone(yield* read(change))).toBe(true);
        const reason = { _tag: "defect", class: "Bad" };
        yield* append("exited", "foreign", { pid: "foreign", reason });
        const events = Effect.map(read(), (value) =>
          Option.getOrThrow(value).events.map((e) => e.event),
        );
        expect(yield* events).toEqual([]);
        if (mode === "taken_over") {
          yield* append(mode, pid, { pid });
          expect(yield* events).toEqual([]);
          continue;
        }
        const down = ["exhausted", "owed", "down", "restart"].includes(mode);
        yield* append(
          "exited",
          pid,
          down ? { pid, down: true, reason } : { pid, reason: { _tag: mode } },
        );
        if (down) {
          expect(yield* events).toEqual([]);
          if (mode === "down") continue;
          if (mode === "exhausted") yield* append("ended", pid, { pid });
          else {
            yield* append("owed", pid, { pid });
            expect(yield* events).toEqual([]);
            if (mode === "owed") continue;
            yield* append("started", "new", { ...life, pid: "new" });
            yield* append("ended", pid, { pid });
            expect(yield* events).toEqual([]);
            yield* append("exited", "new", { pid: "new", reason: { _tag: "shutdown" } });
          }
        }
        yield* append("released", id, { id, process: name });
        const next = Process.Id.make(crypto.randomUUID());
        yield* append("starting", next, {
          ...life,
          id: next,
          journal: name + "#" + next,
          version,
          shutdown: 1,
          request: JSON.stringify([owner, next]),
        });
        expect(yield* events).toEqual([
          {
            _tag: "ended",
            reason:
              mode === "exhausted" ? reason : { _tag: mode === "restart" ? "shutdown" : mode },
          },
        ]);
      }
    }).pipe(Effect.scoped),
  { arbitrary: { runs: runsFor({ fast: 3, full: 12 }) } },
);
