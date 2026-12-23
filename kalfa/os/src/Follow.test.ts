import { expect, it } from "@effect/vitest";
import { EntryId, Position, Revision, type Entry, type Transaction } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Equal, Option, Result, Schedule, Schema } from "effect";
import { TestClock } from "effect/testing";

import { world } from "./BorrowedLines.test-support.ts";
import {
  at,
  delayed,
  ended,
  endings,
  picture,
  reader,
  released,
  requests,
} from "./Follow.test-support.ts";
import { Script } from "./index.ts";
import { delivery } from "./node.test-support.ts";
import { version } from "./Pack.test-support.ts";
import { decide, Input } from "./programs/Flow.ts";
import { decisions, direct, setup as roomFlow } from "./RoomFlow.test-support.ts";
import { message, review, send, setup, stream, success } from "./ScriptOrder.test-support.ts";
import { id, lab, read, wrap } from "./Send.test-support.ts";
import { commands } from "./Send.ts";
import { depth, draws } from "./Tree.test-support.ts";
import { SendDoor } from "./Tree.ts";
import { installation } from "./Versions.ts";

const tick = TestClock.adjust(
  Schema.decodeUnknownSync(ProcessLedger.Settings)(ProcessLedger.defaults).recheck,
);
const pages = (tx: Transaction): Transaction => ({
  ...tx,
  read: (s, a) => tx.read(s, a, { limit: 1 }),
});
const prefix =
  (name: string, entries: readonly Entry[]) =>
  (tx: Transaction): Transaction => ({
    ...tx,
    read: (s, a) =>
      s === name ? { entries: entries.slice(a), next: Option.none() } : tx.read(s, a),
    head: (s) =>
      s === name
        ? {
            revision: entries.at(-1)?.revision ?? Revision.make(0),
            position: entries.at(-1)?.position ?? Position.make(0),
          }
        : tx.head(s),
  });
