import { expect, it } from "@effect/vitest";
import { Position } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Option, Schema } from "effect";
import { TestClock } from "effect/testing";

import { delivery } from "./node.test-support.ts";
import { mailOf } from "./RoomFlow.test-support.ts";
import {
  message,
  review,
  saves,
  send,
  setup,
  stream,
  success,
  unapplied,
} from "./ScriptOrder.test-support.ts";
import { read } from "./Send.test-support.ts";
import { still } from "./Still.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

const choices = (rows: Parameters<typeof saves>[0]) =>
  saves(rows).flatMap(({ state }) => (state.choice ? [state.choice] : []));
const tick = TestClock.adjust(
  Schema.decodeUnknownSync(ProcessLedger.Settings)(ProcessLedger.defaults).recheck,
);
it.effect.prop(
  "O1 one choice per saved occurrence survives a partial answer and reversed wakes",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw, [send]);
      const value = "c" + draw.word;
      const source = draw.order ? 1 : 0;
      yield* TestClock.setTime(5);
      const first = yield* f.publish(0, "first", value, 2);
      yield* f.publish(0, "first", value, 2);
      yield* TestClock.setTime(1);
      const other = yield* f.publish(1, "second", value + "x");
      const last = yield* f.publish(source, "third", value);
      f.controls.dispatch = 0;
      yield* f.submit("third-wake");
      yield* f.paused;
      const start = yield* f.rows;
      expect(
        start.filter(
          ({ body }) => Schema.is(success)(body) && body.record.msg.cmd.id === "third-wake",
        )[0]?.body,
      ).toMatchObject({
        record: { msg: { value: { writes: { script: { actions: [expect.anything()] } } } } },
      });
      expect(choices(start)).toHaveLength(1);
      yield* f.reopen;
      for (const key of ["second-wake", "first-wake", "first-wake"]) yield* f.submit(key);
      yield* f.ready("first-wake");
      yield* f.received(4);
      expect(f.ordinary).toEqual([value, value, value + "x", value]);
      const result = choices(yield* f.rows);
      expect(result.map((c) => c.trigger)).toMatchObject(
        [first, first, other, last].map(({ position, revision }, i) => ({
          position,
          revision,
          index: i === 1 ? 1 : 0,
          turn: ["first", "first", "second", "third"][i],
        })),
      );
      expect(new Set(result.flatMap((c) => c.sends.map((s) => s.local))).size).toBe(4);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "O2 an ending publishes last and leaves both mapped sends and skipped reviews",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const lines = [send, review, "noticed { commit: head }", send, "stopped!"];
      const f = yield* setup(draw, draw.order ? lines : lines.toReversed());
      const value = "c" + draw.word;
      const chain = [f.guest, f.host, yield* f.summon] as const;
      const sender = yield* f.install(chain);
      yield* sender.run(
        sender.p.submit(f.children[0]!, delivery("pass"), {
          _tag: "report",
          data: { head: value, count: 1 },
        }),
      );
      const child = stream(f.children[0]!);
      yield* f.appliedAnswer(child, "pass");
      yield* f.submit("finish");
      const rows = yield* f.ready("finish");
      const answer = saves(rows).at(-1)!;
      expect(answer.value.events).toMatchObject([
        {
          event: { _tag: "event", name: "noticed", data: { commit: value } },
          metadata: { identity: { senders: chain } },
        },
        {
          event: { _tag: "ending", name: "stopped", data: {} },
          metadata: { identity: { senders: chain } },
        },
      ]);
      const choice = answer.state.choice!;
      expect(choice.sends).toHaveLength(3);
      expect(choice.skipped).toEqual([choice.sends[1]!.local]);
      yield* Effect.repeat(read(f.ledger, ProcessLedger.streamOf(f.to.name)), {
        until: (rows) => rows.some((r) => r.type === "released"),
      });
      const mail = yield* f.inbox(2);
      expect(mail.map((r) => r.metadata.identity)).toEqual(
        [0, 1].map(() => ({ _tag: "stamped", senders: chain })),
      );
      expect(mail.map(mailOf).map((m) => m.message)).toEqual(
        [0, 1].map(() => ({ _tag: "check", data: { commit: value } })),
      );
      expect(yield* f.inbox(3)).toHaveLength(1);
      expect(f.reviews).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "O3 only the confirmed command of the exact owner can bound a review",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw, [send]);
      const to = f.to;
      const step = delivery("quiet" + draw.word);
      yield* f.submit(step);
      const history = yield* f.ready(step);
      const answer = history.find(
        ({ body }) => Schema.is(success)(body) && body.record.msg.cmd.id === step,
      )!;
      const position = (
        name = to.name,
        id = to.id,
        key = step,
        cut = false,
        change: Schema.JsonObject = {},
      ) =>
        f.ledger
          .transaction((tx) => ({
            read: ProcessLedger.readStepPosition(
              {
                ...tx,
                read: (s, after) => {
                  const page = tx.read(s, after);
                  return {
                    ...page,
                    entries: page.entries
                      .filter((r) => !cut || r.position <= answer.position)
                      .map((row) => {
                        if (row.position !== answer.position || !Schema.is(success)(row.body))
                          return row;
                        const { record } = row.body;
                        return {
                          ...row,
                          body: {
                            ...Schema.decodeUnknownSync(Schema.JsonObject)(row.body),
                            record: {
                              ...record,
                              msg: { ...record.msg, cmd: { ...record.msg.cmd, ...change } },
                            },
                          },
                        };
                      }),
                  };
                },
              },
              name,
              id,
              key,
            ),
          }))
          .pipe(Effect.flatMap((s) => s.read));
      expect(yield* position()).toEqual(Option.some(answer.position));
      expect(yield* position(to.name, f.children[0]!.id)).toEqual(Option.none());
      expect(yield* position(f.children[0]!.name)).toEqual(Option.none());
      expect(yield* position(to.name, to.id, delivery("other"))).toEqual(Option.none());
      expect(yield* position(to.name, to.id, step, true)).toEqual(Option.none());
      for (const change of [{ id: "different" }, { metadata: {} }, { message: { _tag: "other" } }])
        expect(yield* position(to.name, to.id, step, false, change)).toEqual(Option.none());
      // One event sets the job's own timer for the next turn, and that turn spends it.
      yield* f.publish(1, "spend", "value", 1, "reset");
      yield* f.submit("spent");
      const spent = yield* Effect.repeat(f.rows, {
        until: (rows) => {
          const all = saves(rows);
          return all.some(({ state }) => state.timer) && !all.at(-1)!.state.timer;
        },
      });
      const timer = saves(spent).findLast(({ state }) => state.timer)!.state.timer!;
      yield* f.publish(0, "new", "value");
      for (const ref of [timer, Process.Ref.make(crypto.randomUUID())]) {
        yield* f.submit("fake" + ref, { _tag: "timeout", ref, at: "1970-01-01T00:00:00.000Z" });
      }
      yield* f.submit("named", { _tag: "timeout", data: { commit: "real" } });
      yield* f.ready("named");
      yield* f.received(1);
      expect(f.ordinary).toEqual(["real"]);
      expect(saves(yield* f.rows).at(-1)?.state.timer).toBeUndefined();
      yield* f.submit("route");
      yield* f.submit("idle");
      yield* f.ready("idle");
      const agent = yield* f.summon;
      const sender = yield* f.install([f.guest, f.host, agent]);
      yield* sender.run(
        sender.p.submit(f.children[0]!, delivery("revoked"), {
          _tag: "report",
          data: { head: "revoked", count: 1 },
        }),
      );
      yield* f.appliedAnswer(stream(f.children[0]!), "revoked");
      yield* f.leave(agent.id);
      yield* f.submit("blocked");
      const state = saves(yield* f.ready("blocked")).at(-1)!.state;
      expect(state.waiting).toMatchObject({ source: f.children[0]!.id });
      expect(state.actions).toEqual([]);
      expect(state.choice).toBeUndefined();
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "O4 interrupted final dispatch recovers both original receipts",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw, [send, "stopped!", send]);
      yield* f.publish(0, "push", "c" + draw.word);
      f.controls.dispatch = draw.order ? 1 : 0;
      yield* f.submit("route");
      yield* f.paused;
      const saved = saves(yield* f.rows).at(-1)!;
      expect(saved.applied).toBeGreaterThan(saved.position);
      const ids = saved.state.choice!.sends.map((s) => s.local);
      expect(ids).toHaveLength(2);
      const before = yield* f.inbox(2);
      expect(before).toHaveLength(draw.order ? 1 : 0);
      yield* f.reopen;
      yield* Effect.repeat(read(f.ledger, ProcessLedger.streamOf(f.to.name)), {
        until: (rows) => rows.some((r) => r.type === "released"),
      });
      const mail = yield* f.inbox(2);
      expect(mail.slice(0, before.length)).toEqual(before);
      expect(mail.map((r) => mailOf(r).send.local)).toEqual(ids);
      for (const row of mail) {
        expect(row.position).toBeGreaterThan(saved.applied!);
        expect(yield* f.run(f.p.lookup(mailOf(row).send))).toMatchObject({
          _tag: "accepted",
          position: row.position,
        });
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "O5 exhaustion survives reopen until the named source refills",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const limit = (draw.id % 3) + 1;
      const f = yield* setup(draw, [send + " max " + limit + " per @right: fresh then -> spent"]);
      const value = "c" + draw.word;
      yield* f.publish(0, "burst", value, limit + 1);
      yield* f.submit("route");
      yield* f.submit("settled");
      yield* f.ready("settled");
      expect(yield* f.inbox(2)).toHaveLength(limit);
      yield* f.reopen;
      yield* f.publish(0, "miss", value, 1, "reset");
      yield* f.publish(0, "spent", value);
      yield* f.publish(1, "match", value, 1, "reset");
      yield* f.publish(1, "match", value, 1, "reset");
      yield* f.publish(0, "again", value);
      yield* f.submit("again-wake");
      yield* f.submit("idle");
      const after = choices(yield* f.ready("idle"));
      expect(after.flatMap((c) => c.branches).filter((b) => b.line === 0)).toMatchObject([
        ...Array.from({ length: limit }, (_, i) => ({
          branch: "take",
          before: limit - i,
          after: limit - i - 1,
        })),
        { branch: "otherwise", before: 0, after: 0 },
        { branch: "otherwise", before: 0, after: 0 },
        { branch: "refill", before: 0, after: limit },
        { branch: "take", before: limit, after: limit - 1 },
      ]);
      expect(yield* f.inbox(2)).toHaveLength(limit + 1);
    }).pipe(Effect.scoped),
  depth,
);

