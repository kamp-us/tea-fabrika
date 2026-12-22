import { expect, it } from "@effect/vitest";
import { ProjectId } from "@kalfa/identity";
import { EntryId, Ledger, type Entry, type Transaction, Position, Revision } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { Effect, Equal, Option, Schema } from "effect";

import { at, ended, endings } from "./Follow.test-support.ts";
import { setup as mentions } from "./Mentions.test-support.ts";
import { history, inputs, interrupt } from "./Posts.test-support.ts";
import { missingReply } from "./Requests.test-support.ts";
import { decisions, direct, setup } from "./RoomFlow.test-support.ts";
import { network } from "./Routing.test-support.ts";
import { setup as script, send } from "./ScriptOrder.test-support.ts";
import { id, read, wrap } from "./Send.test-support.ts";
import { commands } from "./Send.ts";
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