it.effect.prop(
  "J2 only the bound reader can retry the original registration",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw, [send]);
      const ask = reader(f);
      const { open, next } = requests(f.to);
      const first = picture(yield* ask(open));
      expect(first._tag).toBe("opened");
      expect(yield* ask(open)).toEqual(first);
      for (const altered of [
        { target: id() },
        { name: f.name },
        { reads: [] },
        { sender: f.guest },
        { after: first.through },
      ])
        yield* Effect.flip(ask({ ...open, ...altered }));
      yield* Effect.flip(reader(f, pages, id())(next(first.through)));
      const other = yield* f.install(draw.order ? [f.host] : [f.guest, yield* f.summon]);
      yield* Effect.flip(other.run(other.p.follow(next(first.through))));
      yield* Effect.flip(f.p.follow(open).pipe(Effect.provideService(SendDoor, other.check)));
      yield* Effect.flip(
        f.client.append("os/follows/unauthorized", EntryId.make("forged"), {
          type: "boundary",
          body: {},
        }),
      );
      const forged = yield* ask.observer.call(open).pipe(
        Effect.provideService(Program.Step, {
          id: delivery("pretend"),
          metadata: { identity: { _tag: "stamped", senders: [f.guest] } },
        }),
        Effect.provideService(ProcessLedger.Recipient, f.root),
        Effect.exit,
      );
      expect(forged._tag).toBe("Failure");
      const to = yield* delayed(f, "new");
      const aliases = requests(to, "alias");
      const before = yield* ask(aliases.open);
      yield* f.registry.terminateChild(to.name, { id: "stop-old" });
      yield* released(f, to);
      const replacement = yield* delayed(f, "replacement");
      expect(replacement.id).not.toBe(to.id);
      expect(yield* ask(aliases.open)).toEqual(before);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "J3 a lost opening freezes the picture through all pages",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw, [send]);
      const ask = reader(f, pages);
      const { open, next } = requests(f.to);
      const left = f.children[0]!;
      yield* f.publish(0, "first", "a" + draw.id);
      const before = picture(yield* ask(open));
      expect(before.changes).toEqual([]);
      expect(before.steps.find((s) => s.id === left.id)).toMatchObject({
        worked: true,
        version: f.plan.children[0]!.version,
        latest: { name: "passed", data: { head: "a" + draw.id } },
      });
      yield* f.publish(0, "second", "b" + draw.word);
      expect(yield* ask(open)).toEqual(before);
      const [a, b] = yield* Effect.all([ask(next(before.through)), ask(next(before.through))], {
        concurrency: "unbounded",
      });
      expect(a).toEqual(b);
      expect(picture(a).changes).toMatchObject([
        { _tag: "event", source: left.id, event: { data: { head: "b" + draw.word } } },
      ]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "J4 released nested steps retain their owner and sibling order",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw, [send]);
      const ask = reader(f);
      const to = yield* delayed(f, "later" + draw.word);
      const { open, next } = requests(to);
      const before = picture(yield* ask(open));
      expect(before.steps).toHaveLength(1);
      yield* f.run(f.p.submit(to, delivery("run"), message("cancel", "c" + draw.id)));
      yield* f.appliedAnswer(stream(to), "run");
      const right = Script.childName(to.id, 1);
      yield* Effect.repeat(read(f.ledger, "inbox/" + right), { until: (rows) => rows.length > 0 });
      const worker = Option.getOrThrow(yield* f.registry.whereis(right));
      yield* f.appliedAnswer(
        stream({ id: worker.id!, name: right }),
        (yield* read(f.ledger, "inbox/" + right))[0]!.id,
      );
      yield* f.run(f.p.submit(to, delivery("stop"), { _tag: "@wake" }));
      yield* released(f, to);
      const done = picture(yield* ask(next(before.through)));
      expect(done._tag).toBe("finished");
      expect(done.steps.slice(1).map((s) => s.name)).toEqual([
        "left",
        "right",
        "sink",
        "audit",
        "worker",
      ]);
      expect(done.steps.slice(1).map((s) => s.owner)).toEqual([
        to.id,
        to.id,
        to.id,
        to.id,
        done.steps[4]!.id,
      ]);
      expect(done.steps[2]).toMatchObject({
        id: worker.id,
        worked: true,
        latest: expect.anything(),
      });
      expect(done.steps.map((s) => s.activity)).toEqual(Array(6).fill("ended"));
      expect(done.changes.filter((c) => c._tag === "work").map((c) => c.source)).toEqual([
        to.id,
        worker.id,
      ]);
      expect(JSON.stringify(done)).not.toContain("flow/");
      const nested = ProcessLedger.streamOf(Script.childName(to.id, 3));
      const facts = yield* read(f.ledger, nested);
      const claim = facts.find((r) => r.type === "starting")!;
      const original = Schema.decodeUnknownSync(Schema.JsonObject)(claim.body);
      const parent = Schema.decodeUnknownSync(Schema.JsonObject)(original.parent);
      const args = Schema.decodeUnknownSync(Schema.JsonObject)(original.args);
      for (const [index, patch] of [
        { parent: { ...parent, id: id() } },
        { parent: { ...parent, process: "wrong" } },
        { args: { ...args, source: "changed" } },
        { args: { ...args, interpreter: { registration: "/bin/other", version: f.plan.version } } },
      ].entries()) {
        const changed = facts.map((r) =>
          r === claim ? { ...r, body: { ...original, ...patch } } : r,
        );
        yield* Effect.flip(reader(f, prefix(nested, changed))(requests(to, "nested" + index).open));
      }
      for (const [slot, patch] of [
        [0, { room: "elsewhere" }],
        [1, { version: f.plan.version }],
        [2, { program: "other" }],
        [3, { place: "elsewhere" }],
      ] as const) {
        const name = ProcessLedger.streamOf(Script.childName(to.id, slot));
        const history = yield* read(f.ledger, name);
        const changed = history.map((r) =>
          r.type === "starting"
            ? { ...r, body: { ...Schema.decodeUnknownSync(Schema.JsonObject)(r.body), ...patch } }
            : r,
        );
        yield* Effect.flip(reader(f, prefix(name, changed))(requests(to, "bad" + slot).open));
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "J5 lost access removes the whole branch even on retry and regrant",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw, [review], undefined, true);
      const ask = reader(f);
      const { open, next } = requests(f.to);
      const first = picture(yield* ask(open));
      expect(first.steps).toHaveLength(6);
      const secret = (yield* (yield* f.browser()).open("/packs/sample/private")).read.room;
      yield* f.publish(0, "one", "c" + draw.word);
      yield* tick;
      yield* f.received(0, 1);
      const saved = picture(yield* ask(next(first.through)));
      expect(
        saved.changes.some((c) => c._tag === "route" && c.destination === f.children[3]!.id),
      ).toBe(true);
      yield* f.change({ _tag: "restricted", room: secret });
      yield* f.setup(secret);
      if (draw.order) yield* f.grant(secret, "reader");
      const retry = picture(yield* ask(next(first.through)));
      expect(retry.steps.map((s) => s.id)).toEqual(first.steps.slice(0, 4).map((s) => s.id));
      expect(retry.changes.map((c) => c._tag)).toEqual(["work", "event"]);
      expect(JSON.stringify(retry)).not.toContain(f.children[3]!.id);
      if (!draw.order) yield* f.grant(secret, "reader");
      const fresh = picture(yield* ask(next(saved.through)));
      expect(fresh.steps).toHaveLength(6);
      expect(fresh.changes).toEqual([]);
      const room = (yield* (yield* f.browser()).open("/packs/sample")).read.room;
      yield* f.change({ _tag: "restricted", room });
      yield* f.setup(room);
      yield* f.grant(room, "reader");
      expect(yield* ask(next(fresh.through))).toMatchObject({ _tag: "ended", reason: "access" });
      expect(yield* ask(open)).toMatchObject({ _tag: "ended", reason: "access" });
    }).pipe(Effect.scoped),
  depth,
);