for (const mode of ["before", "after", "notice", "forward", "early"] as const)
  it.effect.prop(
    "O6 each review waits only for its own saved prefix, " + mode,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* setup(draw, [send, review], mode === "notice" ? "notice" : undefined);
        const value = "c" + draw.word;
        const forwarded = mode === "forward";
        if (mode === "early") {
          yield* f.publish(1, "stop", value, 1, "cancel");
          yield* f.publish(0, "pass", value, 2);
          yield* f.submit("request");
          yield* Effect.repeat(read(f.ledger, ProcessLedger.streamOf(f.to.name)), {
            until: (rows) => rows.some((r) => r.type === "released"),
          });
          expect(choices(yield* f.rows).map((c) => c.trigger.turn)).toEqual(["stop"]);
          expect(yield* f.inbox(2)).toHaveLength(0);
          expect(f.reviews).toEqual([]);
          return;
        }
        if (!forwarded) yield* f.publish(0, "pass", value, 2);
        f.controls.awaitReview = mode === "after";
        f.controls.hold = mode === "after" ? "after" : "before";
        yield* f.submit(
          "request",
          forwarded ? { _tag: "request", data: { commit: value } } : { _tag: "@wake" },
        );
        yield* f.paused;
        const atCut = yield* f.rows;
        const request = atCut.find(
          ({ body }) => Schema.is(success)(body) && body.record.msg.cmd.id === "request",
        );
        expect(!!request).toBe(mode === "after");
        expect(yield* f.inbox(2)).toHaveLength(0);
        expect(yield* f.inbox(3)).toHaveLength(1);
        const canceled = yield* f.publish(1, "stop", value, 1, "cancel");
        f.controls.hold = "";
        yield* f.unblock;
        const rows = yield* f.ready("request");
        const choice = saves(rows).find((r) => r.step === "request")!;
        expect(choice.state.reviews).toHaveLength(1);
        expect(choice.applied).toBeGreaterThan(canceled.position);
        expect(choice.position < canceled.position).toBe(mode === "after");
        if (mode === "notice") {
          yield* f.received(0, 2);
          expect(f.reviews).toEqual([value, value]);
          return;
        }
        yield* Effect.repeat(read(f.ledger, ProcessLedger.streamOf(f.to.name)), {
          until: (rows) => rows.some((r) => r.type === "released"),
        });
        const releases = mode === "after" ? 1 : 0;
        const requests = choices(yield* f.rows);
        expect(requests.at(-1)?.skipped).toEqual(
          requests.slice(releases, -1).map((c) => c.sends.at(-1)!.local),
        );
        expect(yield* f.inbox(3)).toHaveLength(1 + releases);
        expect(f.reviews).toEqual(Array.from({ length: releases }, () => value));
      }).pipe(Effect.scoped),
    depth,
  );

