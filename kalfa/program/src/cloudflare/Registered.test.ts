import { expect, it } from "@effect/vitest";
import { EntryId, RemoteLedger } from "@kalfa/ledger";
import { Effect, Schema } from "effect";

import { Journal, Process } from "../index.ts";
import { JournalLedger } from "../ledger.ts";
import { startHosted } from "./index.ts";
import { depth, draws, project, started } from "./Registered.test-support.ts";

it.effect.prop(
  "H1 one saved selection precedes dispatch and each request recovers its first result",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* project(draw);
      const { spec, launch, history, lookups, faults } = f;
      for (const [i, args] of [
        {},
        { args: { seed: "bad" } },
        { args: { ...spec.args, extra: true } },
      ].entries()) {
        const invalid = { ...spec, request: "bad" + i };
        Reflect.deleteProperty(invalid, "args");
        Object.assign(invalid, args);
        const bad = launch(invalid);
        expect((yield* bad)._tag).toBe("not_started");
      }
      expect(lookups).toEqual([]);
      faults.after = "starting";
      faults.dispatch = true;
      expect((yield* Effect.flip(launch()))._tag).toBe("Unreachable");
      const [id] = lookups;
      expect(history.slice(-2)).toEqual(["starting:starting:" + id, "lookup:" + id]);
      const claim = (yield* f.facts).at(-1);
      expect(claim?.body).toMatchObject({
        id,
        process: f.name,
        journal: f.name + "#" + id,
        place: f.place,
        room: f.room,
        program: spec.selection,
        version: f.version,
        request: JSON.stringify(["app", spec.request]),
        args: spec.args,
      });
      faults.dispatch = false;
      for (const patch of [
        { args: { seed: draw.seed + 1 } },
        { room: "other" },
        { selection: "other" },
        { version: "other" },
      ]) {
        expect((yield* Effect.result(launch({ ...spec, ...patch })))._tag).toBe("Failure");
      }
      expect(lookups).toHaveLength(1);
      const competitor = { ...spec, request: "another" };
      const occupied = yield* launch(competitor);
      expect(occupied).toEqual({ _tag: "already_present", id });
      expect(lookups).toHaveLength(1);
      faults.after = "started";
      yield* Effect.flip(launch());
      faults.offline = false;
      faults.after = "";
      const first = yield* launch();
      expect(started(first).id).toBe(id);
      yield* f.alarm(started(first).id);
      expect(yield* launch(competitor)).toEqual(occupied);
      expect(f.calls).toEqual(["init"]);
      expect((yield* f.facts).filter((e) => e.type === "started")).toHaveLength(1);
      expect(f.writes.find((e) => e.type === "started")?.expectedRevision).toBeDefined();

      const g = yield* project(draw);
      const requests = [g.spec, g.spec, { ...g.spec, request: "race" }];
      const raced = yield* Effect.forEach(
        draw.order ? requests : requests.reverse(),
        (s) => g.launch(s),
        { concurrency: "unbounded" },
      );
      for (const [i, s] of requests.entries()) expect(yield* g.launch(s)).toEqual(raced[i]);
      expect(g.calls).toEqual(["init"]);
      expect(new Set(g.lookups).size).toBe(1);
      expect((yield* g.facts).map((e) => e.type).toSorted()).toEqual([
        "answered",
        "started",
        "starting",
      ]);

      const pending = yield* project(draw);
      pending.faults.before = "started";
      yield* Effect.flip(pending.launch());
      const pendingId = pending.lookups[0] ?? "";
      const pendingRow = pending.row(pendingId);
      pending.faults.before = "";
      pending.sleep();
      expect(started(yield* pending.launch())).toEqual({ id: pendingId, pid: pendingRow["pid"] });
      expect(pending.calls).toEqual(["init"]);

      const closing = yield* project(draw);
      closing.faults.close = true;
      yield* Effect.flip(closing.launch());
      yield* closing.alarm(closing.lookups[0] ?? "");
      expect((yield* closing.facts).map((e) => e.type)).toEqual(["starting", "closing"]);
      expect(closing.writes.filter((call) => call.type === "started")).toHaveLength(1);

      const lost = yield* project(draw);
      lost.faults.lost = true;
      yield* Effect.flip(lost.launch());
      lost.sleep();
      expect(started(yield* lost.launch()).id).toBe(lost.lookups[0]);
      expect(lost.lookups).toHaveLength(1);
      const failed = yield* project(draw, true);
      failed.faults.before = "answered";
      yield* Effect.flip(failed.launch());
      failed.faults.before = "";
      yield* failed.alarm(failed.lookups[0] ?? "");
      expect((yield* failed.launch())._tag).toBe("not_started");
      expect(failed.calls).toEqual(["init"]);
      expect((yield* failed.facts).map((e) => e.type)).toEqual([
        "starting",
        "answered",
        "released",
      ]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "H2 only a matching registration and installed selection can work",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* project(draw);
      f.faults.dispatch = true;
      yield* Effect.flip(f.launch());
      const id = Process.Id.make(f.lookups[0] ?? "");
      const ref = {
        _tag: "registered",
        process: f.name,
        id,
        request: JSON.stringify(["app", f.spec.request]),
      } as const;
      const other = crypto.randomUUID();
      const wrong = {
        ...f.installed,
        program: f.counter("wrong"),
        version: (draw.n + 1).toString(16).padStart(64, "0"),
      };
      for (const runner of [
        f.build(other),
        f.build(id, [], f.place),
        f.build(id, [wrong]),
        f.build(id, [{ ...f.installed, selection: "other" }]),
        f.build(id, [f.installed], Process.Place.make("remote")),
      ]) {
        yield* Effect.flip(Effect.tryPromise(() => runner.start(ref)));
      }
      yield* Effect.flip(Effect.tryPromise(() => f.build(other).start({ ...ref, id: other })));
      expect(f.storage(other).rows.size).toBe(0);
      const good = f.build(id);
      for (const patch of [
        { id: other },
        { process: "other" },
        { request: "other" },
        { extra: true },
      ]) {
        yield* Effect.flip(Effect.tryPromise(() => good.start({ ...ref, ...patch })));
      }
      expect(f.calls).toEqual([]);
      expect(f.writes).toEqual([]);
      expect(f.storage(id).rows.size).toBe(0);
      for (const reply of [
        {},
        { _tag: "started", pid: "p" },
        { _tag: "started", pid: "p", id: other },
        { _tag: "started", pid: "p", id, extra: true },
        { _tag: "not_started", reason: { _tag: "error", class: "Unrecorded" } },
      ]) {
        const attempt = startHosted(
          { place: f.place, runners: { getByName: () => ({ start: async () => reply }) } },
          f.spec,
        );
        expect(
          (yield* Effect.flip(Effect.provideService(attempt, RemoteLedger, f.writer)))._tag,
        ).toBe("BadRow");
      }
      // Let the real object commit the answer, then replace only its pid on the wire.
      const forged = startHosted(
        {
          place: f.place,
          runners: {
            getByName: () => ({
              start: async () => {
                const answer = Schema.decodeUnknownSync(Process.StartAnswer)(await good.start(ref));
                const actual = started(answer);
                return { ...answer, pid: "other:" + actual.pid };
              },
            }),
          },
        },
        f.spec,
      );
      expect((yield* Effect.flip(Effect.provideService(forged, RemoteLedger, f.writer)))._tag).toBe(
        "BadRow",
      );
      yield* Effect.promise(async () => good.start(ref));
      yield* f.mail(id, "one");
      const saved = f.row(id);
      const registration = Schema.decodeUnknownSync(Schema.JsonObject)(saved["registration"]);
      const kv = f.storage(id).state.storage.kv;
      const writes = f.writes.length;
      for (const patch of [
        { id: other },
        { request: "other" },
        { process: "other" },
        { place: "other" },
        { room: "other" },
        { journal: "wrong" },
        { program: "other" },
        { version: wrong.version },
        { args: { seed: draw.seed + 1 } },
      ]) {
        const row = { ...saved, registration: { ...registration, ...patch } };
        kv.put("hosted/" + f.name, row);
        yield* Effect.exit(f.alarm(id));
        expect(f.row(id)).toEqual(row);
      }
      for (const patch of [
        { pid: "other" },
        { journal: "wrong" },
        { program: "other" },
        { args: { seed: draw.seed + 1 } },
      ]) {
        const row = { ...saved, ...patch };
        kv.put("hosted/" + f.name, row);
        yield* f.alarm(id);
        expect(f.row(id)).toEqual(row);
      }
      kv.put("hosted/" + f.name, { broken: true });
      yield* Effect.flip(Effect.tryPromise(() => good.start(ref)));
      expect(f.row(id)).toEqual({ broken: true });
      kv.put("hosted/" + f.name, saved);
      yield* Effect.promise(async () => f.build(id, [wrong]).alarm());
      expect(f.writes).toHaveLength(writes);
      expect(f.steps).toEqual([]);
      yield* f.alarm(id);
      expect(f.calls).toEqual(["init"]);
      expect(f.steps).toHaveLength(1);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "H3 eviction and repeated hints retain one life per parked reader",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* project(draw);
      const { id } = started(yield* f.launch());
      const second = Process.Name.make(f.name + "/other");
      const b = started(yield* f.launch({ ...f.spec, name: second }));
      expect(f.parked.get(f.inbox)).toBe(id);
      expect(f.parked.get("inbox/" + second)).toBe(b.id);
      const empty = crypto.randomUUID();
      yield* f.alarm(empty);
      yield* Effect.promise(async () => f.build(empty).woken({ stream: f.inbox, revision: 1 }));
      expect(f.storage(empty).rows.size).toBe(0);
      f.sleep();
      yield* f.mail(id, "left");
      yield* f.mail(b.id, "right", draw.n, second);
      yield* f.hint();
      yield* f.hint();
      expect(f.lookups.slice(-2)).toEqual([id, id]);
      expect(f.steps).toHaveLength(1);
      f.sleep();
      yield* Effect.promise(async () => f.build(id).woken({ stream: "another", revision: 1 }));
      yield* f.alarm(b.id);
      expect(f.steps).toMatchObject([
        { id: "left", recipient: id },
        { id: "right", recipient: b.id },
      ]);
      expect(f.calls).toEqual(["init", "init"]);
      expect((yield* f.facts).map((e) => e.type)).toEqual(["starting", "started"]);
      expect(f.storage(id).alarm()).not.toBeNull();
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "H4 only this id consumes and catches up its own inbox without starvation or duplicate ends",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* project(draw);
      const foreign = crypto.randomUUID();
      yield* f.writer.append(f.inbox, EntryId.make("old"), { type: "message", body: draw.n });
      const { id } = started(yield* f.launch());
      for (let i = 0; i <= draw.batch; i++) yield* f.mail(foreign, "foreign" + i);
      yield* f.mail(id, "mine");
      yield* f.hint();
      expect(f.row(id)).toMatchObject({ floor: 1, cursor: 1 + draw.batch });
      expect(f.storage(id).alarm()).not.toBeNull();
      expect(f.steps).toEqual([]);
      f.faults.before = "shown";
      yield* f.alarm(id);
      expect(yield* f.outputs).toEqual([]);
      expect(f.steps).toEqual([
        { id: "mine", message: draw.n, recipient: id, metadata: { source: "mine" } },
      ]);
      f.faults.before = "";
      yield* f.alarm(id);
      yield* f.hint();
      expect(f.steps).toHaveLength(1);
      expect(yield* f.outputs).toEqual([
        { _tag: "shown", answers: ["mine"], value: draw.seed + draw.n },
      ]);
      expect(f.row(id)).toMatchObject({ cursor: draw.batch + 3 });
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "H5 a committed restart changes just the life and a final end releases once",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const terminal = yield* project(draw);
      const ended = started(yield* terminal.launch());
      yield* terminal.fact({
        _tag: "exited",
        pid: ended.pid,
        down: true,
        reason: { _tag: "defect", class: "Stop" },
      });
      yield* terminal.fact({ _tag: "ended", pid: ended.pid });
      yield* terminal.fact({ _tag: "owed", pid: ended.pid });
      yield* terminal.alarm(ended.id);
      expect((yield* terminal.facts).filter((e) => e.type === "started")).toHaveLength(1);

      const f = yield* project(draw);
      const first = yield* f.launch();
      const { id, pid } = started(first);
      const journal = "journal/" + f.name + "#" + id;
      yield* f.mail(id, "first");
      yield* f.hint();
      const prefix = yield* f.read(journal);
      expect(prefix.length).toBeGreaterThan(1);
      yield* f.mail(id, "before", 1);
      yield* f.fact({ _tag: "exited", pid, down: true, reason: { _tag: "defect", class: "Stop" } });
      yield* f.fact({ _tag: "owed", pid: "stale" });
      yield* f.alarm(id);
      expect(f.steps).toHaveLength(1);
      expect(f.row(id)).toMatchObject({ pid });
      yield* f.fact({ _tag: "owed", pid });
      yield* f.mail(id, "owed", 2);
      f.faults.after = "started";
      yield* f.alarm(id);
      const q = f.row(id)["pid"];
      expect(q).not.toBe(pid);
      expect((yield* f.facts).at(-1)?.body).toMatchObject({
        _tag: "started",
        pid: q,
        id,
        journal: f.name + "#" + id,
      });
      f.faults.offline = false;
      f.faults.after = "";
      yield* f.alarm(id);
      yield* f.hint();
      expect(f.row(id)).toMatchObject({ pid: q, floor: 0 });
      expect((yield* f.read(journal)).slice(0, prefix.length)).toEqual(prefix);
      expect((yield* f.outputs).at(-1)).toMatchObject({ value: draw.seed + draw.n + 3 });
      expect(yield* f.launch()).toEqual(first);
      expect(f.calls).toEqual(["init"]);
      yield* f.mail(id, "done", 0);
      f.faults.before = "released";
      yield* f.alarm(id);
      expect(f.storage(id).rows.size).toBe(1);
      f.faults.before = "";
      f.faults.after = "released";
      yield* f.alarm(id);
      f.faults.offline = false;
      f.faults.after = "";
      const kept = yield* f.facts;
      expect(kept.filter((e) => e.type === "started")).toHaveLength(2);
      expect(kept.filter((e) => e.type === "released")).toHaveLength(1);
      expect(kept.filter((e) => e.type === "exited").at(-1)?.body).toMatchObject({
        pid: q,
        reason: { _tag: "normal" },
      });
      const next = started(yield* f.launch({ ...f.spec, request: "new" }));
      expect(next.id).not.toBe(id);
      yield* f.mail(next.id, "next", 1);
      yield* f.alarm(id);
      expect(f.storage(id).rows.size).toBe(0);
      expect(f.steps).toHaveLength(4);
      yield* f.alarm(next.id);
      expect((yield* f.outputs).at(-1)).toMatchObject({ answers: ["next"], value: draw.seed + 1 });
      expect(yield* f.launch()).toEqual(first);
      expect(f.calls).toEqual(["init", "init"]);
      yield* f.fact({
        _tag: "exited",
        pid: next.pid,
        down: true,
        reason: { _tag: "defect", class: "Stop" },
      });
      yield* f.fact({ _tag: "owed", pid: next.pid });
      yield* f.mail(next.id, "again", 2);
      yield* f.alarm(next.id);
      expect((yield* f.outputs).at(-1)).toMatchObject({ answers: ["again"], value: draw.seed + 3 });
      expect(f.row(next.id)).toMatchObject({ floor: 4 });
      yield* f.fact({ _tag: "closing", id: next.id, process: f.name });
      yield* f.fact({ _tag: "owed", pid: next.pid });
      yield* f.mail(next.id, "closed");
      yield* f.alarm(next.id);
      expect(f.steps).toHaveLength(6);
      expect((yield* f.facts).filter((e) => e.type === "started")).toHaveLength(4);
    }).pipe(Effect.scoped),
  depth,
);

