import { expect, it } from "@effect/vitest";
import { ProjectId } from "@kalfa/identity";
import { EntryId, Ledger, type Entry, type Transaction, Position, Revision } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { type Duration, Effect, Equal, Fiber, Logger, Option, Schema } from "effect";
import { TestClock } from "effect/testing";

import { at, ended, endings } from "./Follow.test-support.ts";
import { setup as mentions } from "./Mentions.test-support.ts";
import { version } from "./Pack.test-support.ts";
import { history, inputs, interrupt } from "./Posts.test-support.ts";
import {
  fates,
  faults,
  missingReply,
  type Seat,
  seats,
  sentinel,
  waiting,
} from "./Requests.test-support.ts";
import { decisions, direct, jobIds, setup } from "./RoomFlow.test-support.ts";
import { network } from "./Routing.test-support.ts";
import { setup as script, send } from "./ScriptOrder.test-support.ts";
import { accessReads, counted, id, read, wrap } from "./Send.test-support.ts";
import { commands } from "./Send.ts";
import { quiet, settled, until } from "./StartActs.test-support.ts";
import { still } from "./Still.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";
import { installation } from "./Versions.ts";

const page = (tx: Transaction): Transaction => ({
  ...tx,
  read: (s, after) => tx.read(s, after, { limit: 1 }),
});
const object = Schema.decodeUnknownSync(Schema.JsonObject);