for (const read of ["owner", "activation", "source"])
  it.effect.prop(
    "O7 a failed " +
      read +
      " read saves nothing in a look and a wait in a turn, and both retry without a wake",
    draws,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* setup(draw, [send]);
        const value = "c" + draw.word;
        yield* f.publish(0, "left", value);
        const skip = read === "source" ? 1 : 0;
        f.controls.outage.owner = f.to.id;
        f.controls.outage.read = read === "owner" ? "owner" : "authority";
        const before = yield* f.rows;
        f.controls.outage.skip = skip;
        yield* tick;
        yield* Effect.repeat(Effect.yieldNow, { until: () => f.controls.outage.skip === -1 });
        expect(yield* f.rows).toEqual(before);
        f.controls.outage.skip = skip;
        yield* f.submit("turn");
        yield* f.ready("turn");
        expect(f.controls.outage.skip).toBe(-1);
        const latest = saves(yield* f.rows).at(-1)!.state;
        expect(latest.waiting).toMatchObject({ reason: "unavailable" });
        expect(yield* f.inbox(2)).toHaveLength(0);
        yield* tick;
        yield* f.received(1);
        expect(f.ordinary).toEqual([value]);
        expect(choices(yield* f.rows)).toHaveLength(1);
      }).pipe(Effect.scoped),
    depth,
  );

