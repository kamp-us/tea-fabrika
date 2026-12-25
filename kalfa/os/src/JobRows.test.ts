import { expect, it } from "@effect/vitest";
import { type Entry, Ledger, Position, Revision, type Transaction } from "@kalfa/ledger";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Context, Effect, Option, Schema, Stream } from "effect";
import { TestClock } from "effect/testing";

import { bare } from "./Given.test-support.ts";
import { setup, spoken } from "./JobRows.test-support.ts";
import { delivery } from "./node.test-support.ts";
import { memoryContent } from "./PostContent.ts";
import { projectPosts } from "./Posts.ts";
import { builds, decisions, setup as jobs } from "./RoomFlow.test-support.ts";
import { type Rooms, shared, stepDecision } from "./RoomFlow.ts";
import { type JobQuery, JobReply } from "./RoutingLedger.ts";
import { review, send, stream } from "./ScriptOrder.test-support.ts";
import { id, read, wrap } from "./Send.test-support.ts";
import { digest, keyOf } from "./Send.ts";
import { depth, draws } from "./Tree.test-support.ts";
import { stamped } from "./Writers.ts";

/** What the place of each reply ends with for a reader who typed no line to a job. It is no job. */
const untyped = ({ root }: { readonly root: string }) => ({ target: root, after: "0" });

const settle = TestClock.adjust("10 seconds");
/** Move the clock until `done`. A job on a busy machine can start to wait for its next look after a single step. */
const until = <A, E, R>(done: Effect.Effect<A, E, R>) =>
  Effect.raceFirst(
    done,
    Effect.forever(Effect.andThen(settle, Effect.repeat(Effect.yieldNow, { times: 300 }))),
  );
const without =
  (name: string, drop: (row: { readonly revision: number; readonly body: unknown }) => boolean) =>
  (tx: Transaction): Transaction => ({
    ...tx,
    read: (stream, after, options) => {
      const page = tx.read(stream, after, options);
      return stream === name
        ? { ...page, entries: page.entries.filter((row) => !drop(row)) }
        : page;
    },
  });
/** The same stream as if one row had never been written, with no hole where it was. */
const never =
  (name: string, gone: number) =>
  (tx: Transaction): Transaction => ({
    ...tx,
    head: (stream) => {
      const head = tx.head(stream);
      // The row is never the last one, so the head keeps its position.
      return stream === name ? { ...head, revision: Revision.make(head.revision - 1) } : head;
    },
    read: (stream, after, options) => {
      if (stream !== name) return tx.read(stream, after, options);
      const entries: Entry[] = [];
      // The store answers in pages.
      for (let page = tx.read(stream, Revision.make(0)); ;) {
        entries.push(...page.entries);
        if (Option.isNone(page.next)) break;
        page = tx.read(stream, page.next.value);
      }
      const kept = entries
        .filter((row) => row.revision !== gone)
        .map((row, i) => ({ ...row, revision: Revision.make(i + 1) }));
      return { entries: kept.filter((row) => row.revision > (after ?? 0)), next: Option.none() };
    },
  });
const spoiled =
  (name: string, damage: Partial<Entry> = { body: "spoiled" }) =>
  (tx: Transaction): Transaction => ({
    ...tx,
    read: (stream, after, options) => {
      const page = tx.read(stream, after, options);
      return stream === name
        ? { ...page, entries: page.entries.map((row) => ({ ...row, ...damage })) }
        : page;
    },
  });
const missing =
  "Some of this job's steps are missing from the project's record. Later steps are not shown.";