it.effect.prop(
  "A read is bound to the original room and verified requester",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { f, a, A, open, send, project, third, local } = yield* network(draw);
      const link = yield* open(a);
      const remote = A.remote(link);
      const pin = yield* remote.posts.open("/public");
      yield* send(A, project, third.to);
      yield* A.sync(link);
      expect(remote.inspect).toBeTypeOf("function");
      const result = yield* remote.inspect({ read: pin });
      expect(result.team).toMatchObject([
        { receipt: { _tag: "placed" }, work: { _tag: "unknown" } },
      ]);
      expect(result.team[0]).not.toHaveProperty("source");
      const other = (yield* (yield* f.browser([f.host])).open("/public")).read;
      const caller = yield* f.install([f.host]);
      expect((yield* caller.run(caller.p.inspect({ read: other }))).team).toEqual([]);
      const agent = yield* f.summon;
      const assistant = yield* f.install([agent, f.guest]);
      const read = (yield* (yield* f.browser([agent, f.guest])).open("/public")).read;
      expect((yield* assistant.run(assistant.p.inspect({ read }))).team).toEqual([]);
      for (const patch of [
        { project: ProjectId.make("other") },
        { computer: Process.Place.make("other") },
        { route: [pin.room] as const },
        { room: "root" },
        { readers: other.readers },
        { since: Position.make(pin.since + 1) },
      ])
        expect((yield* link.exchange({ _tag: "inspect", read: { ...pin, ...patch } }))._tag).toBe(
          "failed",
        );
      const bad = { _tag: "inspect", read: pin, reader: f.member } as const;
      yield* Effect.flip(link.exchange(bad));
      yield* f.add("public", f.room, f.path.slice(8), "own");
      yield* f.setup(f.room);
      yield* f.grant(f.room, "reader");
      const original = yield* remote.posts.open(f.path);
      const revoke = f
        .grant(f.room, "reader", f.them, "Delete")
        .pipe(Effect.andThen(f.grant(f.room, "reader")));
      let changes = 0;
      const reader = (between: Effect.Effect<unknown>) =>
        commands(
          Ledger.of({
            ...f.runner,
            transaction: (step) =>
              f.runner
                .transaction(step)
                .pipe(Effect.tap(() => (changes++ === 0 ? between : Effect.void))),
          }),
          { project: f.project, place: f.computer },
          [f.guest],
          f.programs,
          f.root,
        );
      const deliver = send(A, project, third.to, local).pipe(
        Effect.andThen(A.sync(link)),
        Effect.orDie,
      );
      expect((yield* Effect.flip(f.run(reader(deliver).inspect({ read: pin })))).reason).toBe(
        "denied",
      );
      expect((yield* remote.inspect({ read: pin })).team).toHaveLength(2);
      changes = 0;
      yield* Effect.flip(f.run(reader(revoke.pipe(Effect.orDie)).inspect({ read: original })));
      yield* Effect.flip(remote.inspect({ read: original }));
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "A name finds both jobs and a send finds its exact placement",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const host = yield* f.memory();
      const { read: pin } = yield* (yield* f.browser(f.chain)).open(f.path);
      const inspect = (change = page) =>
        commands(
          wrap(host.runner, change),
          f.installed.computer,
          f.chain,
          host.rooms.programs,
          f.root,
          undefined,
          host.rooms,
        ).inspect;
      const p = yield* host.prompt();
      const q = yield* host.prompt();
      for (const prompt of [p, q])
        expect((yield* prompt.line(f.first, f.key))._tag).toBe("accepted");
      yield* decisions(f.ledger, 2);
      const a = (yield* host.rooms.local(f.room, "after"))!.to;
      const first = Option.getOrThrow(yield* host.registry.whereis(a.name));
      expect((yield* p.line("@after check --commit c1"))._tag).toBe("accepted");
      yield* f.received(1);
      expect((yield* p.line("@after finish"))._tag).toBe("accepted");
      yield* Effect.repeat(host.registry.whereis(a.name), { until: Option.isNone });
      expect((yield* p.line(f.second))._tag).toBe("accepted");
      yield* decisions(f.ledger, 3);
      const b = (yield* host.rooms.local(f.room, "after"))!.to;
      const last = Option.getOrThrow(yield* host.registry.whereis(b.name));
      expect(inspect()).toBeTypeOf("function");
      const result = yield* host.run(inspect()({ read: pin, job: "after" }));
      expect(result.jobs).toMatchObject([
        {
          name: "after",
          id: a.id,
          state: "ended",
          last: first.pid,
          version: f.release,
          args: { ticket: String(draw.id) },
        },
        {
          name: "after",
          id: b.id,
          pid: last.pid,
          starter: f.member,
          version: f.release,
          args: { ticket: String(draw.id + 1) },
        },
      ]);
      expect(result.jobs[0]).not.toHaveProperty("pid");
      expect(result.team).toMatchObject([
        { source: f.first, job: a.id, work: { _tag: "started" }, outcome: { _tag: "ended" } },
        { source: f.first, work: { _tag: "refused", reason: "occupied" } },
        { job: a.id, work: { _tag: "taken" } },
        { job: a.id, work: { _tag: "taken" } },
        { source: f.second, job: b.id, work: { _tag: "started" } },
      ]);
      expect(result.team[2]).not.toHaveProperty("outcome");
      expect((yield* host.run(inspect()({ read: pin, job: b.id }))).team).toEqual(
        result.team.slice(-1),
      );
      const other = yield* host.connect(f.other);
      const another = (yield* (yield* f.browser(f.other)).open(f.path)).read;
      expect(yield* other.run(other.p.inspect({ read: another }))).toMatchObject({
        team: [],
        jobs: [{ id: b.id }],
      });
      expect(
        (yield* host.run(
          inspect()({ read: (yield* (yield* f.browser(f.chain)).open("/public")).read }),
        )).team,
      ).toEqual([]);
      const firstRow = (yield* read(f.ledger))[0]!;
      const entry = object(object(firstRow.body).decision!);
      const wrong =
        (where: string, patch: (r: Entry) => Entry, revisions = [1]) =>
        (tx: Transaction): Transaction => {
          const rewrite = (r: Entry) =>
            r.stream === where && revisions.includes(r.revision) ? patch(r) : r;
          return {
            ...tx,
            get: (s, k) => Option.map(tx.get(s, k), rewrite),
            read: (s, n) => {
              const p = page(tx).read(s, n);
              return { ...p, entries: p.entries.map(rewrite) };
            },
          };
        };
      const body = (patch: Schema.JsonObject) => (r: Entry) => ({
        ...r,
        body: { ...object(r.body), ...patch },
      });
      for (const change of [
        wrong("os/sends", (r) => ({ ...r, id: EntryId.make("other") })),
        wrong("os/sends", body({ source: f.second })),
        wrong("os/sends", body({ fingerprint: "0".repeat(64) })),
        ...[
          { stream: "other" },
          { entry: "other" },
          { revision: Revision.make(2) },
          { position: Position.make(1) },
        ].map((patch) => wrong("os/sends", body({ decision: { ...entry, ...patch } }))),
        wrong("os/steps", (r) => ({ ...r, type: "other" })),
        wrong("os/steps", (r) => ({ ...r, metadata: {} })),
        wrong("os/steps", body({ entry: "other" })),
        wrong("os/steps", body({ to: a })),
        wrong("os/steps", body({ result: { _tag: "started", to: b } })),
        wrong(String(entry.stream), (r) => ({ ...r, metadata: {} })),
        wrong(String(entry.stream), body({ message: {} })),
        wrong("processes/" + a.name, body({ parent: { id: id(), process: "root" } })),
        ...[{ id: id() }, { process: "root" }].map((patch) =>
          wrong("processes/" + a.name, (r) =>
            body({ parent: { ...object(object(r.body).parent!), ...patch } })(r),
          ),
        ),
        // The process registry requires both launch and readiness to name the same parent.
        wrong(
          "processes/" + a.name,
          (r) => body({ parent: { ...object(object(r.body).parent!), process: "root" } })(r),
          [1, 2],
        ),
        wrong(
          "os/steps",
          (r) => body({ result: { _tag: "started", to: r.revision === 1 ? b : a } })(r),
          [1, 3],
        ),
      ])
        expect((yield* Effect.flip(host.run(inspect(change)({ read: pin }))))._tag).toBe(
          "SendFailed",
        );
    }).pipe(Effect.scoped),
  depth,
);