const input = Schema.Struct({
  record: Schema.Struct({ msg: Schema.TaggedStruct("input", { id: Program.DeliveryId }) }),
});
it.effect.prop(
  "J6 only the proven journaled input counts, even before a refusal",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw, [send]);
      const ask = reader(f);
      const to = f.children[0]!;
      const journal = stream(to);
      const key = "one" + draw.id;
      const before = picture(yield* ask(requests(f.to).open));
      expect(before.steps.every((s) => !s.worked)).toBe(true);
      const successRow = yield* f.publish(0, key, "value");
      const history = yield* read(f.ledger, journal);
      const i = history.findIndex((r) => Schema.is(input)(r.body) && r.body.record.msg.id === key);
      expect(i).toBeGreaterThan(0);
      const check = (rows: readonly Entry[], key: string) =>
        reader(
          f,
          prefix(journal, rows),
        )(requests(f.to, key).open).pipe(Effect.map((r) => picture(r).steps[1]!));
      expect(yield* check(history.slice(0, i), "queued")).toMatchObject({
        worked: false,
        activity: "idle",
      });
      expect(yield* check(history.slice(0, i + 1), "taken")).toMatchObject({
        worked: true,
        activity: "working",
      });
      const refusal = history.slice(0, successRow.revision).map((r) => {
        if (!Schema.is(success)(r.body)) return r;
        const { record } = r.body;
        const { value: _value, ...msg } = record.msg;
        return {
          ...r,
          body: {
            ...Schema.decodeUnknownSync(Schema.JsonObject)(r.body),
            record: { ...record, msg: { ...msg, _tag: "step_err", error: { _tag: "dropped" } } },
          },
        };
      });
      expect(yield* check(refusal, "refused")).toMatchObject({ worked: true, activity: "idle" });
      expect(yield* check(history, "done")).toMatchObject({ worked: true, activity: "idle" });
      const name = "inbox/" + to.name;
      const mail = yield* read(f.ledger, name);
      const row = mail[0]!;
      const body = Schema.decodeUnknownSync(ProcessLedger.Addressed)(row.body);
      for (const [j, patch] of [
        { body: { ...body, send: { ...body.send, issuer: id() } } },
        { body: { ...body, send: { ...body.send, local: delivery("other") } } },
        { body: { ...body, to: { ...body.to, name: Process.Name.make("other") } } },
        { body: { ...body, message: message("reset", "other") } },
        { id: EntryId.make("other") },
        { metadata: {} },
      ].entries()) {
        yield* Effect.flip(
          reader(f, prefix(name, [{ ...row, ...patch }]))(requests(f.to, "mail" + j).open),
        );
      }
      for (const [j, change] of [
        { id: "unknown" },
        { inbox: 99 },
        { message: message("reset", "different") },
        { metadata: {} },
      ].entries()) {
        const modified = history.slice(0, i + 1).map((r) =>
          Schema.is(input)(r.body)
            ? {
                ...r,
                body: {
                  ...Schema.decodeUnknownSync(Schema.JsonObject)(r.body),
                  record: { ...r.body.record, msg: { ...r.body.record.msg, ...change } },
                },
              }
            : r,
        );
        const value = yield* Effect.result(check(modified, "wrong" + j));
        expect("success" in value && value.success.worked).toBe(false);
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "J7 equal events retain their own route and delivery stages",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw, [send + " max 1 per @right: fresh then -> spent"]);
      const ask = reader(f);
      const { open, next } = requests(f.to);
      const first = picture(yield* ask(open));
      const head = "c" + draw.word;
      yield* f.publish(0, "same", head, 2);
      yield* tick;
      yield* f.received(1);
      yield* f.submit("again");
      yield* f.ready("again");
      const batch = picture(yield* ask(next(first.through)));
      const events = batch.changes.filter(
        (c) => c._tag === "event" && c.source === f.children[0]!.id,
      );
      expect(events.map((e) => e.occurrence)).toHaveLength(2);
      expect(new Set(batch.changes.map((c) => c.occurrence)).size).toBe(batch.changes.length);
      const routes = batch.changes.filter((c) => c._tag === "route");
      expect(routes.filter((r) => r.cause === events[0]!.occurrence).map((r) => r.stage)).toEqual([
        "chosen",
        "accepted",
        "taken",
      ]);
      expect(routes.find((r) => r.cause === events[1]!.occurrence)).toMatchObject({
        branch: "otherwise",
        reason: "exhausted",
        stage: "chosen",
      });
      expect(batch.changes.filter((c) => c._tag === "work").map((c) => c.source)).toEqual([
        f.children[0]!.id,
        f.children[2]!.id,
      ]);
      expect(yield* ask(next(first.through))).toEqual(batch);
      expect(picture(yield* ask(next(batch.through))).changes).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "J8 only proven loss retires the affected follow",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw, [send]);
      const ask = reader(f);
      const { open, next } = requests(f.to);
      const first = picture(yield* ask(open));
      const pull = next(first.through);
      const journal = stream(f.children[0]!);
      const answer = yield* f.publish(0, "new", "value" + draw.word);
      const history = yield* read(f.ledger, journal);
      yield* Effect.flip(reader(f, pages, f.root, true)(pull));
      yield* Effect.flip(reader(f, prefix(journal, history.slice(0, answer.revision)))(pull));
      const saved = picture(yield* ask(pull));
      expect(saved.changes.map((c) => c._tag)).toEqual(["work", "event"]);
      yield* f.reopen;
      expect(yield* reader(f)(pull)).toEqual(saved);
      const lost = draw.order
        ? prefix(journal, history.slice(0, 1))
        : (tx: Transaction) => ({
            ...tx,
            read: (s: string, a: Revision) => {
              const page = tx.read(s, a);
              return {
                ...page,
                entries: page.entries.filter((e) => s !== journal || e.revision !== 2),
              };
            },
          });
      expect(yield* reader(f, lost)(next(saved.through))).toMatchObject({
        _tag: "ended",
        reason: "history",
      });
      expect(yield* ask(pull)).toMatchObject({ _tag: "ended", reason: "history" });
      expect(picture(yield* ask(requests(f.to, "fresh").open)).changes).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "J9 leave ends one follow and a final answer wins once",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw, [send, review, "stopped!"]);
      const ask = reader(f);
      const a = requests(f.to),
        b = requests(f.to, "next");
      const left = picture(yield* ask(a.open));
      const before = picture(yield* ask(b.open));
      expect(yield* ask(a.leave)).toMatchObject({ _tag: "ended", reason: "left" });
      expect(yield* ask(a.next(left.through))).toMatchObject({ _tag: "ended", reason: "left" });
      expect(yield* f.registry.whereis(f.to.name)).toMatchObject(
        Option.some(expect.objectContaining({ id: f.to.id })),
      );
      yield* f.publish(0, "first", "c" + draw.word);
      yield* f.submit("finish");
      yield* released(f, f.to);
      const last = ProcessLedger.streamOf(f.children[2]!.name);
      const history = yield* read(f.ledger, last);
      const slow = requests(f.to, "draining");
      const waiting = picture(
        yield* reader(
          f,
          prefix(
            last,
            history.slice(
              0,
              history.findIndex((r) => r.type === "exited"),
            ),
          ),
        )(slow.open),
      );
      expect(waiting._tag).toBe("opened");
      expect(picture(yield* ask(slow.next(waiting.through)))._tag).toBe("finished");
      const inbox = yield* f.inbox(2);
      const done = picture(yield* ask(b.next(before.through)));
      expect(done._tag).toBe("finished");
      expect(done.steps[0]!.ending).toEqual({ _tag: "ending", name: "stopped", data: {} });
      expect(done.changes.filter((c) => c.source === f.to.id && c._tag === "event")).toHaveLength(
        1,
      );
      expect(done.changes.some((c) => c._tag === "route" && c.stage === "skipped")).toBe(true);
      expect(yield* ask(b.next(before.through))).toEqual(done);
      expect(picture(yield* ask(b.next(done.through))).changes).toEqual([]);
      expect(picture(yield* ask(requests(f.to, "late").open))).toMatchObject({
        _tag: "finished",
        changes: [],
      });
      expect(yield* f.inbox(2)).toEqual(inbox);
      expect(f.reviews).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "J5 a branch revoked during capture is absent at release",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const slot = draw.word % 4;
      const f = yield* setup(draw, [review], undefined, slot);
      const secret = (yield* (yield* f.browser()).open("/packs/sample/private")).read.room;
      const q = requests(f.to);
      const first = picture(yield* reader(f)(q.open));
      expect(first.steps[slot + 1]?.name).toBe("audit");
      yield* f.publish(slot === 0 ? 1 : 0, "new", "c" + draw.word);
      const revoke = Effect.gen(function* () {
        yield* f.change({ _tag: "restricted", room: secret });
        yield* f.setup(secret);
      });
      const ask = reader(f, pages, f.root, false, revoke);
      const batch = picture(yield* ask(q.next(first.through)));
      expect(batch.steps.slice(1).map((s) => s.name)).toEqual(["left", "right", "sink"]);
      expect(batch.changes.map((c) => c._tag)).toEqual(["work", "event"]);
      expect(JSON.stringify(batch)).not.toContain(f.children[slot]!.id);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "J6 a collision takes the addressed entry under its actual id",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw, [send]);
      const to = f.children[draw.order ? 0 : 1]!;
      const key = "same" + draw.id;
      yield* f.runner.append("inbox/" + to.name, EntryId.make(key), {
        type: "message",
        body: message("reset", "earlier"),
      });
      yield* f.appliedAnswer(stream(to), key);
      const ask = reader(f),
        q = requests(f.to);
      const first = picture(yield* ask(q.open));
      expect(first.steps.find((s) => s.id === to.id)?.worked).toBe(false);
      const result = yield* f.run(f.p.submit(to, delivery(key), message("report", "work")));
      if (result._tag !== "accepted") return yield* Effect.die(result);
      expect(result.entry).not.toBe(key);
      yield* f.appliedAnswer(stream(to), result.entry);
      const batch = picture(yield* ask(q.next(first.through)));
      expect(batch.changes.filter((c) => c._tag === "work").map((c) => c.source)).toEqual([to.id]);
    }).pipe(Effect.scoped),
  depth,
);