it.effect.prop(
  "F2 two people read the same rows of interleaved jobs in their saved order",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw, [send]);
      const two = yield* f.launch("two");
      yield* f.save(f.to);
      yield* f.save(two.to, [f.host]);
      const jobs = draw.order ? [f, two] : [two, f];
      for (const [i, job] of [...jobs, ...jobs].entries())
        yield* job.publish(i % 2, "k" + i, "head" + draw.word, 1 + (draw.id % 2));
      yield* until(f.received(4 + 4 * (draw.id % 2)));
      const guest = yield* f.reader();
      const host = yield* f.reader([f.host]);
      const a = yield* guest.all();
      const b = yield* host.all();
      expect(a.rows).toEqual(b.rows);
      expect(spoken(a.rows)).toEqual(yield* f.said([...f.steps(f), ...f.steps(two)]));
      expect(a.rows.map((r) => r.position)).toEqual(
        a.rows.map((r) => r.position).toSorted((x, y) => x - y),
      );
      for (const job of [f, two])
        for (const label of ["left", "right", "sink"]) {
          const mine = a.rows.filter((r) => r.job.id === job.to.id && r.text.startsWith(label));
          expect(mine.filter((r) => r.text === label + ": running")).toHaveLength(
            mine.length ? 1 : 0,
          );
          if (mine.length) expect(mine[0]!.text).toBe(label + ": running");
        }
      expect(new Set(a.rows.map((r) => r.occurrence)).size).toBe(a.rows.length);
      expect(a.rows.find((r) => r.job.id === two.to.id)!.job).toEqual({
        id: two.to.id,
        name: two.to.name,
        starter: f.owner,
      });
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F3 a hidden job and a forged place change nothing in another person's answer",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw, [send]);
      const two = yield* f.launch("two");
      const hidden = yield* f.native("one");
      // Its place among the shown jobs is drawn: first, between or last.
      const order = [f.to, two.to];
      order.splice(draw.id % 3, 0, hidden);
      for (const job of order) yield* f.save(job, [draw.order ? f.host : f.guest]);
      const elsewhere = yield* f.native("two", "secret");
      yield* f.save(elsewhere, [f.host], "secret");
      yield* f.publish(0, "one", "a");
      const saved = yield* read(f.ledger, "os/steps");
      const row = saved.find(({ body }) => JSON.stringify(body).includes(hidden.id))!;
      const host = yield* f.reader([f.host]);
      expect((yield* host.all()).after!.jobs.map((j) => j.target)).toContain(hidden.id);
      const guest = yield* f.reader();
      const plain = yield* f.reader([f.guest], {
        alter: never("os/steps", row.revision),
      });
      const { follow } = guest;
      const ask = { history: true, follow } as const;
      const answer = yield* guest.ask(ask);
      expect(answer.rows.length).toBeGreaterThan(0);
      expect(yield* plain.ask(ask)).toEqual(answer);
      expect(JSON.stringify(answer)).not.toContain(hidden.id);
      expect(answer.after.jobs.map((j) => j.target)).toEqual([f.to.id, two.to.id, f.root]);
      expect(answer.after.jobs.at(-1)).toEqual(untyped(f));
      yield* two.publish(0, "two", "b");
      const next = yield* guest.ask({ follow, after: answer.after, history: true });
      expect(next.rows.length).toBeGreaterThan(0);
      for (const target of [hidden.id, elsewhere.id, id()])
        for (const after of [undefined, delivery("forged")]) {
          const forged = { target, ...(after ? { after } : {}) };
          const jobs = [...answer.after.jobs];
          jobs.splice(draw.word % 3, 0, forged);
          expect(
            yield* guest.ask({ ...ask, after: { ...answer.after, jobs } }),
            target === hidden.id ? "hidden" : target === elsewhere.id ? "elsewhere" : "never",
          ).toEqual(next);
        }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F3 a full reply treats every forged place the same, checked or not",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw, [send]);
      yield* f.grant("secret", "reader");
      const shown = yield* Effect.forEach(
        Array.from({ length: 9 }, (_, i) => i),
        (i) => f.native("n" + i),
      );
      for (const job of [...shown, f.to]) yield* f.save(job, [f.host]);
      const elsewhere = yield* f.native("away", "secret");
      yield* f.save(elsewhere, [f.host], "secret");
      const room = (yield* (yield* f.browser()).open("/packs/sample")).read.room;
      yield* f.change({ _tag: "restricted", room });
      const guest = yield* f.reader();
      const { through } = (yield* guest.all()).after!;
      const at = [0, 7, 8, 9][(draw.id + draw.word) % 4]!;
      for (const slot of [at, 9]) {
        const answers = [];
        for (const target of [f.to.id, elsewhere.id, id()]) {
          const jobs = shown.map((job) => ({ target: job.id }));
          jobs.splice(slot, 0, { target });
          const { follow } = yield* f.reader();
          const { after, ...rest } = yield* guest.ask({
            follow,
            history: true,
            after: { through, jobs },
          });
          answers.push({
            ...rest,
            jobs: after.jobs.map((job) => (job.target === target ? "forged" : job.target)),
          });
        }
        expect(answers[0]!.more).toBe(true);
        expect(answers[1]).toEqual(answers[0]);
        expect(answers[2]).toEqual(answers[0]);
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F3 a hidden step and its children leave no row, name or count",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const slot = draw.id % 4;
      const f = yield* setup(draw, [review], slot);
      const secret = (yield* (yield* f.browser()).open("/packs/sample/private")).read.room;
      yield* f.save(f.to);
      const left = slot === 0 ? 1 : 0;
      yield* f.publish(left, "one", "a" + draw.word);
      yield* until(f.received(0, 1));
      const host = yield* (yield* f.reader([f.host])).all();
      expect(host.rows.map((r) => r.text)).toContain("worker: running");
      yield* f.change({ _tag: "restricted", room: secret });
      const guest = yield* f.reader();
      const { rows, after } = yield* guest.all();
      expect(rows.map((r) => r.text)).toEqual(
        host.rows.map((r) => r.text).filter((text) => !/^(?:audit|worker):/u.test(text)),
      );
      expect(JSON.stringify({ rows, after })).not.toContain(f.children[slot]!.id);
    }).pipe(Effect.scoped),
  depth,
);
it.effect.prop(
  "F3 access lost after the steps were read releases none of them",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw, [send]);
      yield* f.save(f.to);
      yield* f.publish(0, "one", "a");
      const room = (yield* (yield* f.browser()).open("/packs/sample")).read.room;
      // The same reader sees the steps when nothing happens in between.
      expect((yield* (yield* f.reader()).all()).rows.length).toBeGreaterThan(0);
      let left = 0;
      const revoke = Effect.gen(function* () {
        yield* f.change({ _tag: "restricted", room });
        yield* f.setup(room);
        if (draw.order) yield* f.grant(room, "reader");
      });
      const guest = yield* f.reader([f.guest], {
        between: (seen) =>
          Effect.suspend(() =>
            seen.has(stream(f.children[0]!)) && left-- > 0 ? revoke : Effect.void,
          ),
      });
      // Access goes during the first request, or during a later one.
      let after: JobQuery["after"];
      if (draw.word % 2) {
        const first = yield* guest.ask();
        expect(first.rows.length).toBeGreaterThan(0);
        after = first.after;
        yield* f.publish(0, "two", "b");
      }
      left = 1;
      expect((yield* guest.ask({ history: true, ...(after ? { after } : {}) })).rows).toEqual([]);
      expect(left).toBeLessThan(1);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F3 a reader who lost a job learns nothing of a hole in it",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw, [send]);
      yield* f.save(f.to);
      yield* f.publish(0, "one", "a");
      const guest = yield* f.reader();
      const { follow } = guest;
      const { after } = yield* guest.all();
      const query = { follow, history: true, after: after! } as const;
      const holed = yield* f.reader([f.guest], {
        alter: without("processes/" + f.to.name, (row) => row.revision === 2),
      });
      // In half the draws the hole was already told while the reader had access.
      if (draw.order)
        expect((yield* holed.ask(query)).rows.map((row) => row.text)).toEqual([missing]);
      const room = (yield* (yield* f.browser()).open("/packs/sample")).read.room;
      yield* f.change({ _tag: "restricted", room });
      // Whatever part of the place is sent, and none of it.
      const { through } = after!;
      for (const place of [after!, undefined, { through, jobs: [{ target: f.to.id }] }])
        expect(
          yield* holed.ask({ follow, history: true, ...(place ? { after: place } : {}) }),
        ).toMatchObject({ rows: [], after: { jobs: [untyped(f)] }, more: false });
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F3 work that says nothing to a reader changes nothing in the reply",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw, [send]);
      const more = yield* Effect.forEach(
        Array.from({ length: 7 }, (_, i) => "h" + i),
        f.launch,
      );
      const jobs = [f, ...more];
      for (const job of jobs) yield* f.save(job.to);
      const work = Effect.fnUntraced(function* (key: string) {
        for (const job of jobs) {
          const name = key + job.to.name;
          // Only the script saves this step. A route to a step that is hidden looks the same.
          yield* job.submit(name);
          yield* job.ready(name);
        }
      });
      yield* work("one");
      yield* settle;
      const guest = yield* f.reader();
      const { after } = yield* guest.all();
      const query = { history: true, after: after! } as const;
      const quiet = yield* guest.ask(query);
      expect(quiet).toEqual({ rows: [], after, more: false });
      yield* work("two");
      expect(yield* guest.ask(query)).toEqual(quiet);
      // What a step they may read says next still arrives, once.
      yield* f.publish(0, "told", "a");
      expect((yield* guest.all(query)).rows.map((row) => row.text)).toEqual([
        "left: running",
        "left: passed",
      ]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F4 a store that fails at any point costs no job its rows",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw, [send]);
      const two = yield* f.launch("two");
      for (const job of [f, two]) {
        yield* f.save(job.to);
        yield* job.publish(0, "say" + job.to.name, "a");
      }
      const whole = (yield* (yield* f.reader()).all()).rows;
      expect(whole).toHaveLength(4);
      let left = -1;
      let used = 0;
      const guest = yield* f.reader([f.guest], { lose: () => (used++, left-- === 0) });
      used = 0;
      yield* guest.ask({ follow: delivery("count"), history: true });
      const calls = used;
      for (let at = 0; at < calls; at++) {
        const rows: unknown[] = [];
        let after: JobQuery["after"];
        left = at;
        for (let i = 0; i < 3; i++) {
          const query = { follow: delivery("f" + at), history: true, ...(after ? { after } : {}) };
          const reply = yield* Effect.option(guest.ask({ ...query, history: true }));
          left = -1;
          if (Option.isNone(reply)) continue;
          rows.push(...reply.value.rows);
          after = reply.value.after;
        }
        expect(rows, "lost call " + at).toEqual(whole);
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F4 records that cannot be read for one request cost a job no rows",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw, [send]);
      yield* f.save(f.to);
      yield* f.publish(0, "one", "a");
      const records = ["processes/" + f.to.name, "inbox/" + f.children[0]!.name];
      const lines = ["left: running", "left: passed"];
      const text = (rows: readonly { readonly text: string }[]) => rows.map((row) => row.text);
      // At the opening, a step's records. The job itself is known to be allowed by then.
      const opening = yield* f.reader([f.guest], { alter: spoiled(records[1]!) });
      const fresh = { follow: opening.follow, history: true } as const;
      const unread = yield* opening.ask(fresh);
      expect(unread.rows).toEqual([]);
      const guest = yield* f.reader();
      expect(text((yield* guest.ask({ ...fresh, after: unread.after })).rows)).toEqual(lines);
      // Later, any of them.
      for (const [i, name] of records.entries()) {
        const query = { follow: delivery("later" + i), history: true } as const;
        const first = yield* guest.ask(query);
        yield* f.publish(0, "more" + i, "b");
        const broken = yield* f.reader([f.guest], { alter: spoiled(name) });
        const between = yield* broken.ask({ ...query, after: first.after });
        expect(between).toEqual({ rows: [], after: first.after, more: false });
        expect(text((yield* guest.ask({ ...query, after: between.after })).rows)).toEqual([
          "left: passed",
        ]);
        // A hole at the very start of a shown job's records is still a proven hole.
        const holed = yield* f.reader([f.guest], {
          alter: without("processes/" + f.to.name, (row) => row.revision === 1),
        });
        expect(text((yield* holed.ask({ ...query, after: first.after })).rows)).toEqual([missing]);
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F9 a post waits for no history of the room unless another person's job has news, and access is still checked",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw, [send]);
      const streams: string[] = [];
      const guest = yield* f.reader([f.guest], {
        alter: (tx) => ({
          ...tx,
          read: (name, after, options) => {
            streams.push(name);
            return tx.read(name, after, options);
          },
        }),
      });
      const quick = Effect.fnUntraced(function* (query: Parameters<typeof guest.ask>[0]) {
        streams.length = 0;
        const reply = yield* guest.ask(query);
        expect(streams.filter((name) => /^os\/(?:rooms\/|room-membership)/u.test(name))).toEqual(
          [],
        );
        return reply;
      });
      expect(yield* quick({})).toEqual({
        rows: [],
        after: { through: 0, jobs: [untyped(f)] },
        more: false,
      });
      // Your own jobs show whether you joined or not.
      yield* f.save(f.to);
      yield* f.publish(0, "one", "a");
      expect((yield* quick({})).rows).toHaveLength(2);
      // Another person's job that says nothing new costs no more than yours, however old it is.
      const two = yield* f.launch("two");
      yield* f.save(two.to, [f.host]);
      yield* two.publish(0, "two", "a");
      const { after } = yield* guest.ask({});
      expect(after.jobs).toHaveLength(3);
      expect(after.jobs.at(-1)).toEqual(untyped(f));
      expect((yield* quick({ after })).rows).toEqual([]);
      const { pin } = guest;
      for (const read of [
        { ...pin, room: "secret" },
        { ...pin, since: Position.make(pin.since + 1) },
      ])
        // With nothing new to tell, only the first check can refuse it.
        expect((yield* Effect.flip(guest.ask({ read, after }))).reason).toBe("denied");
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F9 opening a job reads each step's history once to look and once to release",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw, [send]);
      yield* f.save(f.to);
      yield* f.publish(0, "one", "a");
      const reads = new Map<string, number>();
      const guest = yield* f.reader([f.guest], {
        alter: (tx) => ({
          ...tx,
          read: (name, after, options) => {
            if (name.startsWith("journal/") && (after as number) === 0)
              reads.set(name, (reads.get(name) ?? 0) + 1);
            return tx.read(name, after, options);
          },
        }),
      });
      const { after } = yield* guest.ask();
      expect(reads.get(stream(f.to))).toBe(2);
      expect(new Set(reads.values())).toEqual(new Set([2]));
      reads.clear();
      // A job with nothing new is looked at once.
      yield* guest.ask({ after });
      expect(new Set(reads.values())).toEqual(new Set([1]));
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F4 every reply can be lost and asked for again without a missing or second row",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw, [send]);
      yield* f.save(f.to);
      const two = yield* f.launch("two");
      const guest = yield* f.reader();
      const printed = new Map<string, { position: number; text: string }>();
      let after: JobQuery["after"] | undefined;
      for (let i = 0; i < 4; i++) {
        yield* (i % 2 ? two : f).publish(i % 2, "k" + i, "h" + i, 1 + ((draw.word + i) % 2));
        if (i === 1) yield* f.save(two.to);
        const query = { history: true, ...(after ? { after } : {}) } as const;
        const lost = yield* guest.ask(query);
        // The job goes on between the lost reply and the second request.
        yield* f.publish(1, "late" + i, "late");
        const again = yield* guest.ask(query);
        expect(again.rows).toEqual(lost.rows);
        expect(again.after).toEqual(lost.after);
        for (const row of again.rows) {
          expect(printed.has(row.occurrence)).toBe(false);
          printed.set(row.occurrence, row);
        }
        after = again.after;
      }
      for (const row of (yield* guest.all({ history: true, after: after! })).rows)
        printed.set(row.occurrence, row);
      const said = yield* f.said([...f.steps(f), ...f.steps(two)]);
      const shown = [...printed.values()]
        .filter(({ text }) => !text.endsWith("running"))
        .map(({ position, text }) => ({ position, text }));
      expect(shown.toSorted((a, b) => a.position - b.position)).toEqual(said);
      expect((yield* guest.all({ history: true, after: after! })).rows.length).toBeGreaterThan(0);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F5 a job nobody watched is told whole, and time without access is not",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw, [send]);
      const guest = yield* f.reader();
      const empty = yield* guest.all();
      expect(empty.rows).toEqual([]);
      // A step's word reaches the job after the step has answered.
      const says = Effect.fnUntraced(function* (
        job: Pick<typeof f, "to" | "children" | "submit">,
        word: string,
      ) {
        yield* job.submit("finish" + job.to.name);
        yield* until(
          Effect.repeat(f.said(f.steps(job)), {
            until: (said) => said.some(({ text }) => text === word),
          }),
        );
      });
      yield* f.save(f.to);
      yield* f.publish(0, "one", "a", 1 + (draw.id % 2));
      yield* f.publish(1, "stop", "b", 1, "cancel");
      yield* says(f, "stopped");
      const whole = yield* guest.all({ history: true, after: empty.after });
      expect(spoken(whole.rows)).toEqual(yield* f.said(f.steps(f)));
      expect(whole.rows.map((r) => r.text)).toContain("stopped");
      const two = yield* f.launch("two");
      yield* f.save(two.to);
      yield* two.publish(0, "before", "a", 1, "reset");
      yield* says(two, "fresh");
      const room = (yield* (yield* f.browser()).open("/packs/sample")).read.room;
      yield* f.change({ _tag: "restricted", room });
      yield* f.setup(room);
      yield* two.publish(0, "hidden", "b");
      const away = yield* guest.all({ history: true, after: whole.after });
      expect(away.rows).toEqual([]);
      yield* f.grant(room, "reader");
      const back = yield* guest.all({ history: true, after: away.after });
      expect(back.rows).toEqual([]);
      yield* two.publish(1, "after", "c");
      expect(
        (yield* guest.all({ history: true, after: back.after })).rows.map((r) => r.text),
      ).toEqual(["right: running", "right: passed"]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F6 losing one job ends its follow alone, and losing the room ends the session",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw, [send]);
      const tool = yield* f.native("one");
      yield* f.grant("secret", "reader");
      for (const job of draw.order ? [tool, f.to] : [f.to, tool]) yield* f.save(job);
      const guest = yield* f.reader();
      const first = yield* guest.all();
      expect(first.after!.jobs.map((j) => j.target)).toContain(tool.id);
      yield* f.grant("secret", "reader", f.them, "Delete");
      yield* f.publish(0, "one", "a");
      const second = yield* guest.ask({ after: first.after!, history: true });
      expect(second.rows.map((r) => r.text)).toEqual(["left: running", "left: passed"]);
      expect(second.after.jobs.map((j) => j.target)).toEqual([f.to.id, f.root]);
      yield* f.grant("secret", "reader");
      const third = yield* guest.ask({ after: first.after!, history: true });
      expect(third.after.jobs.map((j) => j.target)).toEqual([f.to.id, f.root]);
      const read = { ...guest.pin, since: Position.make(guest.pin.since + 1) };
      const other = yield* Effect.flip(guest.ask({ read, after: second.after }));
      expect(other.reason).toBe("denied");
      yield* f.revoke;
      const lost = yield* Effect.flip(guest.ask({ after: second.after }));
      expect(lost.reason).toBe("unauthenticated");
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F7 only a proven hole gives a gap row, once, and other jobs go on",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw, [send]);
      const two = yield* f.launch("two");
      yield* f.save(f.to);
      yield* f.save(two.to);
      const guest = yield* f.reader();
      const { follow } = guest;
      const first = yield* guest.all();
      yield* f.publish(0, "one", "a");
      yield* two.publish(0, "two", "b");
      const query = { follow, after: first.after!, history: true } as const;
      // A row that cannot be read proves no loss. The job keeps its place, and is asked again.
      const broken = yield* f.reader([f.guest], {
        alter: spoiled(stream(f.children[0]!)),
      });
      const unread = yield* broken.ask(query);
      expect(unread.rows.map((r) => r.job.id)).toEqual([two.to.id, two.to.id]);
      const place = (jobs: typeof unread.after.jobs) => jobs.find((j) => j.target === f.to.id);
      expect(place(unread.after.jobs)).toEqual(place(first.after!.jobs));
      const holed = yield* f.reader([f.guest], {
        alter: without(stream(f.children[0]!), (row) => row.revision === 2),
      });
      const lost = yield* holed.ask(query);
      const mine = (job: typeof f.to) => lost.rows.filter((r) => r.job.id === job.id);
      expect(mine(f.to)).toMatchObject([{ text: missing, job: { name: "taskone" } }]);
      expect(mine(two.to).map((r) => r.text)).toEqual(["left: running", "left: passed"]);
      expect(yield* holed.ask(query)).toEqual(lost);
      expect(lost.after.jobs.map((j) => j.target)).toEqual([two.to.id, f.root]);
      yield* f.publish(0, "more", "c");
      expect((yield* guest.ask({ ...query, after: lost.after })).rows).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F8 another person's job waits for a join, and your own does not",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw, [send]);
      const two = yield* f.launch("two");
      yield* f.save(f.to);
      yield* f.save(two.to, [f.host]);
      const guest = yield* f.reader();
      let after = (yield* guest.ask({})).after;
      const step = Effect.fnUntraced(function* (key: string) {
        for (const job of draw.order ? [f, two] : [two, f])
          yield* job.publish(0, key + job.to.name, key);
        const reply = yield* guest.ask({ after });
        after = reply.after;
        return new Set(reply.rows.map((r) => r.job.id));
      });
      expect(yield* step("away")).toEqual(new Set([f.to.id]));
      yield* guest.join;
      expect(yield* step("joined")).toEqual(new Set([f.to.id, two.to.id]));
      const reopened = yield* f.reader();
      expect(new Set((yield* reopened.all()).rows.map((r) => r.job.id))).toEqual(
        new Set([f.to.id, two.to.id]),
      );
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F8 a join from another prompt during a request loses no line that is said after it",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw, [send]);
      yield* f.save(f.to, [f.host]);
      const other = yield* f.reader();
      let left = 0;
      let landed = false;
      const guest = yield* f.reader([f.guest], {
        between: () =>
          Effect.gen(function* () {
            if (--left !== 0) return;
            yield* other.join;
            yield* f.publish(0, "cut" + cut, "a");
            landed = true;
          }),
      });
      let { after } = yield* guest.ask({});
      let cut = 1;
      for (; ; cut++) {
        left = cut;
        landed = false;
        const during = yield* guest.ask({ after });
        left = 0;
        if (!landed) break;
        const next = yield* guest.ask({ after: during.after });
        const texts = [...during.rows, ...next.rows].map((row) => row.text);
        expect({ cut, said: texts.filter((text) => text === "left: passed") }).toEqual({
          cut,
          said: ["left: passed"],
        });
        after = next.after;
        yield* other.leave;
      }
      expect(cut).toBeGreaterThan(3);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F8 a join shows only what another person's job says after it",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw, [send]);
      yield* f.save(f.to, [f.host]);
      const guest = yield* f.reader();
      const { after } = yield* guest.ask({});
      yield* f.publish(0, "away", "a");
      yield* guest.join;
      yield* f.publish(1, "joined", "b");
      const { rows } = yield* guest.ask({ after });
      expect(rows.map((row) => row.text)).toEqual(["right: running", "right: passed"]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F4 a request that loses the store at any point fails, and the next one tells every line once",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw, [send]);
      yield* f.save(f.to, [f.host]);
      let left = 0;
      const guest = yield* f.reader([f.guest], { lose: () => --left === 0 });
      yield* guest.join;
      let { after } = yield* guest.ask({});
      let cut = 1;
      for (; ; cut++) {
        yield* f.publish(0, "cut" + cut, "a");
        left = cut;
        const during = yield* Effect.result(guest.ask({ after }));
        const lost = left <= 0;
        left = 0;
        if (lost) expect({ cut, during: during._tag }).toEqual({ cut, during: "Failure" });
        if (during._tag === "Failure") expect(during.failure.reason).toBe("unavailable");
        const reply = during._tag === "Success" ? during.success : yield* guest.ask({ after });
        // The job says that it runs only the first time.
        expect(reply.rows.map((row) => row.text)).toEqual(
          cut === 1 ? ["left: running", "left: passed"] : ["left: passed"],
        );
        after = reply.after;
        if (!lost) break;
      }
      expect(cut).toBeGreaterThan(3);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F9 a room with more jobs than one reply opens is read whole",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw, [send]);
      yield* f.grant("secret", "reader");
      const jobs = yield* Effect.forEach(
        Array.from({ length: 8 + (draw.id % 3) }, (_, i) => i),
        (i) => f.native("n" + i),
      );
      for (const job of jobs) yield* f.save(job);
      yield* f.save(f.to);
      yield* f.publish(0, "one", "a");
      const guest = yield* f.reader();
      const first = yield* guest.ask();
      expect(first.more).toBe(true);
      expect(first.rows).toEqual([]);
      const { rows, after } = yield* guest.all();
      expect(rows.map((r) => r.text)).toEqual(["left: running", "left: passed"]);
      const shown = new Set([...jobs.map((j) => j.id), f.to.id, f.root]);
      expect(after!.jobs).toHaveLength(shown.size);
      expect(new Set(after!.jobs.map((j) => j.target))).toEqual(shown);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F9 jobs that never stop talking do not hold back the others",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw, [send]);
      const more = yield* Effect.forEach(
        Array.from({ length: 8 + (draw.id % 2) }, (_, i) => "j" + i),
        f.launch,
      );
      const jobs = [f, ...more];
      for (const job of jobs) yield* f.save(job.to);
      const guest = yield* f.reader();
      let { after } = yield* guest.all();
      // The one asked last would wait for all the others each time.
      // The last entry is the place of typed lines.
      expect(after!.jobs.at(-1)).toEqual(untyped(f));
      const last = after!.jobs.at(-2)!.target;
      const quiet = jobs.find((job) => job.to.id === last)!;
      yield* quiet.publish(1, "once", "once");
      const rows: string[] = [];
      for (let turn = 0; turn < 2; turn++) {
        for (const job of jobs)
          if (job !== quiet) yield* job.publish(0, "busy" + turn + job.to.name, "busy");
        const reply = yield* guest.ask({ history: true, after: after! });
        expect(reply.more).toBe(true);
        expect(new Set(reply.after.jobs.map((j) => j.target)).size).toBe(jobs.length + 1);
        rows.push(...reply.rows.filter((r) => r.job.id === quiet.to.id).map((r) => r.text));
        after = reply.after;
      }
      expect(rows.filter((text) => text === "right: passed")).toHaveLength(1);
    }).pipe(Effect.scoped),
  depth,
);

const lost =
  "This job's steps cannot be read, because its program version is no longer installed. It may have had none.";

/** A room whose flow started real jobs, read by hosts that hold different versions. */
const world = Effect.fnUntraced(function* (draw: Parameters<typeof jobs>[0], names: string[]) {
  const f = yield* jobs(draw, Effect.void, shared, "vault");
  yield* f.grant("vault", "reader");
  const memory = yield* f.memory(undefined, undefined, [f.host]);
  const owner = yield* memory.connect([f.host]);
  const prompt = yield* owner.prompt();
  yield* prompt.line("from /public/vault use ci");
  const tos = [];
  for (const [i, name] of names.entries()) {
    expect((yield* prompt.line(f.line(draw.id + i, name)))._tag).toBe("accepted");
    yield* decisions(f.ledger, i + 1);
    tos.push((yield* memory.rooms.local(f.room, name))!.to);
    expect((yield* owner.exec("@" + name + " check --commit publish"))._tag).toBe("accepted");
    yield* f.received(i + 1);
  }
  const reader = yield* memory.connect([f.guest]);
  const { runner } = yield* stamped(Context.make(Ledger, f.ledger), [f.guest]);
  const origin = { _tag: "project", project: f.project, root: f.root } as const;
  const posts = (rooms: Rooms = memory.rooms, ledger = runner) =>
    projectPosts(ledger, f.computer, origin, [f.guest], memoryContent(), {}, rooms).client;
  const pin = yield* reader.run(posts().open(f.path));
  const ask = (
    rooms: Rooms | undefined,
    after?: JobQuery["after"],
    ledger = runner,
    key = "rows",
  ) =>
    reader.run(
      posts(rooms, ledger).followJobs({
        read: pin,
        follow: delivery(key),
        history: true,
        ...(after ? { after } : {}),
      }),
    );
  const told = (reply: Effect.Success<ReturnType<typeof ask>>) =>
    reply.rows.map(({ text, result, job }) => ({ text, result, name: job.name }));
  return {
    ...f,
    memory,
    owner,
    prompt,
    tos,
    runner,
    ask,
    told,
    hosts: builds(f, memory, tos[0]!.id),
  };
});

it.effect.prop(
  "F7 a job whose version is gone says so to a reader who may open it, and goes on when it is back",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw, ["after"]);
      const { memory, owner, told } = f;
      const to = f.tos[0]!;
      const ask = (build: string, after?: JobQuery["after"]) => f.ask(f.hosts[build], after);
      const first = yield* ask("installed");
      // The program's own words and result stand in place of the event's name.
      expect(told(first)).toEqual([
        { text: "running", name: "after" },
        { text: "failed job-words", result: "failed", name: "after" },
      ]);
      const gone = draw.order ? "missing" : "updated";
      for (const after of [undefined, first.after]) {
        const reply = yield* ask(gone, after);
        expect(told(reply)).toEqual([{ text: lost, name: "after" }]);
        expect(reply.more).toBe(false);
      }
      const { after } = yield* ask(gone, first.after);
      expect((yield* owner.exec("@after pause"))._tag).toBe("accepted");
      expect((yield* owner.exec("@after verify"))._tag).toBe("accepted");
      yield* Effect.repeat(memory.registry.whereis(to.name), { until: Option.isNone });
      expect(told(yield* ask("installed", after)).map((r) => r.text)).toEqual(["progress", "done"]);
      yield* f.grant("vault", "reader", f.them, "Delete");
      for (const from of [undefined, first.after])
        expect(yield* ask(gone, from)).toMatchObject({
          rows: [],
          after: { jobs: [untyped(f)] },
          more: false,
        });
      const own = wrap(f.runner, spoiled("processes/" + to.name));
      expect((yield* f.ask(f.hosts.installed, undefined, own)).after.jobs).toEqual([untyped(f)]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F7 a job that cannot be read yet is told whole later, and holds back no other",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw, ["after", "next"]);
      const words = (name: string) => [
        { text: "running", name },
        { text: "failed job-words", result: "failed", name },
      ];
      // The version is there, and the runner still holds the job back.
      const { executable } = f.memory.rooms;
      const held: Rooms = {
        ...f.memory.rooms,
        executable: bare(((start, options) =>
          !options?.waiting && start.id === f.tos[0]!.id
            ? undefined
            : executable(start)) as typeof executable),
      };
      const waits = yield* f.ask(held);
      expect(f.told(waits)).toEqual(words("next"));
      expect(f.told(yield* f.ask(f.hosts.installed, waits.after))).toEqual(words("after"));
      // The job's own records cannot be read at its opening. Only who may read all of its launch keeps a place.
      const own = "processes/" + f.tos[0]!.name;
      const blind = [
        spoiled(own),
        ...[1, 2].map((gone) => without(own, (row) => row.revision === gone)),
      ];
      for (const [i, alter] of blind.entries()) {
        const key = "blind" + i;
        const altered = wrap(f.runner, alter);
        const opened = yield* f.ask(f.hosts.installed, undefined, altered, key);
        expect(f.told(opened)).toEqual(words("next"));
        const later = yield* f.ask(f.hosts.installed, opened.after, f.runner, key);
        expect(f.told(later)).toEqual(words("after"));
      }
      // A missing version and a damaged inbox at once. Only that job says nothing.
      const inbox = "inbox/" + f.tos[0]!.name;
      for (const damage of [{ body: "spoiled" }, { metadata: {} }]) {
        const broken = wrap(f.runner, spoiled(inbox, damage));
        const damaged = yield* f.ask(f.hosts.missing, undefined, broken);
        expect(f.told(damaged)).toEqual([{ text: lost, name: "next" }]);
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F3 a job refused by its own records keeps no place, whatever its start would allow",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw, ["after"]);
      expect((yield* f.ask(undefined)).after.jobs).toMatchObject([{}, untyped(f)]);
      // Its program's folder can still be read, but its start names a line from before that folder was there.
      const own = "processes/" + f.tos[0]!.name;
      const object = Schema.decodeUnknownSync(Schema.JsonObject);
      const start = (yield* read(f.ledger, own)).find((row) => row.type === "starting")!;
      const initiator = object(start.metadata.initiator);
      const flow = object(initiator.flow);
      const earlier = { ...object(flow.send), local: "earlier" };
      const key = keyOf(Schema.decodeUnknownSync(ProcessLedger.Addressed.fields.send)(earlier));
      const line = { ...start, stream: "os/sends", id: key, position: Position.make(1) };
      const metadata = {
        ...start.metadata,
        initiator: { ...initiator, flow: { ...flow, send: earlier } },
      };
      const carry = (row: Entry) => (row.id === start.id ? { ...row, metadata } : row);
      const elsewhere = wrap(f.runner, (tx) => ({
        ...tx,
        get: (stream, id) =>
          stream === "os/sends" && id === key
            ? Option.some(line)
            : Option.map(tx.get(stream, id), carry),
        read: (stream, after, options) => {
          const page = tx.read(stream, after, options);
          return { ...page, entries: page.entries.map(carry) };
        },
      }));
      for (const build of ["installed", "missing"]) {
        const reply = yield* f.ask(f.hosts[build], undefined, elsewhere, "again" + build);
        expect(reply).toMatchObject({
          rows: [],
          after: { through: 0, jobs: [untyped(f)] },
          more: false,
        });
      }
      // A new name for its folder changes nothing for its reader.
      yield* f.change({ _tag: "renamed", parent: "public", room: "vault", name: "moved" });
      expect((yield* f.ask(undefined, undefined, f.runner, "renamed")).after.jobs).toMatchObject([
        {},
        untyped(f),
      ]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F3 a job whose records cannot be read keeps a place only for a reader of every folder its start names",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw, ["after"]);
      yield* f.add("public", "side", "side", "own");
      yield* f.setup("side");
      const { entry, to } = stepDecision((yield* read(f.ledger, "os/steps"))[0]!);
      const mails = yield* read(f.ledger, "inbox/" + to.name);
      const object = Schema.decodeUnknownSync(Schema.JsonObject);
      const mail = object(mails.find((row) => row.id === entry)!.body);
      const message = object(mail.message);
      const receipts = yield* read(f.ledger, "os/sends");
      const [step] = yield* read(f.ledger, "os/steps");
      const receipt = receipts.find((row) => row.id === step!.id)!;
      const { decision: _, fingerprint: _old, source: _source, ...request } = object(receipt.body);
      // The same accepted line, sent while the prompt had one more program in use.
      const extra = { registration: "/public/side/x", room: "side" };
      const list = Schema.decodeUnknownSync(Schema.Array(Schema.Json))(message.selections);
      const changed = { ...message, selections: [...list, extra] };
      const fingerprint = yield* digest({ ...request, message: changed });
      const own = spoiled("processes/" + f.tos[0]!.name);
      const blind = wrap(f.runner, (tx) => ({
        ...own(tx),
        get: (stream, key) =>
          Option.map(tx.get(stream, key), (row) => {
            if (stream === receipt.stream && row.id === receipt.id)
              return { ...row, body: { ...object(row.body), fingerprint } };
            return row.id === entry && stream === "inbox/" + to.name
              ? { ...row, body: { ...mail, message: changed } }
              : row;
          }),
      }));
      const ask = (key: string) => f.ask(f.hosts.installed, undefined, blind, key);
      const none = { rows: [], after: { through: 0, jobs: [untyped(f)] }, more: false };
      expect(yield* ask("private")).toEqual(none);
      yield* f.grant("side", "reader");
      expect(yield* ask("open")).toMatchObject({ rows: [], after: { jobs: [{}, untyped(f)] } });
      yield* f.grant("vault", "reader", f.them, "Delete");
      expect(yield* ask("closed")).toEqual(none);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F7 a job with no name of its own keeps its program's name when its first record is gone",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw, ["after"]);
      expect((yield* f.prompt.line(f.line(draw.id + 9, "")))._tag).toBe("accepted");
      yield* decisions(f.ledger, 2);
      const { result } = stepDecision((yield* read(f.ledger, "os/steps")).at(-1)!);
      if (result._tag !== "started") throw new Error("not started");
      const { after } = yield* f.ask(undefined);
      const alter = without("processes/" + result.to.name, (row) => row.revision === 1);
      const holed = yield* f.ask(undefined, after, wrap(f.runner, alter));
      expect(f.told(holed)).toEqual([{ text: missing, name: "ci" }]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F2 a program's own words keep their sign, an answer names who gave it, and an echo is not said twice",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw, ["after"]);
      const { after } = yield* f.ask(undefined);
      for (const [i, word] of ["note", "ask", "echo", "empty", "answer"].entries()) {
        expect((yield* f.owner.exec("@after check --commit " + word))._tag).toBe("accepted");
        yield* f.received(i + 2);
      }
      const last = f.host.actsFor + ": Yes";
      const reply = yield* f.ask(undefined, after);
      // As it is sent: a result may come with no words, and must not cost the room its reply.
      const sent = yield* Schema.encodeEffect(JobReply)(reply);
      const words = sent.rows.map(({ text, question, result }) => ({ text, question, result }));
      expect(words).toEqual([
        { text: "noted" },
        { text: "Proceed?", question: true },
        { text: "", result: "passed" },
        { text: last },
      ]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F9 a room with many quiet jobs asks some of them each time, and all in turn",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw, [send]);
      yield* f.grant("secret", "reader");
      const extra = 1 + (draw.id % 3);
      for (let i = 0; i < 64 + extra; i++) yield* f.save(yield* f.native("q" + i));
      const guest = yield* f.reader();
      const { after } = yield* guest.all();
      expect(after!.jobs.at(-1)).toEqual(untyped(f));
      const order = after!.jobs.slice(0, -1).map((job) => job.target);
      expect(order).toHaveLength(64 + extra);
      const reply = yield* guest.ask({ history: true, after: after! });
      expect(reply).toMatchObject({ rows: [], more: false });
      expect(reply.after.jobs.map((job) => job.target)).toEqual([
        ...order.slice(64),
        ...order.slice(0, 64),
        f.root,
      ]);
    }).pipe(Effect.scoped),
  depth,
);

// Plant: tell the lines without asking who may see the jobs they name.
it.effect.prop(
  "F3 the room's line for a connection names no job its reader may not see",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw, ["after", "next"]);
      const line = "@after: progress -> @next.verify";
      expect((yield* f.prompt.line(line))._tag).toBe("accepted");
      const [name] = yield* Effect.repeat(
        Effect.andThen(Effect.yieldNow, Stream.runCollect(f.ledger.streams("os/connections/"))),
        { until: (names) => names.length > 0 },
      );
      expect(yield* read(f.ledger, name!)).toHaveLength(1);
      const lines = (from?: JobQuery["after"]) =>
        Effect.map(f.ask(f.hosts.installed, from), ({ rows }) =>
          rows.filter(({ text }) => text.startsWith("connected ")).map(({ text }) => text),
        );
      expect(yield* lines()).toEqual(["connected " + line]);
      yield* f.grant("vault", "reader", f.them, "Delete");
      expect(yield* lines()).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

/** What the room itself says in one reply. */
const said = ({ rows }: { readonly rows: JobReply["rows"] }) =>
  rows.map(({ text }) => text).filter((text) => /^(?:dis)?connected /u.test(text));
type Room = Effect.Success<ReturnType<typeof world>>;
/** Type a line that the room's flow answers with one row of its connections. */
const typed = Effect.fnUntraced(function* (
  f: Room,
  prompt: Room["prompt"],
  line: string,
  count: number,
) {
  expect(yield* prompt.line(line), line).toMatchObject({ _tag: "accepted" });
  const rows = Effect.gen(function* () {
    yield* Effect.yieldNow;
    const [name] = yield* Stream.runCollect(f.ledger.streams("os/connections/"));
    return name ? (yield* read(f.ledger, name)).length : 0;
  });
  yield* Effect.repeat(rows, { until: (all) => all === count });
});

// Plants: drop a line that could not be checked; tell the later lines and keep the place; keep the place at the start.
it.effect.prop(
  "F4 a line of the room that cannot be checked is told later, and nothing before it is told twice",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw, ["after", "next", "third"]);
      const [one, two] = ["@after: progress -> @next.verify", "@after: progress -> @third.verify"];
      const [first, second] = draw.order ? [one, two] : [two, one];
      yield* typed(f, f.prompt, first!, 1);
      yield* typed(f, f.prompt, second!, 2);
      yield* typed(f, f.prompt, "disconnect " + first, 3);
      const steps = yield* read(f.ledger, "os/steps");
      const lost = steps[draw.order ? 2 : 1]!.id;
      const blind = wrap(f.runner, (tx) => ({
        ...tx,
        get: (stream, key) =>
          stream === "os/sends" && key === lost ? Option.none() : tx.get(stream, key),
      }));
      let after: JobQuery["after"];
      const next = Effect.fnUntraced(function* (ledger?: Ledger["Service"]) {
        const reply = yield* f.ask(f.hosts.installed, after, ledger);
        after = reply.after;
        return said(reply);
      });
      expect(yield* next(blind)).toEqual(["connected " + first]);
      for (let i = 0; i < 2; i++) expect(yield* next(blind)).toEqual([]);
      expect(yield* next()).toEqual(["connected " + second, "disconnected " + first]);
      expect(yield* next()).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

// Plant: read the room's jobs before its connections.
it.effect.prop(
  "F4 a connection to a job that starts while a reader reads is told once",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw, ["after"]);
      const line = "@after: progress -> @late.verify";
      let seen = false;
      let left = 1;
      const racing = Ledger.of({
        ...f.runner,
        transaction: (step) =>
          f.runner
            .transaction((tx) =>
              step({
                ...tx,
                read: (stream, after, options) => {
                  seen ||= stream === "os/steps";
                  return tx.read(stream, after, options);
                },
              }),
            )
            .pipe(
              Effect.tap(() =>
                Effect.gen(function* () {
                  if (!seen || left-- !== 1) return;
                  yield* f.prompt.line(f.line(draw.id + 5, "late"));
                  yield* decisions(f.ledger, 2);
                  yield* typed(f, f.prompt, line, 1);
                }).pipe(Effect.orDie),
              ),
            ),
      });
      const told: string[] = [];
      let after: JobQuery["after"];
      for (const ledger of [racing, f.runner, f.runner]) {
        const reply = yield* f.ask(f.hosts.installed, after, ledger);
        after = reply.after;
        told.push(...said(reply));
      }
      expect(left).toBeLessThan(1);
      expect(told).toEqual(["connected " + line]);
    }).pipe(Effect.scoped),
  depth,
);

// Plants: hide the sender's own line; show it to whoever connected the line, or show them the line that connected it.
it.effect.prop(
  "F3 whoever typed a disconnect reads the room's line for it, also when it names jobs they may not see, and nobody else does",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw, ["after", "next"]);
      const [one, two] = ["@after: progress -> @next.verify", "@after: done -> @next.finish"];
      const [own, other] = draw.order ? [one!, two!] : [two!, one!];
      const guest = yield* f.memory.connect([f.guest]);
      const prompt = yield* guest.prompt();
      yield* typed(f, f.prompt, own, 1);
      yield* typed(f, prompt, other, 2);
      yield* f.grant("vault", "reader", f.them, "Delete");
      yield* typed(f, prompt, "disconnect " + own, 3);
      yield* typed(f, f.prompt, "disconnect " + other, 4);
      expect(said(yield* f.ask(f.hosts.installed))).toEqual(["disconnected " + own]);
      yield* f.grant("vault", "reader");
      expect(said(yield* f.ask(f.hosts.installed))).toEqual([
        "connected " + own,
        "connected " + other,
        "disconnected " + own,
        "disconnected " + other,
      ]);
    }).pipe(Effect.scoped),
  depth,
);