for (const after of [false, true])
  it.effect.prop(
    "Local pending stays separate from team evidence " +
      (after ? "after" : "before") +
      " admission",
    draws,
    (draw) =>
      Effect.gen(function* () {
        const { f, old, source, lost } = yield* missingReply(draw, after);
        const remote = old.calls.remote(old.link);
        const pin = yield* remote.posts.open(f.path);
        if (after) yield* decisions(f.ledger, 1);
        expect(remote.inspect).toBeTypeOf("function");
        const query = { read: pin, job: "after" };
        const snapshot = yield* remote.inspect(query);
        expect(snapshot.local).toMatchObject([
          { source, receipt: { _tag: "uncertain" }, work: { _tag: "unknown" } },
        ]);
        expect(snapshot.available).toBe(true);
        expect(snapshot.team).toMatchObject(
          after ? [{ source, receipt: { _tag: "placed" }, work: { _tag: "started" } }] : [],
        );
        const offline = old.calls.remote(interrupt(old.link, "inspect", false).link);
        expect(yield* offline.inspect(query)).toEqual({
          ...snapshot,
          available: false,
          jobs: [],
          team: [],
        });
        expect((yield* offline.inspect({ ...query, job: "other" })).local).toEqual([]);
        expect(JSON.stringify(yield* read(f.ledger, "os/prepared"))).not.toContain(source);
        const commit = lost.sent.find((op) => op._tag === "commit")!;
        expect((yield* old.link.exchange({ ...commit, source: source + " " }))._tag).toBe("failed");
        if (!after) expect(yield* read(f.ledger)).toEqual([]);
      }).pipe(Effect.scoped),
    depth,
  );