const omit =
  (row: Entry) =>
  (tx: Transaction): Transaction => ({
    ...tx,
    get: (s, id) => (s === row.stream && id === row.id ? Option.none() : tx.get(s, id)),
    read: (s, a) => {
      const page = tx.read(s, a);
      return { ...page, entries: page.entries.filter((e) => e.position !== row.position) };
    },
  });

it.effect.prop(
  "J8 unrelated send gaps leave an idle job at the same position",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw, [send]);
      const ask = reader(f);
      const q = requests(yield* delayed(f, "idle"));
      const first = picture(yield* ask(q.open));
      yield* f.publish(0, "second", "v");
      yield* f.publish(1, "third", "w");
      const other = reader(f, omit((yield* read(f.ledger)).at(-2)!));
      expect(yield* other(q.next(first.through))).toMatchObject({
        _tag: "updated",
        through: first.through,
        changes: [],
      });
    }).pipe(Effect.scoped),
  depth,
);

for (const missing of ["last journal row", "addressed decision"] as const)
  it.effect.prop(
    "J8 proven loss of the " + missing + " retires this follow",
    draws,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* setup(draw, [send]);
        const ask = reader(f),
          q = requests(f.to);
        yield* f.publish(0, "one", "value");
        const first = picture(yield* ask(q.open));
        const name = missing === "last journal row" ? stream(f.children[0]!) : "os/sends";
        const lost = (yield* read(f.ledger, name)).at(-1)!;
        const pull = q.next(first.through);
        const ended = { _tag: "ended", reason: "history" };
        expect(yield* reader(f, omit(lost))(draw.order ? pull : q.open)).toMatchObject(ended);
        yield* f.publish(1, "two", "still here");
        expect(yield* ask(pull)).toMatchObject(ended);
        expect(yield* ask(q.open)).toMatchObject(ended);
      }).pipe(Effect.scoped),
    depth,
  );