it.effect.prop(
  "O7 one unavailable flow waits while another catches up without a wake",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw, [send]);
      const g = yield* f.launch("two");
      f.controls.missing = stream(f.children[1]!);
      yield* f.publish(0, "left", "c" + draw.id);
      yield* g.publish(0, "other", "c" + draw.word);
      yield* tick;
      yield* f.received(1);
      expect(f.ordinary).toEqual(["c" + draw.word]);
      expect(yield* f.inbox(2)).toHaveLength(0);
      yield* f.submit("turn");
      yield* f.ready("turn");
      expect(saves(yield* f.rows).at(-1)?.state.waiting).toMatchObject({
        source: f.children[1]!.id,
      });
      f.controls.missing = "";
      yield* f.reopen;
      yield* tick;
      yield* f.received(2);
      expect(f.ordinary).toEqual(["c" + draw.word, "c" + draw.id]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "O6 an exclusive bound counts every index and waits only for earlier pending publications",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw, [send]);
      const first = yield* f.publish(0, "one", "c" + draw.id, 2);
      const second = yield* f.publish(0, "two", "c" + draw.word);
      const child = f.children[0]!;
      const ref = {
        ...child,
        owner: f.to.id,
        version: f.plan.children[0]!.version,
        program: f.plan.children[0]!.program,
      };
      const readAt = (
        through: number,
        before?: number,
        change: Partial<Parameters<typeof ProcessLedger.publications>[1]> = {},
      ) =>
        f.ledger
          .transaction((tx) => ({
            read: ProcessLedger.publications(
              {
                ...tx,
                read: (s, after) => {
                  const page = tx.read(s, after);
                  return {
                    ...page,
                    entries: page.entries.filter(
                      (r) => s !== stream(child) || r.position <= through,
                    ),
                  };
                },
              },
              { ...ref, ...change },
              before === undefined ? undefined : Position.make(before),
            ),
          }))
          .pipe(Effect.flatMap((s) => s.read));
      expect(Option.isNone(yield* readAt(first.position, first.position + 1))).toBe(true);
      expect(Option.isNone(yield* readAt(second.position))).toBe(true);
      const early = yield* readAt(second.position, second.position);
      expect(Option.getOrUndefined(early)?.events.map((e) => [e.position, e.index])).toEqual([
        [first.position, 0],
        [first.position, 1],
      ]);
      expect(yield* readAt(second.position, first.position + 1)).toEqual(early);
      expect(Option.getOrThrow(yield* readAt(second.position, first.position)).events).toEqual([]);
      for (const change of [
        { owner: child.id },
        { id: f.to.id },
        { version: "wrong" },
        { program: Program.make("other") },
        { name: f.children[1]!.name },
      ])
        expect(yield* readAt(second.position, second.position, change)).toEqual(Option.none());
    }).pipe(Effect.scoped),
  depth,
);