// Plants: ask who may read again for each job; ask before there is a job; leave out every job after the first.
it.effect.prop(
  "A list of a room's jobs reads the tree and the grants as often for many jobs as for a few, and names every job",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const host = yield* f.memory();
      const { ledger, cost } = counted(host.runner);
      const { inspect } = commands(
        ledger,
        f.installed.computer,
        f.chain,
        host.rooms.programs,
        f.root,
        undefined,
        host.rooms,
      );
      const browser = yield* f.browser(f.chain);
      const measure = Effect.fnUntraced(function* (path: string) {
        const { read: pin } = yield* browser.open(path);
        cost.steps.length = 0;
        const { jobs } = yield* host.run(inspect({ read: pin }));
        return { jobs: jobs.map((job) => job.id), reads: accessReads(cost) };
      });
      const prompt = yield* host.prompt();
      let count = 0;
      const start = Effect.gen(function* () {
        const line = f.line(draw.id + ++count, "job" + count);
        expect((yield* prompt.line(line))._tag).toBe("accepted");
      });
      const none = yield* measure("/public");
      yield* start;
      const one = yield* jobIds(f.ledger, 1);
      const few = yield* measure(f.path);
      expect(few.jobs).toEqual(one);
      const more = 2 + (draw.id % 3);
      for (let n = 0; n < more; n++) yield* start;
      const ids = yield* jobIds(f.ledger, 1 + more);
      const many = yield* measure(f.path);

      expect(many.reads).toEqual(few.reads);
      expect(ids).toHaveLength(1 + more);
      expect(many.jobs).toEqual(ids);
      // A room with no job pays for the door and for the read of the room. All jobs together add one.
      expect(none.jobs).toEqual([]);
      expect(none.reads).toHaveLength(2);
      expect(none.reads.flat().every((count) => count > 0)).toBe(true);
      expect(few.reads.map((step) => step.map((count) => count * 2))).toEqual(
        none.reads.map((step) => step.map((count) => count * 3)),
      );
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "Job detail explains a pause, nested activity and exhausted routes",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const host = yield* f.memory();
      yield* host.exec(f.first);
      yield* decisions(f.ledger, 1);
      expect((yield* host.exec("pause @after"))._tag).toBe("accepted");
      yield* host.exec("@after check --commit c1");
      const pin = (yield* (yield* f.browser(f.chain)).open(f.path)).read;
      expect(host.p.inspect).toBeTypeOf("function");
      const snapshot = yield* host.run(host.p.inspect({ read: pin }));
      expect(snapshot.jobs).toMatchObject([{ state: "paused", next: "resume", pending: 1 }]);
      expect(snapshot.team.at(-1)).toMatchObject({
        receipt: { _tag: "placed" },
        work: { _tag: "unknown" },
      });
      const flow = yield* script(
        draw,
        [send + " max 1 per @right: fresh then -> spent"],
        undefined,
        true,
      );
      const selected = installation(flow.plan.programs, flow.plan.versions);
      const caller = commands(
        flow.runner,
        { project: flow.project, place: flow.computer },
        [flow.guest],
        flow.plan.programs,
        flow.root,
        undefined,
        undefined,
        selected.executable,
      );
      const tree = yield* flow.browser();
      const read = (yield* tree.open("/public")).read;
      yield* flow.publish(0, "burst", "c" + draw.word, 2);
      yield* flow.submit("route");
      yield* flow.submit("settled");
      yield* flow.ready("settled");
      const inspect = flow.run(caller.inspect({ read }));
      const full = yield* inspect;
      expect(full.jobs[0]!.children).toHaveLength(5);
      expect(full.jobs[0]!.remaining).toEqual([0]);
      const secret = (yield* tree.open("/packs/sample/private")).read.room;
      yield* flow.change({ _tag: "restricted", room: secret });
      yield* flow.setup(secret);
      const limited = yield* inspect;
      expect(limited.jobs[0]!.children).toHaveLength(3);
      expect(JSON.stringify(limited)).not.toContain(flow.children[3]!.id);
      expect(JSON.stringify(limited)).not.toContain("audit");
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "Inspection on a replacement device leaves all work fixed",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { f, old, local, source, again } = yield* missingReply(draw);
      const { child, replacement, recorded, remote } = yield* again;
      const read = yield* remote.posts.open(f.path);
      const outputs = [...f.outputs];
      const before = yield* Effect.forEach([f.ledger, old.ledger, replacement.ledger], history);
      expect(remote.inspect).toBeTypeOf("function");
      for (const job of ["after", child.to.id]) {
        const snapshot = yield* remote.inspect({ read, job });
        expect(snapshot.local).toEqual([]);
        expect(snapshot.team[0]).toMatchObject({
          source,
          job: child.to.id,
          work: { _tag: "started" },
        });
        expect(JSON.stringify(snapshot)).not.toContain(old.link.binding.sender.key);
      }
      expect(recorded.sent.map((op) => op._tag)).toEqual(["openRoom", "inspect", "inspect"]);
      expect(yield* Effect.forEach([f.ledger, old.ledger, replacement.ledger], history)).toEqual(
        before,
      );
      expect(f.starts).toEqual([draw.id, draw.id + 1]);
      expect(f.inputs).toEqual([]);
      expect(f.outputs).toEqual(outputs);
      const { posts, prepare, admit } = remote;
      const legacy = yield* local.prompt(f.path, { remote: { posts, prepare, admit } });
      expect((yield* legacy.display).inspect).toBeUndefined();
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "Private mention decisions stay with the post, even after removal",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* mentions(draw);
      yield* f.start("receiver");
      const pin = yield* f.run(f.client.open("/public"));
      const { request, remove } = yield* f.post("@receiver" + draw.text);
      yield* f.settle(request);
      const inspect = f.run(f.p.inspect({ read: pin }));
      expect((yield* inspect).team).toEqual([]);
      yield* remove;
      expect((yield* inspect).team).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "Progress before a final answer cannot become the direct result",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const host = yield* f.memory();
      expect((yield* host.exec(f.first))._tag).toBe("accepted");
      yield* decisions(f.ledger, 1);
      const to = (yield* host.rooms.local(f.room, "after"))!.to;
      expect((yield* host.exec("@after verify"))._tag).toBe("accepted");
      yield* Effect.repeat(host.registry.whereis(to.name), { until: Option.isNone });
      const read = (yield* (yield* f.browser(f.chain)).open(f.path)).read;
      const result = yield* host.run(host.p.inspect({ read }));
      expect(result.team.map((item) => item.outcome)).toEqual(
        [0, 1].map(() => ({ _tag: "ending", name: "done", data: { ticket: draw.id } })),
      );
    }).pipe(Effect.scoped),
  depth,
);