it.effect.prop(
  "J8 quiet polls keep their token until even a quiet record advances it",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw, [send]);
      let writes = 0;
      const ask = reader(f, (tx) => ({
        ...tx,
        append: (s, id, e) => {
          if (s.startsWith("os/follows/")) writes++;
          return tx.append(s, id, e);
        },
      }));
      const q = requests(f.to);
      const first = picture(yield* ask(q.open));
      for (let i = 0; i < 2 + (draw.word % 3); i++) {
        expect(yield* ask(q.next(first.through))).toMatchObject({
          _tag: "updated",
          through: first.through,
          changes: [],
        });
      }
      expect(writes).toBe(1);
      yield* f.submit("quiet");
      yield* f.ready("quiet");
      const batch = picture(yield* ask(q.next(first.through)));
      expect(batch.changes).toEqual([]);
      expect(batch.through).not.toBe(first.through);
      expect(writes).toBe(2);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "J9 leaving while a reply is being prepared wins before release",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw, [send]);
      const ask = reader(f),
        q = requests(f.to);
      const first = picture(yield* ask(q.open));
      yield* f.publish(0, "later", "head");
      const race = reader(f, pages, f.root, false, Effect.asVoid(ask(q.leave)));
      expect(yield* race(draw.order ? q.open : q.next(first.through))).toMatchObject({
        _tag: "ended",
        reason: "left",
      });
      expect(yield* ask(q.open)).toMatchObject({ _tag: "ended", reason: "left" });
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "J8 a finished follow requires its own prefix and no rows from a replacement",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw, [send, review, "stopped!"]);
      const ask = reader(f);
      const early = requests(f.to, "early");
      const first = yield* ask(early.open);
      const journal = (yield* f.rows).length;
      yield* f.publish(0, "first", "c" + draw.word);
      yield* f.submit("finish");
      yield* released(f, f.to);
      const q = requests(f.to);
      const done = picture(yield* ask(q.open));
      expect(done._tag).toBe("finished");
      const inbox = "inbox/" + f.to.name;
      const facts = ProcessLedger.streamOf(f.to.name);
      const original = yield* read(f.ledger, inbox);
      const claimed = (yield* read(f.ledger, facts)).length;
      const replacement = yield* delayed(f, "replacement", f.to.name);
      expect(replacement.id).not.toBe(f.to.id);
      for (const key of ["new", "again"]) {
        yield* f.run(f.p.submit(replacement, delivery(key), { _tag: "@wake" }));
        yield* f.appliedAnswer(stream(replacement), key);
      }
      const later = (yield* read(f.ledger, inbox))[original.length]!;
      const replay = reader(f, omit(later));
      expect(yield* replay(q.open)).toEqual(done);
      expect(yield* replay(q.next(done.through))).toEqual(done);
      expect(yield* reader(f, omit((yield* read(f.ledger, facts))[claimed]!))(q.open)).toEqual(
        done,
      );
      expect(yield* reader(f, omit((yield* f.rows)[journal]!))(early.open)).toEqual(first);
      const inside = draw.order ? original[0]! : original.at(-1)!;
      expect(yield* reader(f, omit(inside))(q.open)).toMatchObject({
        _tag: "ended",
        reason: "history",
      });
      expect(yield* ask(q.open)).toMatchObject({ _tag: "ended", reason: "history" });
    }).pipe(Effect.scoped),
  depth,
);

const under = (...words: string[]) => words.join("-").replaceAll(" ", "-");
const answer = <E extends { readonly reason: string }>(
  result: Result.Result<typeof Program.FollowReply.Type, E>,
) =>
  Result.isFailure(result)
    ? result.failure.reason
    : result.success._tag === "ended"
      ? "ended " + result.success.reason
      : result.success._tag;

