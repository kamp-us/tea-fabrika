import { expect, it } from "@effect/vitest";
import { type Entry, Ledger, Position, Revision, type Transaction } from "@kalfa/ledger";
import { Context, Effect, Option } from "effect";
import { TestClock } from "effect/testing";

import { setup, spoken } from "./JobRows.test-support.ts";
import { delivery } from "./node.test-support.ts";
import { memoryContent } from "./PostContent.ts";
import { projectPosts } from "./Posts.ts";
import { builds, decisions, setup as jobs } from "./RoomFlow.test-support.ts";
import { type Rooms, shared } from "./RoomFlow.ts";
import type { JobQuery } from "./RoutingLedger.ts";
import { review, send, stream } from "./ScriptOrder.test-support.ts";
import { id, read } from "./Send.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";
import { stamped } from "./Writers.ts";

const settle = TestClock.adjust("10 seconds");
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
  (name: string) =>
  (tx: Transaction): Transaction => ({
    ...tx,
    read: (stream, after, options) => {
      const page = tx.read(stream, after, options);
      return stream === name
        ? { ...page, entries: page.entries.map((row) => ({ ...row, body: "spoiled" })) }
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
      yield* settle;
      yield* f.received(4 + 4 * (draw.id % 2));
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
      expect(answer.after.jobs.map((j) => j.target)).toEqual([f.to.id, two.to.id]);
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
      yield* settle;
      yield* f.received(0, 1);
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
        yield* settle;
        yield* Effect.repeat(f.said(f.steps(job)), {
          until: (said) => said.some(({ text }) => text === word),
        });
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
      expect(second.after.jobs.map((j) => j.target)).toEqual([f.to.id]);
      yield* f.grant("secret", "reader");
      const third = yield* guest.ask({ after: first.after!, history: true });
      expect(third.after.jobs.map((j) => j.target)).toEqual([f.to.id]);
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
      expect(lost.after.jobs.map((j) => j.target)).toEqual([two.to.id]);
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
      const shown = new Set([...jobs.map((j) => j.id), f.to.id]);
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
      // The last one would wait for all the others each time.
      const quiet = jobs.at(-1)!;
      yield* quiet.publish(1, "once", "once");
      const rows: string[] = [];
      for (let turn = 0; turn < 2; turn++) {
        for (const job of jobs)
          if (job !== quiet) yield* job.publish(0, "busy" + turn + job.to.name, "busy");
        const reply = yield* guest.ask({ history: true, after: after! });
        expect(reply.more).toBe(true);
        expect(new Set(reply.after.jobs.map((j) => j.target)).size).toBe(jobs.length);
        rows.push(...reply.rows.filter((r) => r.job.id === quiet.to.id).map((r) => r.text));
        after = reply.after;
      }
      expect(rows.filter((text) => text === "right: passed")).toHaveLength(1);
    }).pipe(Effect.scoped),
  depth,
);

const lost =
  "This job's steps cannot be read, because its program version is no longer installed. It may have had none.";

it.effect.prop(
  "F7 a job whose version is gone says so to a reader who may open it, and goes on when it is back",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* jobs(draw, Effect.void, shared, "vault");
      yield* f.grant("vault", "reader");
      const memory = yield* f.memory(undefined, undefined, [f.host]);
      const owner = yield* memory.connect([f.host]);
      const prompt = yield* owner.prompt();
      yield* prompt.line("from /public/vault use ci");
      expect((yield* prompt.line(f.first))._tag).toBe("accepted");
      yield* decisions(f.ledger, 1);
      const { to } = (yield* memory.rooms.local(f.room, "after"))!;
      expect((yield* owner.exec("@after check --commit publish"))._tag).toBe("accepted");
      yield* f.received(1);
      const reader = yield* memory.connect([f.guest]);
      const { runner } = yield* stamped(Context.make(Ledger, f.ledger), [f.guest]);
      const hosts = builds(f, memory, to.id);
      const origin = { _tag: "project", project: f.project, root: f.root } as const;
      const posts = (rooms: Rooms = memory.rooms) =>
        projectPosts(runner, f.computer, origin, [f.guest], memoryContent(), {}, rooms).client;
      const pin = yield* reader.run(posts().open(f.path));
      const follow = delivery("rows");
      const ask = (build: string, after?: JobQuery["after"]) =>
        reader.run(
          posts(hosts[build]).followJobs({
            read: pin,
            follow,
            history: true,
            ...(after ? { after } : {}),
          }),
        );
      const told = (reply: Effect.Success<ReturnType<typeof ask>>) =>
        reply.rows.map(({ text, result, job }) => ({ text, result, name: job.name }));
      const first = yield* ask("installed");
      // The program's own words and result stand in place of the event's name.
      expect(told(first)).toEqual([
        { text: "running", name: "after" },
        { text: "job-words", result: "failed", name: "after" },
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
          after: { jobs: [] },
          more: false,
        });
    }).pipe(Effect.scoped),
  depth,
);