for (const ended of [false, true])
  it.effect.prop(
    "Access to " +
      (ended ? "an ended" : "a live") +
      " job's program is checked before its version is looked up",
    draws,
    (draw) =>
      Effect.gen(function* () {
        const changed: string[] = [];
        const f = yield* direct(draw);
        yield* f.say(f.guest, "check --commit c" + draw.word);
        if (ended) yield* f.end;
        const { read: pin } = yield* (yield* f.browser([f.guest])).open(f.path);
        const searches = [{}, { job: "robot" }, { job: f.to.id }, { job: "nobody" }];
        const nothing = { local: [], team: [], jobs: [], available: true };
        const search = Effect.fnUntraced(function* (build: string, job: { job?: string }) {
          const guest = yield* f.as(f.guest, f.builds[build]!);
          return yield* guest.inspect({ read: pin, ...job });
        });
        for (const build of Object.keys(f.builds))
          for (const [i, job] of searches.entries())
            if (!Equal.equals(yield* search(build, job), nothing)) changed.push(build + ", " + i);
        yield* f.grant("vault", "reader");
        const line = { source: "@robot check --commit c" + draw.word, job: f.to.id };
        for (const build of Object.keys(f.builds))
          for (const [i, job] of searches.entries()) {
            const found = yield* search(build, job);
            const present = build === "installed" || build === "room updated";
            expect(found.jobs.map(({ id }) => id)).toEqual(present && i < 3 ? [f.to.id] : []);
            expect(found.team).toMatchObject(
              i < 3 ? [{ ...line, work: { _tag: present ? "taken" : "unknown" } }] : [],
            );
          }
        expect(changed.join("; ")).toBe("");
      }).pipe(Effect.scoped),
    depth,
  );