it.effect.prop(
  "J10 access to a program's folder is checked before its version is looked up",
  draws,
  (draw) =>
    Effect.gen(function* () {
      for (const ended of [false, true]) {
        const f = yield* direct(draw);
        if (ended) yield* f.end;
        const ask = Effect.fnUntraced(function* (
          request: (build: string) => typeof Program.FollowRequest.Type,
        ) {
          const answers: string[] = [];
          for (const [build, rooms] of Object.entries(f.builds)) {
            const guest = yield* f.as(f.guest, rooms);
            answers.push(answer(yield* Effect.result(guest.follow(request(build)))));
          }
          return answers.join(" ");
        });
        const all = (word: string) => Object.keys(f.builds).fill(word).join(" ");
        expect(yield* ask((build) => requests(f.to, under("without", build)).open)).toBe(
          all("denied"),
        );
        yield* f.grant("vault", "reader");
        const good = ended ? "finished" : "opened";
        // With access, a version that is not installed is unavailable.
        expect(yield* ask((build) => requests(f.to, under("open", build)).open)).toBe(
          [good, "unavailable", "unavailable", "unavailable", good].join(" "),
        );
        const installed = yield* f.as(f.guest, f.builds.installed!);
        const tokens = new Map<string, Program.DeliveryId>();
        for (const how of ["lost", "restored"])
          for (const build of Object.keys(f.builds)) {
            const key = under(how, build);
            const first = picture(yield* installed.follow(requests(f.to, key).open));
            tokens.set(key, first.through);
          }
        yield* f.grant("vault", "reader", f.them, "Delete");
        for (const how of ["lost", "restored"]) {
          if (how === "restored") yield* f.grant("vault", "reader");
          const next = (build: string) => {
            const key = under(how, build);
            return requests(f.to, key).next(tokens.get(key)!);
          };
          expect(yield* ask(next), how).toBe(all("ended access"));
          expect(yield* ask(next), how).toBe(all("ended access"));
        }
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "J10 access to a script's folder is checked from its saved launch",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw, [send, review, "stopped!"]);
      const { open, next } = requests(f.to);
      const missing = reader(f, undefined, undefined, true);
      const { through } = picture(yield* reader(f)(open));
      expect((yield* Effect.flip(missing(requests(f.to, "permitted").open))).reason).toBe(
        "unavailable",
      );
      if (draw.order) {
        yield* f.publish(0, "last", "c" + draw.word);
        yield* f.submit("finish");
        yield* released(f, f.to);
      }
      const room = (yield* (yield* f.browser()).open("/packs/sample")).read.room;
      yield* f.change({ _tag: "restricted", room });
      yield* f.setup(room);
      for (const ask of [reader(f), missing])
        expect((yield* Effect.flip(ask(requests(f.to, "without").open))).reason).toBe("denied");
      expect(yield* missing(next(through))).toMatchObject({ _tag: "ended", reason: "access" });
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "J10 a follow checks access before it says anything about a job's record",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw, [send]);
      const { open, next } = requests(f.to);
      const { through } = picture(yield* reader(f)(open));
      const facts = ProcessLedger.streamOf(f.to.name);
      const short = reader(f, prefix(facts, (yield* read(f.ledger, facts)).slice(0, 1)));
      const room = (yield* (yield* f.browser()).open("/packs/sample")).read.room;
      yield* f.change({ _tag: "restricted", room });
      expect(yield* short(next(through))).toMatchObject({ _tag: "ended", reason: "access" });
      // The same for a hole that was told, and saved, while access held.
      const told = requests(f.to, "told");
      yield* f.setup(room);
      yield* f.grant(room, "reader");
      const second = picture(yield* reader(f)(told.open));
      for (const request of [told.next(second.through), told.open])
        expect(yield* short(request)).toMatchObject({ _tag: "ended", reason: "history" });
      yield* f.grant(room, "reader", f.them, "Delete");
      for (const request of [told.open, told.next(second.through)])
        expect(yield* short(request)).toMatchObject({ _tag: "ended", reason: "access" });
    }).pipe(Effect.scoped),
  depth,
);

for (const mode of endings)
  it.effect.prop(
    "J9 a follow read at any moment hears each end once and finishes after the last: " + mode,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* setup(draw, [send]);
        const { lives, before, cuts } = yield* ended(f, mode);
        for (const cut of cuts) {
          const q = requests(f.to, "cut" + cut);
          const first = picture(yield* reader(f, at(before))(q.open));
          const during = picture(yield* reader(f, at(cut))(q.next(first.through)));
          const last = picture(yield* reader(f)(q.next(during.through)));
          const heard = [during, last].flatMap(({ changes }) =>
            changes.flatMap((c) => (c._tag === "event" ? [c.source] : [])),
          );
          expect({
            cut,
            tag: during._tag,
            steps: during.steps.map((step) => [step.id, step.activity]),
            last: last._tag,
            heard: lives.map(({ id }) => heard.filter((source) => source === id).length),
          }).toEqual({
            cut,
            tag: lives.every(({ done }) => done <= cut) ? "finished" : "updated",
            steps: lives.map(({ id, exited, told }) => [
              id,
              told <= cut ? "ended" : exited <= cut ? "working" : "idle",
            ]),
            last: "finished",
            heard: lives.map(() => 1),
          });
        }
      }).pipe(Effect.scoped),
    depth,
  );

