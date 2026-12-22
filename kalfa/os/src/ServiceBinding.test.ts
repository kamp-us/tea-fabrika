import { expect, it } from "@effect/vitest";
import type { Traced } from "@kalfa/fabsh";
import { Process } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Option, Result } from "effect";
import { TestClock } from "effect/testing";

import { type Borrowed, chosen, resolve } from "./Bindings.ts";
import { version } from "./Pack.test-support.ts";
import { read } from "./Send.test-support.ts";
import { build, drive } from "./ServiceBinding.test-support.ts";
import { flow, key, lab, name, stop } from "./Startup.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

const board = "from . use config\nsummon config as board\n";
const tickets = board + "from /packs/fabrika use sync_tickets\n";
const direct = tickets + "summon sync_tickets with { provider: @board } as mine";
const relay = board + "from /packs/fabrika use relay\n";
const nested = relay + "summon relay with { provider: @board } as mine";

// How the script's host names the role: the first version, no program, or the version the launch will choose.
for (const role of ["first version", "no program", "chosen version"] as const) {
  const world = Effect.fnUntraced(function* (n: number) {
    const builds = [yield* build(2, true), yield* build(3, true)];
    const f = yield* lab(n, 0, role === "no program" ? "unmapped" : "script", false, {
      builds,
      ...(role === "chosen version" ? { named: version(2) } : {}),
    });
    const driven = yield* drive(f);
    const service = (yield* driven.deploy(tickets))[0]!.actual!;
    yield* driven.change(service, 1, 2);
    const report = yield* driven.launch(direct);
    expect(report).toMatchObject({ status: "started" });
    yield* driven.reopen;
    return { ...driven, service, job: report.actual! };
  });

  // Plant: judge the launch by the project's version of the role, or by the version serving now.
  it.effect.prop(
    `J1 property: a job waits, also after a reopen, once its service leaves the version its launch chose (${role})`,
    draws,
    ({ id }) =>
      Effect.gen(function* () {
        const { change, job, reopen, service, woken } = yield* world(id);
        yield* change(service, 2, 3);
        expect(yield* woken(job)).toBe("waits");
        yield* reopen;
        expect(yield* woken(job)).toBe("waits");
      }).pipe(Effect.scoped),
    depth,
  );

  it.effect.prop(
    `J2 property: a job launched on the second version starts on it after a reopen (${role})`,
    draws,
    ({ id }) =>
      Effect.gen(function* () {
        const { job, woken } = yield* world(id);
        expect(yield* woken(job)).toBe("started");
      }).pipe(Effect.scoped),
    depth,
  );
}

const relayed = Effect.fnUntraced(function* (n: number) {
  const builds = [yield* build(2, false), yield* build(3, true)];
  const driven = yield* drive(yield* lab(n, 0, "relay", false, { builds }));
  return { ...driven, service: (yield* driven.deploy(relay))[0]!.actual! };
});