for (const [mode, which] of [
  ...endings.map((mode) => [mode, "the job"] as const),
  ["ended alone", "an inner flow"] as const,
])
  it.effect.prop(
    "Job detail never offers input to a flow that is ending its steps: " + which + " " + mode,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* script(draw, [send]);
        const inner = which === "an inner flow";
        const read = (yield* (yield* f.browser()).open("/public")).read;
        const { lives, own, cuts } = yield* ended(f, mode, inner ? f.children[3] : f.to);
        const chosen = installation(f.plan.programs, f.plan.versions);
        for (const cut of cuts.filter(
          (cut) => cut >= Math.min(own.closing, own.exited, own.told),
        )) {
          const caller = commands(
            wrap(f.runner, at(cut)),
            { project: f.project, place: f.computer },
            [f.guest],
            f.plan.programs,
            f.root,
            undefined,
            undefined,
            chosen.executable,
          );
          const { jobs } = yield* f.run(caller.inspect({ read }));
          const job = jobs.find(({ id }) => id === f.to.id)!;
          const activity = ({ exited, told }: (typeof lives)[number]) =>
            told <= cut ? "ended" : exited <= cut ? "working" : "idle";
          const [first, ...steps] = lives;
          const state = activity(first!);
          expect({
            cut,
            ...(inner ? {} : { state: job.state, next: job.next }),
            children: job.children.map((child) => [child.id, child.state]),
          }).toEqual({
            cut,
            ...(inner
              ? {}
              : state === "ended"
                ? { state, next: "none" }
                : { state: mode === "stopped" ? "stopping" : "working", next: "wait" }),
            children: steps.map((step) => [step.id, activity(step)]),
          });
        }
      }).pipe(Effect.scoped),
    depth,
  );

const texts = ["the host", "a push", "a person", "the other job"] as const;
const why = Schema.NonEmptyArray(Schema.Literals(texts)).check(Schema.isMaxLength(3));
const reasons = {
  ...draws,
  why: Schema.Struct({ first: why, second: why, deep: why, secret: why, buried: why, alone: why }),
};
type Why = Readonly<Record<Seat, readonly string[]>>;
/** The lines of each job, worked out from what its live and visible steps were told. */
const expected = (why: Why, live: (seat: Seat) => boolean) => {
  const of = (seats: readonly Seat[]) => [...new Set(seats.filter(live).flatMap((s) => why[s]))];
  return {
    task: of(["first", "second", "deep", "secret", "buried"]).sort(),
    alone: of(["alone"]).sort(),
  };
};
const shown = (
  f: { readonly task: string; readonly only: string },
  jobs: readonly { readonly name: string; readonly waits: readonly string[] }[],
) => {
  const of = (name: string) => jobs.find((job) => job.name === name)!.waits.toSorted();
  return { task: of(f.task), alone: of(f.only) };
};