it.effect.prop(
  "J9 a room's flow held after its last restart is not working, and no follow of it closes in silence",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const program = Program.supervise(
        Program.make("/bin/flow").pipe(
          Program.inputs(Input, function* (input) {
            if (Input.guards.start(input) && input.alias === "trip")
              return yield* Effect.die("receiver failed");
            yield* decide(input);
          }),
        ),
        { restart: Schedule.recurs(1) },
      );
      const f = yield* roomFlow(draw, Effect.void, { version: version(7), program });
      const host = yield* f.memory();
      const line = yield* host.prompt();
      yield* line.line(f.first);
      yield* decisions(f.ledger, 1);
      const worker = (yield* host.rooms.local(f.room, "after"))!.to;
      const [receipt] = yield* host.run(host.p.find());
      const shared = receipt!.to;
      const asked = (to: { name: typeof worker.name; id?: typeof worker.id }, key: string) =>
        requests({ name: to.name, id: to.id! }, key);
      const until = (name: typeof worker.name, type: string) =>
        Effect.repeat(read(f.ledger, ProcessLedger.streamOf(name)), {
          until: (rows) => rows.some((row) => row.type === type),
        });
      const reading = (cut: number) => {
        const { follow } = commands(
          wrap(host.runner, at(cut)),
          { project: f.project, place: f.computer },
          f.chain,
          host.rooms.programs,
          f.root,
          undefined,
          host.rooms,
        );
        return (request: typeof Program.FollowRequest.Type) =>
          Effect.map(host.run(follow(request)), picture);
      };
      yield* line.line(f.line(draw.word, "trip"));
      const spent = yield* until(shared.name, "ended");
      const [before, held] = [spent.findLast((row) => row.type === "started")!, spent.at(-1)!];
      expect(held.type).toBe("ended");
      const q = asked(shared, "held");
      const first = yield* reading(before.position)(q.open);
      expect(first.steps).toMatchObject([{ id: shared.id }]);
      const now = yield* reading(held.position)(q.next(first.through));
      // It runs nothing and may come back. Its follow stays open until a stop has released it.
      const heard = (view: typeof now) =>
        view.changes.filter((c) => c._tag === "event" && c.source === shared.id).length;
      expect([now._tag, now.steps[0]!.activity, heard(now)]).toEqual(["updated", "idle", 0]);
      // A process with no steps has answered for good before it exits. Only its exit ends the follow.
      yield* line.line("@after verify");
      const exited = (yield* until(worker.name, "exited")).find((row) => row.type === "exited")!;
      const log = yield* read(f.ledger, stream({ name: worker.name, id: worker.id! }));
      const applied = log.findLast((row) => row.type === "applied")!;
      for (const cut of [applied.position, exited.position])
        expect(yield* reading(cut)(asked(worker, "worker" + cut).open)).toMatchObject({
          _tag: cut === applied.position ? "opened" : "finished",
          steps: [{ activity: "ended", ending: { _tag: "ending", name: "done" } }],
        });
      // Its stop lets go of it. Until then nothing says that it ended.
      yield* host.registry.terminateChild(shared.name, {
        root: f.root,
        id: "stop",
        caller: { name: "root", pid: Process.Pid.make(id()) },
      });
      const gone = yield* until(shared.name, "released");
      const { position: released } = gone.find((row) => row.type === "released")!;
      const during = yield* reading(released - 1)(q.next(now.through));
      expect([during._tag, heard(during)]).toEqual(["updated", 0]);
      const over = yield* reading(released)(q.next(during.through));
      expect([over._tag, over.steps[0]!.activity, heard(over)]).toEqual(["finished", "ended", 1]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "J9 a follow hears its job's end after a late release of the name's earlier job",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const program = Program.make("worker");
      const f = yield* lab(draw, [program]);
      const start = Effect.fnUntraced(function* () {
        const job = yield* f.start("public", "worker", version(1));
        yield* f.runner.append(stream(job.to), EntryId.make("opened:1"), {
          type: "opened",
          body: { record: { _tag: "opened", count: 1, id: "first" } },
        });
        return job;
      });
      const old = yield* start();
      yield* f.fact({ _tag: "taken_over", pid: old.pid });
      const job = yield* start();
      const { follow } = commands(
        f.runner,
        { project: f.project, place: f.computer },
        [f.guest],
        [program],
        f.root,
        undefined,
        undefined,
        installation([program], new Map([[program, version(1)]])).executable,
      );
      const ask = (request: typeof Program.FollowRequest.Type) =>
        Effect.map(f.run(follow(request)), picture);
      const q = requests(job.to);
      const first = yield* ask(q.open);
      yield* f.fact({ _tag: "released", process: f.name, id: old.to.id });
      const later = yield* ask(q.next(first.through));
      expect(later).toMatchObject({ _tag: "updated", steps: [{ activity: "idle" }], changes: [] });
      const reason = { _tag: "normal" };
      yield* f.fact({ _tag: "exited", pid: job.pid, reason });
      expect(yield* ask(q.next(later.through))).toMatchObject({
        _tag: "finished",
        steps: [{ activity: "ended" }],
        changes: [{ _tag: "event", source: job.to.id, event: { _tag: "ended", reason } }],
      });
    }).pipe(Effect.scoped),
  depth,
);