// Plant: check the start line against the version the service first started with.
it.effect.prop(
  "J4 property: a start line is checked against what the service serves now",
  draws,
  ({ id }) =>
    Effect.gen(function* () {
      const { change, launch, service, woken } = yield* relayed(id);
      yield* change(service, 1, 2);
      expect(yield* launch(nested)).toMatchObject({ status: "refused" });
      yield* change(service, 2, 3);
      const report = yield* launch(nested);
      expect(report).toMatchObject({ status: "started" });
      expect(yield* woken(report.actual!)).toBe("started");
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "J5 property: a nested need waits while the service does not serve it and goes on when it does",
  draws,
  ({ id }) =>
    Effect.gen(function* () {
      const { change, launch, service, woken } = yield* relayed(id);
      const report = yield* launch(nested);
      yield* change(service, 1, 2);
      expect(yield* woken(report.actual!)).toBe("waits");
      yield* change(service, 2, 3);
      expect(yield* woken(report.actual!)).toBe("started");
    }).pipe(Effect.scoped),
  depth,
);

// Plant: keep the project's program and version for a process that has neither.
it.effect.prop(
  "J6 property: a chosen process that was started without a version stands",
  draws,
  ({ id }) =>
    Effect.gen(function* () {
      const f = yield* lab(id);
      const project = yield* f.open;
      const shared = name("shared");
      yield* project.registry.start(
        { name: shared, room: "public", role: "flow", program: flow },
        {
          id: "room",
          root: f.root,
          caller: { name: "root", pid: Process.Pid.make("caller") },
        },
      );
      const started = Option.getOrThrow(yield* project.registry.whereis(shared));
      const use: Traced = {
        role: "changes",
        path: [],
        requirement: { _tag: "actor", role: "changes", program: "/etc/config", version: "1" },
        choice: { _tag: "outstanding" },
      };
      const entry: Borrowed = {
        _tag: "process",
        role: "changes",
        to: { name: shared, id: started.id!, room: "public", computer: f.host.computer.place },
      };
      const answer = yield* f.ledger.transaction((tx) =>
        resolve(tx, entry, chosen(tx, entry, use), undefined, () => undefined),
      );
      expect(answer).toMatchObject({ _tag: "ready" });
    }).pipe(Effect.scoped),
  depth,
);

const provider = "from . use config\nsummon config as provider\n";
/** Start lines of one job. Without `with`, the role means the program the project names for it. */
const lines = {
  with: { service: board, job: direct },
  plain: {
    service: provider,
    job: provider + "from /packs/fabrika use sync_tickets\nsummon sync_tickets as mine",
  },
} as const;
const kinds = ["with", "plain"] as const;
/** A project whose service runs, which names `named` for the script's role. */
const bound = Effect.fnUntraced(function* (n: number, kind: keyof typeof lines, named = 1) {
  const builds = [yield* build(2, true), yield* build(3, true)];
  const f = yield* lab(n, 0, "script", false, { builds, named: version(named) });
  const other = lab(n, 0, "script", false, { builds, named: version(2) });
  const driven = yield* drive(f);
  const service = (yield* driven.deploy(lines[kind].service))[0]!.actual!;
  /** Runs this once the job's choice is saved and before the job starts. */
  const between = (act: Effect.Effect<void>) => {
    const { change } = f.state;
    f.state.change = (tx) => ({
      ...tx,
      append: (stream, id, row, ...rest) => {
        if (stream === "os/startup" && row.type === "requested") {
          f.state.change = change;
          f.state.ack = Effect.suspend(() => {
            f.state.ack = Effect.void;
            return act;
          });
        }
        return tx.append(stream, id, row, ...rest);
      },
    });
  };
  return { ...driven, between, f, other, service };
});

for (const kind of kinds)
  for (const cut of ["and the job started", "and the host stopped there"] as const)
    // Plant: judge the job by the version the service ran when the job started, not when its choice was saved.
    it.effect.prop(
      `J3 property: a job whose service switched after its choice was saved waits against one deadline and goes on when that version returns (${kind}, ${cut})`,
      draws,
      ({ id, order }) =>
        Effect.gen(function* () {
          const w = yield* bound(id, kind);
          const to = order ? 2 : 3;
          const text = lines[kind].job;
          const moved = w.change(w.service, 1, to);
          if (cut === "and the job started") w.between(Effect.orDie(moved));
          else {
            w.between(Effect.die("stopped"));
            expect((yield* Effect.exit(w.deploy(text)))._tag).toBe("Failure");
            yield* w.reopen;
            yield* moved;
          }
          const job = (yield* w.launch(text)).actual!;
          expect(yield* w.woken(job)).toBe("waits");
          yield* w.reopen;
          expect(yield* w.woken(job)).toBe("waits");
          yield* w.change(w.service, to, 1);
          expect(yield* w.woken(job)).toBe("started");
          expect((yield* w.deadlines(job)).size).toBe(1);
        }).pipe(Effect.scoped),
      depth,
    );

for (const kind of kinds)
  for (const running of [false, true])
    // Plants: save an explicit choice only when it is not the project's program; refuse a line with no `with` whatever its service did;
    // let one through because its service had switched before it was launched.
    it.effect.prop(
      `J7 property: when the project names another version, a job whose service switched waits until its own version returns, and without a switch only an explicit choice stands (${kind}, ${running ? "running" : "not running"})`,
      draws,
      ({ id }) =>
        Effect.forEach(
          [true, false].flatMap((moved) => [true, false].map((earlier) => ({ moved, earlier }))),
          ({ moved, earlier }) =>
            Effect.gen(function* () {
              const w = yield* bound(id, kind);
              const label = JSON.stringify({ moved, earlier });
              if (earlier) {
                yield* w.change(w.service, 1, 3);
                yield* w.change(w.service, 3, 1);
              }
              const job = (yield* w.launch(lines[kind].job)).actual!;
              if (!earlier) {
                const rows = yield* read(w.f.ledger, ProcessLedger.streamOf(job.name));
                const start = rows.find((row) => row.type === "starting")?.body as {
                  args: { borrowed: unknown };
                };
                // The same bytes as a launch saved before a service could switch.
                expect(start.args.borrowed).toEqual([
                  {
                    role: "provider",
                    name: w.service.name,
                    id: w.service.id,
                    room: "etc",
                    computer: w.f.host.computer.place,
                  },
                ]);
              }
              if (running) expect(yield* w.woken(job), label).toBe("started");
              if (moved) yield* w.change(w.service, 1, 2);
              yield* w.renamed(yield* w.other);
              const first = yield* w.woken(job);
              if (!moved) {
                expect(first, label).toBe(kind === "with" ? "started" : "refused");
                return;
              }
              expect(first, label).toBe("waits");
              yield* w.change(w.service, 2, 1);
              expect(yield* w.woken(job), label).toBe("started");
              yield* w.change(w.service, 1, 2);
              expect(yield* w.woken(job), label).toBe("waits");
              expect((yield* w.deadlines(job)).size, label).toBe(1);
            }).pipe(Effect.scoped),
          { discard: true },
        ),
      depth,
    );

for (const kind of kinds)
  // Plant: leave the saved change out of what a nested launch takes from its caller's.
  it.effect.prop(
    `J8 property: a nested script keeps the version its outer launch saved (${kind})`,
    draws,
    ({ id }) =>
      Effect.gen(function* () {
        const w = yield* bound(id, kind, 2);
        const start = kind === "with" ? "with { provider: @board } " : "";
        const text =
          lines[kind].service + `from /packs/fabrika use outer\nsummon outer ${start}as mine`;
        yield* w.change(w.service, 1, 2);
        w.between(Effect.orDie(w.change(w.service, 2, 3)));
        const outer = (yield* w.launch(text)).actual!;
        expect(yield* w.woken(outer)).toBe("waits");
        yield* w.change(w.service, 3, 2);
        expect(yield* w.woken(outer)).toBe("started");
        const step = name("flow/" + outer.id + "/0");
        const facts = yield* w.f.ledger.transaction((tx) => ProcessLedger.registration(tx, step));
        const nested = { name: step, id: Result.getOrThrow(facts).holder!.id! };
        yield* w.change(w.service, 2, 3);
        expect(yield* w.woken(nested)).toBe("waits");
        yield* w.reopen;
        expect(yield* w.woken(nested)).toBe("waits");
        yield* w.change(w.service, 3, 2);
        expect(yield* w.woken(nested)).toBe("started");
        expect((yield* w.deadlines(outer, nested)).size).toBe(1);
      }).pipe(Effect.scoped),
    depth,
  );

for (const kind of kinds)
  // Plant: wait for the launch's version also when another process of the program holds the name.
  it.effect.prop(
    `J9 property: after a switch, a process of the same program under a new id takes the role on any version (${kind})`,
    draws,
    ({ id, order }) =>
      Effect.gen(function* () {
        const w = yield* bound(id, kind);
        const job = (yield* w.launch(lines[kind].job)).actual!;
        yield* w.change(w.service, 1, 2);
        expect(yield* w.woken(job)).toBe("waits");
        yield* stop(w.project(), w.f.root, w.service);
        const again = yield* w.project().use(key("again"), [w.service.name]);
        if (again._tag !== "ready") return yield* Effect.die(again);
        yield* w.change(again.starts[0]!, 1, 3);
        if (order) yield* w.renamed(yield* w.other);
        expect(yield* w.woken(job)).toBe("started");
      }).pipe(Effect.scoped),
    depth,
  );

// Plant: look for a script's events alone, and never at the version its service runs.
it.effect.prop(
  "I15 property: a switch asked for a script job is refused and leaves the job as it was, and when its service switches instead the next look tells the job once, which then waits, is not told again, and goes on when its version is back",
  draws,
  ({ id }) =>
    Effect.gen(function* () {
      const f = yield* lab(id, 0, "script", false, {
        builds: [yield* build(2, true), yield* build(3, true)],
      });
      const w = yield* drive(f);
      const service = (yield* w.deploy(tickets))[0]!.actual!;
      const job = (yield* w.launch(direct)).actual!;
      expect(yield* w.woken(job)).toBe("started");
      const settle = Effect.repeat(Effect.yieldNow, { times: 300 });
      const look = Effect.andThen(TestClock.adjust("10 seconds"), settle);
      const saved = Effect.all({
        facts: read(f.ledger, ProcessLedger.streamOf(job.name)),
        journal: read(f.ledger, "journal/" + job.name + "#" + job.id),
        inbox: read(f.ledger, "inbox/" + job.name),
      });
      yield* settle;
      const before = yield* saved;
      const change = {
        request: key("other"),
        name: job.name,
        id: job.id,
        registration: before.facts.flatMap(({ type, body }) =>
          type === "starting" ? [(body as { program: string }).program] : [],
        )[0]!,
        from: job.version,
        to: version(2),
      };
      expect((yield* w.project().changeService(change))._tag).toBe("refused");
      yield* Effect.repeat(look, { times: 9 });
      expect(yield* saved).toEqual(before);

      yield* w.change(service, 1, 2);
      yield* look;
      const waits = yield* saved;
      expect(waits.inbox.length).toBe(before.inbox.length + 1);
      expect((yield* w.deadlines(job)).size).toBe(1);
      // The wait checks its service by itself, and only that is saved until the service is back.
      yield* Effect.repeat(look, { times: 2 });
      expect((yield* saved).inbox).toEqual(waits.inbox);
      yield* w.change(service, 2, 1);
      expect(yield* w.woken(job)).toBe("started");
      yield* settle;
      const after = yield* saved;
      yield* Effect.repeat(look, { times: 9 });
      expect(yield* saved).toEqual(after);
    }).pipe(Effect.scoped),
  depth,
);