// Plants: read an ended, a moved or a held step, or one whose exit is not saved yet; keep a step that came back as moved; read the first step alone; skip the access check of a step's room.
for (const turn of fates.keys())
  it.effect.prop(
    "W5 a reader sees the reasons of exactly the live steps they may read, and a reason goes with its step: turn " +
      turn,
    reasons,
    ({ why, ...draw }) =>
      Effect.gen(function* () {
        const f = yield* waiting(draw);
        const fate = (seat: Seat) => fates[(seats.indexOf(seat) + turn) % fates.length]!;
        const look = Effect.fnUntraced(function* (
          live: (seat: Seat) => boolean,
          list: ReturnType<typeof f.inspect | typeof f.answered> = f.inspect(),
        ) {
          f.ran.length = 0;
          const { jobs } = yield* list;
          expect(shown(f, jobs)).toEqual(expected(why, live));
          // The program of a step with no line here is not even asked.
          expect(new Set(f.ran.filter((seat) => seat !== undefined))).toEqual(
            new Set(seats.filter(live)),
          );
          return jobs;
        });
        expect(yield* look(() => false)).toMatchObject([
          { next: "send input" },
          { next: "send input" },
        ]);
        for (const seat of seats) yield* f.tell(seat, why[seat]);
        expect(yield* look(() => true)).toMatchObject([{ next: "wait" }, { next: "wait" }]);
        for (const seat of seats) yield* f.meet(seat, fate(seat));
        const stays = (seat: Seat) => fate(seat) === "waits" || fate(seat) === "returns";
        yield* look(stays);
        // The steps met their fates one by one, so those after this one still waited when it answered.
        for (const [i, seat] of seats.entries())
          if (fate(seat) === "answers")
            yield* look((s) => seats.indexOf(s) > i || (s !== seat && stays(s)), f.answered(seat));
        yield* f.hide;
        const jobs = yield* look((seat) => seat !== "secret" && seat !== "buried" && stays(seat));
        expect(jobs.find(({ name }) => name === f.task)!.children).toHaveLength(5);
      }).pipe(Effect.scoped),
    depth,
  );

/** Moves the clock once this many outputs have begun and wait. What is still not there then comes only with more time. */
const passes = Effect.fnUntraced(function* (
  { work }: Effect.Success<ReturnType<typeof waiting>>,
  begun: number,
  time: Duration.Input,
) {
  yield* until(Effect.sync(() => work.begun >= begun));
  yield* quiet;
  yield* TestClock.adjust(time);
});

/** What this list gives by now, with no more time on the clock. */
const comesOut = Effect.fnUntraced(function* <A, E>(list: Fiber.Fiber<A, E>) {
  const found = yield* settled(Fiber.join(list));
  expect(Option.isSome(found), "the list has ended").toBe(true);
  return Option.getOrThrow(found);
});

// Plants: let the failure out; put its cause in the log; let an output take as long as it wants.
for (const turn of faults.keys())
  it.effect.prop(
    "W6 a step whose words or output go wrong says nothing, the rest of the list stands, and no log holds its data: turn " +
      turn,
    reasons,
    ({ why, ...draw }) =>
      Effect.gen(function* () {
        const f = yield* waiting(draw);
        for (const seat of seats) yield* f.tell(seat, why[seat]);
        const whole = yield* f.inspect();
        // One of the steps stays well.
        const well = seats[turn % seats.length]!;
        for (const [i, seat] of seats.entries())
          if (seat !== well) f.broken.set(seat, faults[(i + turn) % faults.length]!);
        const lines: unknown[] = [];
        const logger = Logger.map(Logger.formatStructured, (line) => {
          lines.push(line);
        });
        f.work.begun = 0;
        const list = yield* Effect.forkChild(
          f.inspect().pipe(Effect.provide(Logger.layer([logger]))),
        );
        yield* passes(f, seats.length, "1 second");
        const { jobs, ...rest } = yield* comesOut(list);
        const { jobs: before, ...others } = whole;
        expect(rest).toEqual(others);
        const plain = (all: typeof jobs) => all.map((job) => ({ ...job, waits: [], next: "" }));
        expect(plain(jobs)).toEqual(plain(before));
        expect(shown(f, jobs)).toEqual(expected(why, (seat) => seat === well));
        const at = (seat: Seat) =>
          seat === "alone"
            ? { program: "service", version: version(3) }
            : seat === "secret"
              ? { program: "/packs/sample/private/guarded", version: version(4) }
              : { program: "/packs/sample/waiter", version: version(1) };
        const bad = seats.filter((seat) => seat !== well);
        expect(lines).toHaveLength(bad.length);
        expect(lines).toEqual(
          expect.arrayContaining(
            bad.map((seat) =>
              expect.objectContaining({ level: "WARN", annotations: at(seat), cause: undefined }),
            ),
          ),
        );
        expect(JSON.stringify([lines, jobs])).not.toContain(sentinel);
      }).pipe(Effect.scoped),
    depth,
  );