// B16. Plant: compare every send with the script's own steps, and the whole job cannot be followed.
it.effect.prop(
  "B16 property: a follow of a script with a line on a borrowed process shows the script's own steps, and says nothing of the process, its room or its words",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw, {
        mixed: `from ./tickets use relay, sync_log
use @provider
relay as r
sync_log as log
@r: passed -> @log.confirm
@r: passed -> @provider.synced
@provider: synced -> @log.record_failure`,
      });
      const there = "there" + draw.id;
      yield* f.add("public", there, there, "own");
      yield* f.grant(there, "user", f.them);
      const provider = yield* f.serve("board", "provider", there);
      const job = yield* f.start("mixed with { provider: @board } as job", { board: provider });
      const [r, log] = [yield* f.child(job.id, 0), yield* f.child(job.id, 1)];
      const { follow } = yield* f.as(f.guest);
      const { open, next } = requests(job);
      const first = picture(yield* follow(open));
      expect(first.steps.map((step) => step.id)).toEqual([job.id, r.id, log.id]);
      yield* f.tell(r, "pass", 1);
      yield* f.still;
      expect(yield* f.inbox(log, job)).toEqual([
        ["confirm", 1],
        ["record_failure", 1],
      ]);
      const now = picture(yield* follow(next(first.through)));
      const routes = now.changes.filter((change) => change._tag === "route");
      expect(routes.length).toBeGreaterThan(0);
      for (const route of routes)
        expect(route).toMatchObject({ source: r.id, destination: log.id });
      const words = JSON.stringify([first, now]);
      for (const hidden of [provider.to.id, "board", there]) expect(words).not.toContain(hidden);
    }).pipe(Effect.scoped),
  { ...depth, timeout: 240_000 },
);

/** What a job's turn acted on, wherever one of its saved rows says so. */
const Acted = Schema.StructWithRest(
  Schema.Struct({ _tag: Schema.Literal("event"), source: Process.Id, turn: Schema.String }),
  [Schema.JsonObject],
);
/** Every value in a saved row, with the ones that `change` answers in place of what stood there. */
const altered = (
  value: Schema.Json,
  change: (value: Schema.Json) => Schema.Json | undefined,
): Schema.Json =>
  change(value) ??
  (Array.isArray(value)
    ? value.map((item: Schema.Json) => altered(item, change))
    : Schema.is(Schema.JsonObject)(value)
      ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, altered(item, change)]))
      : value);

// Plants: take a word from any step of the picture; or from none that the script did not start itself.
it.effect.prop(
  "J7 property: a job may have acted on a word of the step its caller lent it, and a record that says it acted on a word of a step it was not given is refused",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const [given, other] = draw.order ? ["one", "two"] : ["two", "one"];
      const f = yield* world(draw, {
        inner: `from ./tickets use sync_log
use @a
sync_log as log
@a: pending -> @log.confirm`,
        outer: `from . use inner
from ./tickets use pending_updates
pending_updates as one
pending_updates as two
inner with { a: @${given} } as i
@one: pending -> pending
@two: pending -> pending`,
      });
      const job = yield* f.start("outer as job", {});
      const steps = { one: yield* f.child(job.id, 0), two: yield* f.child(job.id, 1) };
      const inner = yield* f.child(job.id, 2);
      const log = yield* f.child(inner.id, 0);
      yield* f.tell(steps[given as "one"], "look", 1);
      yield* f.tell(steps[other as "one"], "look", 2);
      yield* f.still;
      expect(yield* f.inbox(log, inner)).toEqual([["confirm", 1]]);
      const acted = Effect.fnUntraced(function* (to: typeof job, on: typeof job) {
        const found: (typeof Acted.Type)[] = [];
        for (const { body } of yield* read(f.ledger, stream(to)))
          altered(body, (value) => {
            if (Schema.is(Acted)(value) && value.source === on.id) found.push(value);
            return undefined;
          });
        return found[0]!;
      });
      const mine = yield* acted(inner, steps[given as "one"]);
      const word = yield* acted(job, steps[other as "one"]);
      const forge = (entry: Entry): Entry =>
        entry.stream === stream(inner)
          ? {
              ...entry,
              body: altered(entry.body, (value) => (Equal.equals(value, mine) ? word : undefined)),
            }
          : entry;
      const follow = Effect.fnUntraced(function* (change: (entry: Entry) => Entry, key: string) {
        const person = yield* f.as(f.guest, (tx) => ({
          ...tx,
          get: (name, entry) => Option.map(tx.get(name, entry), change),
          read: (...of) => {
            const page = tx.read(...of);
            return { ...page, entries: page.entries.map(change) };
          },
        }));
        return yield* person.follow(requests(job, key).open);
      });
      const seen = picture(yield* follow((entry) => entry, "true"));
      expect(seen.steps.map((step) => step.id)).toContain(log.id);
      expect(yield* Effect.flip(follow(forge, "forged"))).toMatchObject({ reason: "unavailable" });
    }).pipe(Effect.scoped),
  { ...depth, timeout: 240_000 },
);
