import { expect, it } from "@effect/vitest";
import type { Traced } from "@kalfa/fabsh";
import { HumanId, Sender, Sheet } from "@kalfa/identity";
import { Process } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Exit, Option, Schema, Scope } from "effect";

import { type Borrowed, chosen, resolve } from "./Bindings.ts";
import { source, version } from "./Pack.test-support.ts";
import { read } from "./Send.test-support.ts";
import type { Report } from "./StartLedger.ts";
import { contract, file, flow, key, lab, name } from "./Startup.test-support.ts";
import { openStartup, prepareStartup, StartupHost } from "./startup.ts";
import { depth, draws } from "./Tree.test-support.ts";
import { stamped } from "./Writers.ts";

type Job = NonNullable<Report["actual"]>;

/** The end of one step, with what it saved. The row also holds the state it began with, which says nothing about its end. */
const Ended = Schema.Struct({
  record: Schema.Struct({
    msg: Schema.Struct({
      _tag: Schema.Literal("step_ok"),
      cmd: Schema.Struct({ id: Schema.String }),
      value: Schema.Struct({
        writes: Schema.Struct({ "binding-wait": Schema.Struct({ waiting: Schema.Boolean }) }),
      }),
    }),
  }),
});

/** A later build of the shared service, which answers the script's request or does not. */
const build = Effect.fnUntraced(function* (n: number, serves: boolean) {
  const load = Effect.succeed({
    ...source("config", "config", [], serves ? [contract] : []),
    version: version(n),
  });
  const { entries } = yield* prepareStartup({
    packs: [],
    restart: ProcessLedger.restartAfter([]),
    changes: [
      { _tag: "added", parent: "etc", entry: { kind: "program", name: "config", id: version(n) } },
    ],
    direct: [{ room: "etc", path: "/etc/config", version: version(n), load }],
  });
  return entries.get("/etc/config")!;
});

const drive = Effect.fnUntraced(function* (f: Effect.Success<ReturnType<typeof lab>>) {
  const client = Sender.cases.command.make({
    actsFor: HumanId.make("member"),
    key: (yield* Sheet.make(Sheet.Label.make("command"))).key,
  });
  const human = yield* stamped(f.raw, [client]);
  const outer = yield* Effect.scope;
  const open = Effect.gen(function* () {
    const scope = yield* Scope.fork(outer);
    const project = yield* openStartup.pipe(
      Effect.provideService(StartupHost, f.host),
      Scope.provide(scope),
    );
    return { scope, project };
  });
  let live = yield* open;
  let serial = 0;
  const reopen = Effect.gen(function* () {
    yield* Scope.close(live.scope, Exit.void);
    live = yield* open;
  });
  const deploy = (text: string) =>
    Effect.suspend(() => live.project.deploy(file("start" + serial++, text)));
  /** Starts the job from its own start line and returns what the project reported for it. */
  const launch = Effect.fnUntraced(function* (text: string) {
    return (yield* deploy(text)).find((report) => report.name === "mine")!;
  });
  const change = Effect.fnUntraced(function* (service: Job, from: number, to: number) {
    const answer = yield* live.project.changeService({
      request: key("change" + serial++),
      name: service.name,
      id: service.id,
      registration: "/etc/config",
      from: version(from),
      to: version(to),
    });
    expect(answer._tag).toBe("selected");
  });
  const journal = (job: Job) => read(f.ledger, "journal/" + job.name + "#" + job.id);
  /** Wakes the job and says what it did with that wake: started its step, waits, or refused. */
  const woken = Effect.fnUntraced(function* (job: Job) {
    const wake = key("wake" + serial++);
    yield* human.runner.append("inbox/mine", wake, { type: "message", body: { _tag: "@wake" } });
    const step = ProcessLedger.streamOf(name("flow/" + job.id + "/0"));
    const deadline = performance.now() + 20_000;
    while (performance.now() < deadline) {
      if ((yield* read(f.ledger, step)).length) return "started";
      const rows = (yield* journal(job)).map(({ body }) => body);
      if (rows.some((body) => JSON.stringify(body).includes("BindingRefused"))) return "refused";
      const end = rows.filter(Schema.is(Ended)).find(({ record }) => record.msg.cmd.id === wake);
      if (end?.record.msg.value.writes["binding-wait"].waiting) return "waits";
      yield* Effect.promise(() => new Promise((done) => setTimeout(done, 20)));
    }
    return "stuck";
  });
  return { change, deploy, launch, reopen, woken };
});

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