const inTask = ["first", "second", "deep", "secret", "buried"] as const;
// Plants: ask one step after the other, or one job after the other; keep the lines as they come in.
it.effect.prop(
  "W6 steps whose output never ends take one second of the list together, and the other lines keep their order",
  { ...draws, stuck: Schema.Literals(inTask) },
  ({ stuck, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* waiting(draw);
      for (const seat of seats) yield* f.tell(seat, [seat]);
      const lines = Effect.map(f.inspect(), ({ jobs }) => jobs.map(({ waits }) => waits));
      const [task, alone] = yield* lines;
      expect([task!.toSorted(), alone]).toEqual([inTask.toSorted(), ["alone"]]);
      for (const seat of [stuck, "alone"] as const) f.broken.set(seat, "output never ends");
      // The first line of the list comes in last.
      for (const [i, seat] of task!.entries()) f.slow.set(seat as Seat, 900 - i * 100);
      f.work.begun = 0;
      const list = yield* Effect.forkChild(lines);
      yield* passes(f, seats.length, "999 millis");
      expect(yield* settled(Fiber.join(list), 50)).toEqual(Option.none());
      yield* TestClock.adjust("1 milli");
      expect(yield* comesOut(list)).toEqual([task!.filter((seat) => seat !== stuck), []]);
    }).pipe(Effect.scoped),
  depth,
);

// Plants: ask all steps at once; work out a step's output when its script looks for events.
it.effect.prop(
  "W6 a list of many steps works out eight outputs at once and no more",
  { ...draws, more: Schema.Literals([3, 10]) },
  ({ more, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* waiting(draw);
      for (const seat of seats) yield* f.tell(seat, [seat]);
      yield* f.crowd(more);
      for (const seat of seats) f.broken.set(seat, "output never ends");
      Object.assign(f.work, { most: 0, begun: 0 });
      // Every script looks at its steps now, and only the list may ask for an output.
      yield* TestClock.adjust("10 seconds");
      yield* still;
      expect(f.work).toEqual({ now: 0, most: 0, begun: 0 });
      const list = yield* Effect.forkChild(f.inspect());
      const all = seats.length + more;
      yield* passes(f, 8, "1 second");
      expect(yield* settled(Fiber.join(list), 50)).toEqual(Option.none());
      yield* passes(f, all, "1 second");
      const { jobs } = yield* comesOut(list);
      expect(jobs.map(({ waits }) => waits)).toEqual(jobs.map(() => []));
      expect(f.work).toEqual({ now: 0, most: 8, begun: all });
    }).pipe(Effect.scoped),
  depth,
);

// Plants: work out the output of every step; run an output with the services of whoever asks.
it.effect.prop(
  "W7 the list runs no output of a program without wait words nor of a job nobody asked for, hands an output nothing of the asker, and writes nothing",
  reasons,
  ({ why, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* waiting(draw);
      for (const seat of seats) yield* f.tell(seat, why[seat]);
      const quiet = [...f.quiet];
      const before = yield* history(f.ledger);
      f.ran.length = 0;
      expect(shown(f, (yield* f.inspect()).jobs)).toEqual(expected(why, () => true));
      expect(f.quiet).toEqual(quiet);
      f.ran.length = 0;
      yield* f.inspect({ job: f.only });
      expect(new Set(f.ran)).toEqual(new Set(["alone"]));
      expect(f.handed).toEqual([]);
      expect(yield* history(f.ledger)).toEqual(before);
    }).pipe(Effect.scoped),
  depth,
);