for (const stage of ["initial", "replacement"] as const) {
  it.effect.prop(
    "H5 a restart owed after a lost " +
      stage +
      " ready reply keeps the first floor and delivers pending mail once",
    draws,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* project(draw);
        yield* f.writer.append(f.inbox, EntryId.make("old"), { type: "message", body: draw.n });
        const down = (pid: string) =>
          f.fact({ _tag: "exited", pid, down: true, reason: { _tag: "defect", class: "Stop" } });
        if (stage === "initial") {
          f.faults.after = "started";
          yield* Effect.flip(f.launch());
        } else {
          const first = started(yield* f.launch());
          yield* f.mail(first.id, "confirmed", 1);
          yield* f.alarm(first.id);
          yield* down(first.pid);
          yield* f.fact({ _tag: "owed", pid: first.pid });
          f.faults.after = "started";
          yield* f.alarm(first.id);
        }
        f.sleep();
        f.faults.after = "";
        f.faults.offline = false;
        const answer = yield* f.launch();
        const { id } = started(answer);
        const cut = f.row(id);
        const pid = Schema.decodeUnknownSync(Process.Pid)(cut["pid"]);
        expect(cut).toMatchObject({ _tag: "starting", journal: f.name + "#" + id });
        expect((yield* f.facts).at(-1)?.body).toMatchObject({ _tag: "started", id, pid });
        const journal = "journal/" + f.name + "#" + id;
        const prefix = yield* f.read(journal);
        yield* down(pid);
        if (draw.order) yield* f.alarm(id);
        yield* f.fact({ _tag: "owed", pid });
        yield* f.mail(id, "owed", draw.n);
        yield* f.alarm(id);
        yield* f.alarm(id);
        const ready = (yield* f.facts).filter((e) => e.type === "started");
        expect(ready).toHaveLength(stage === "initial" ? 2 : 3);
        const live = f.row(id);
        expect(live).toMatchObject({
          _tag: "live",
          floor: 1,
          cursor: stage === "initial" ? 2 : 3,
          journal: cut["journal"],
          open: cut["open"],
        });
        expect(live["pid"]).not.toBe(pid);
        expect(ready.at(-1)?.body).toMatchObject({ pid: live["pid"], id });
        expect((yield* f.read(journal)).slice(0, prefix.length)).toEqual(prefix);
        expect(f.calls).toEqual(["init"]);
        const confirmed = stage === "initial" ? 0 : 1;
        expect(f.steps).toHaveLength(confirmed + 1);
        expect(f.steps.at(-1)).toMatchObject({ id: "owed", recipient: id });
        const outputs = yield* f.outputs;
        expect(outputs).toHaveLength(confirmed + 1);
        expect(outputs.at(-1)).toMatchObject({
          answers: ["owed"],
          value: draw.seed + confirmed + draw.n,
        });
        expect(yield* f.launch()).toEqual(answer);
      }).pipe(Effect.scoped),
    depth,
  );
}