// Plants: read the saved rows alone, with no second read up to an answer that is not applied yet; or look for that answer only after the last
// row that applies something.
for (const acts of [[], ["tool"], ["timer"], ["defer"], ["tool", "defer", "timer"]] as const)
  it.effect.prop(
    `O8 a quiet step whose answer was saved and never applied does not hold back the word of the other step (${acts.join(", ") || "words alone"})`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* setup(draw, [send]);
        const value = "c" + draw.word;
        const [quiet, loud] = draw.order ? [0, 1] : [1, 0];
        const child = f.children[quiet]!;
        const open = Effect.map(read(f.ledger, stream(child)), (rows) =>
          unapplied(rows).map(({ body }) => Schema.decodeUnknownSync(success)(body)),
        );
        yield* f.publish(quiet, "before", value, 0);
        expect(yield* open).toEqual([]);
        f.controls.unapplied = stream(child);
        expect(
          (yield* f.run(f.p.submit(child, delivery("lost"), message("report", value, 0, acts))))
            ._tag,
        ).toBe("accepted");
        yield* Effect.repeat(still, { until: () => f.controls.unapplied === "" });
        yield* still;
        const lost = yield* open;
        expect(lost.map(({ record }) => record.msg.cmd.id)).toEqual(["lost"]);
        yield* f.publish(loud, "word", value);
        for (let looks = 0; looks < 5; looks++) yield* Effect.andThen(tick, still);
        // Nothing has applied it since, so the script read past it.
        expect(yield* open).toEqual(lost);
        expect(f.ordinary).toEqual([value]);
      }).pipe(Effect.scoped),
    depth,
  );
