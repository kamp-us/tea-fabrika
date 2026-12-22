// The laws of ticket 4204: one project host starts the programs of its start file and those of its rooms.
// Each generator counts the cases it reached, so a guard behind another guard is tested too.
import { expect, it } from "@effect/vitest";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Arbitrary, Effect, Fiber, Option, Schema } from "effect";
import { TestClock } from "effect/testing";

import {
  acts,
  causes,
  depth,
  kinds,
  lab,
  nameOf,
  placesOf,
  statuses,
} from "./ProjectStart.test-support.ts";
import { read } from "./Send.test-support.ts";
import { draws } from "./Tree.test-support.ts";

const oneOf = <const A extends readonly (string | number)[]>(values: A) =>
  Arbitrary.schema(Schema.Literals(values));
const programNames = ["ci", "board", "notes"] as const;
const recheck = Schema.decodeUnknownSync(ProcessLedger.Settings)(ProcessLedger.defaults).recheck;

it.effect.prop(
  "L2 property: a start file's claim is stamped as the project, and a room's as the person who asked",
  { ...draws, ...kinds },
  ({ shift, more, ...draw }) =>
    Effect.gen(function* () {
      const { names, places, lines } = placesOf(shift, more);
      const f = yield* lab(draw, { names });
      const { reports, jobs } = yield* Effect.scoped(
        Effect.gen(function* () {
          const p = yield* f.open([f.guest]);
          const jobs = [];
          for (const [i, name] of names.entries())
            if (places[i] !== "file") jobs.push(yield* p.job(name, "job" + i));
          return { jobs, reports: yield* p.deploy(f.file("first", lines)) };
        }),
      );
      expect(reports.map((r) => r.status)).toEqual(lines.map(() => "started"));
      const project = {
        writer: { _tag: "runner" },
        identity: { _tag: "project", project: f.project, program: "root" },
      };
      for (const { actual } of reports) {
        const claim = (yield* f.rowsOf(actual!.name)).filter((row) => row.type === "starting");
        expect(claim).toHaveLength(1);
        expect(claim[0]!.metadata).toMatchObject(project);
      }
      for (const { name } of jobs) {
        const claim = (yield* f.rowsOf(name)).filter((row) => row.type === "starting");
        expect(claim).toHaveLength(1);
        expect(claim[0]!.metadata).toMatchObject({
          writer: { _tag: "runner" },
          identity: { _tag: "stamped", senders: [f.guest] },
        });
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "L3 property: a child that a start file's program starts is refused, and leaves no claim",
  draws,
  Effect.fnUntraced(function* (draw) {
    // Its own name, another line's name, a room step's name and a free one.
    for (const child of ["ci", "later", "steps/x", "leaf" + draw.id])
      yield* Effect.gen(function* () {
        const f = yield* lab(draw, {
          names: ["ci", "board"],
          own: { what: "child", by: "init", peer: nameOf("peer"), child: nameOf(child) },
        });
        const p = yield* f.open();
        const reports = yield* p.deploy(
          f.file("first", ["summon board as peer", "summon ci as ci", "summon board as later"]),
        );
        const first = statuses(reports);
        expect(first.get(nameOf("ci"))?.status).toBe("started");
        expect(first.get(nameOf("later"))?.status).toBe("started");
        expect(f.seen.own).toEqual([child === "ci" ? '"already_present"' : '"not_started"']);
        expect(f.seen.inits).toEqual(["board", "ci", "board"]);
        const claims = (yield* f.rowsOf(child)).filter((row) => row.type === "starting");
        expect(claims).toHaveLength(child === "ci" || child === "later" ? 1 : 0);
        for (const claim of claims)
          expect(claim.body).toMatchObject({ parent: { process: "root", id: f.root } });
      }).pipe(Effect.scoped);
  }),
  depth,
);

it.effect.prop(
  "L4 property: one program from the file and from a room runs twice, with two ids that survive a reopen",
  { ...draws, count: oneOf([1, 2]), roomFirst: Arbitrary.schema(Schema.Boolean) },
  ({ count, roomFirst, ...draw }) =>
    Effect.gen(function* () {
      const names = programNames.slice(0, count);
      // Only a person with access to the program's own room may send to the file's copy.
      const f = yield* lab(draw, { names, limited: true });
      const lines = names.map((name) => "summon " + name + " as " + name);
      const both = yield* Effect.scoped(
        Effect.gen(function* () {
          const p = yield* f.open([f.host]);
          const deploy = p.deploy(f.file("first", lines));
          const jobs = Effect.forEach(names, (name, i) => p.job(name, "job" + i));
          const [rooms, reports] = roomFirst
            ? [yield* jobs, yield* deploy]
            : yield* Effect.map(Effect.all([deploy, jobs]), ([a, b]) => [b, a] as const);
          expect(reports.map((r) => r.status)).toEqual(names.map(() => "started"));
          return [...rooms, ...reports.map((r) => r.actual!)];
        }),
      );
      expect(new Set(both.map((process) => process.id)).size).toBe(2 * count);
      const p = yield* f.open([f.host]);
      expect((yield* p.deploy(f.file("second", lines))).map((r) => r.status)).toEqual(
        names.map(() => "running"),
      );
      for (const { name, id } of both)
        expect(Option.getOrThrow(yield* p.registry.whereis(name)).id).toBe(id);
      for (const [i, to] of both.entries()) {
        expect((yield* p.work(to, i))._tag).toBe("accepted");
      }
      yield* Effect.repeat(
        Effect.sync(() => f.seen.work.length),
        { until: (n) => n >= both.length },
      );
      expect(f.seen.work.map((w) => w.process).toSorted()).toEqual(
        both.map((process) => process.id).toSorted(),
      );
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "L13 property: a start file's process gets the same answers whoever opens the project, and never the opener's access",
  draws,
  Effect.fnUntraced(function* (draw) {
    for (const by of causes)
      for (const what of acts) {
        // One opener may use the room and the other may not. Nothing the process gets may tell them apart.
        const seen = yield* Effect.forEach([true, false], (access) =>
          Effect.gen(function* () {
            const f = yield* lab(draw, {
              names: ["ci", "board"],
              own: { what, by, peer: nameOf("peer"), child: nameOf("leaf-child") },
              limited: true,
            });
            const { room } = f;
            const p = yield* f.open([access ? f.host : f.guest]);
            const deploy = yield* p
              .deploy(f.file("first", ["summon board as peer", "summon ci as ci"]))
              .pipe(Effect.forkScoped);
            const reports =
              by === "init"
                ? yield* Fiber.join(deploy)
                : yield* Effect.gen(function* () {
                    // Main holds an init that asks for a timer. Give it many looks, and it is still held.
                    yield* Effect.repeat(
                      Effect.sync(() => f.seen.inits.length),
                      { until: (n) => n === 2 },
                    );
                    for (let i = 0; i < 20; i++) yield* TestClock.adjust(recheck);
                    expect(deploy.pollUnsafe()).toBeUndefined();
                    return [];
                  });
            const peer = Option.getOrThrow(yield* p.registry.whereis(nameOf("peer"))).id!;
            const own = [...f.seen.own];
            // A person with access is still served, under that person's own stamp, whoever opened the project.
            const person = yield* p.connect([f.host]);
            const target =
              by === "init" ? reports[1]!.actual! : { name: nameOf("peer"), id: peer, room };
            expect((yield* person.work(target, 1))._tag).toBe("accepted");
            yield* Effect.repeat(
              Effect.sync(() => f.seen.work.length),
              { until: (n) => n > 0 },
            );
            expect(f.seen.work).toMatchObject([
              { process: target.id, n: 1, metadata: { identity: { senders: [f.host] } } },
            ]);
            const outsider = yield* p.connect([f.guest]);
            expect((yield* outsider.work(target, 2))._tag).toBe("refused");
            const streams = ["inbox/peer", "processes/leaf-child", "processes/ci", "outputs/ci"];
            const rows = yield* Effect.forEach(streams, (stream) => read(f.ledger, stream));
            // Nothing of its own is written with the opener's authority behind it.
            for (const row of rows.flat())
              if (row.metadata.initiator !== undefined)
                expect(row.metadata.initiator).toMatchObject({ identity: { senders: [f.host] } });
            return {
              own,
              reports: reports.map((r) => r.status),
              types: rows.map((list) => list.map((row) => row.type)),
            };
          }).pipe(Effect.scoped),
        );
        expect(seen[0]).toEqual(seen[1]);
        const kept = { send: "failed", child: '"not_started"', follow: "failed", output: "null" };
        expect(seen[0]!.own).toEqual(by === "timer" ? [] : [kept[what]]);
      }
  }),
  depth,
);