it.effect.prop(
  "H5 a takeover retries only the old registration's release across either cut",
  draws,
  (draw) =>
    Effect.gen(function* () {
      for (const cut of ["after", "before"] as const) {
        const f = yield* project(draw);
        const { id, pid } = started(yield* f.launch());
        const journal = yield* Journal.pipe(
          Effect.provide(JournalLedger.layer()),
          Effect.provideService(RemoteLedger, f.writer),
        );
        yield* journal.open(f.name + "#" + id);
        yield* f.mail(id, "old");
        f.faults[cut] = "released";
        yield* f.alarm(id);
        expect(f.row(id)).toMatchObject({ _tag: "finished", end: { _tag: "taken_over", pid } });
        expect((yield* f.facts).filter((e) => e.type === "released")).toHaveLength(
          cut === "after" ? 1 : 0,
        );
        f.faults[cut] = "";
        f.faults.offline = false;
        f.sleep();
        const next = { ...f.spec, request: "new" };
        if (draw.order) yield* f.alarm(id);
        const replacement = started(yield* f.launch(next));
        expect(replacement.id).not.toBe(id);
        yield* f.alarm(id);
        yield* f.alarm(id);
        expect(f.storage(id).rows.size).toBe(0);
        expect(f.storage(id).alarm()).toBeNull();
        const facts = yield* f.facts;
        expect(facts.filter((e) => e.type === "taken_over")).toHaveLength(1);
        expect(facts.filter((e) => e.type === "released").map((e) => e.body)).toEqual([
          { _tag: "released", process: f.name, id },
        ]);
        expect(yield* f.launch({ ...next, request: "third" })).toEqual({
          _tag: "already_started",
          ...replacement,
        });
        yield* f.mail(replacement.id, "new");
        yield* f.alarm(replacement.id);
        expect((yield* f.outputs).at(-1)).toMatchObject({
          answers: ["new"],
          value: draw.seed + draw.n,
        });
      }
    }).pipe(Effect.scoped),
  depth,
);
