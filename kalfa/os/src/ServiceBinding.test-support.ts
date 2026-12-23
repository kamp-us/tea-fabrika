import { expect } from "@effect/vitest";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Exit, Schema, Scope } from "effect";

import type { Answers } from "./Defaults.ts";
import { source, version } from "./Pack.test-support.ts";
import { read } from "./Send.test-support.ts";
import type { Report } from "./StartLedger.ts";
import { contract, file, key, lab, name } from "./Startup.test-support.ts";
import { openStartup, prepareStartup, StartupHost } from "./startup.ts";

export type Job = NonNullable<Report["actual"]>;

/** The end of one step, with what it saved. The row also holds the state it began with, which says nothing about its end. */
const Ended = Schema.Struct({
  record: Schema.Struct({
    msg: Schema.Struct({
      _tag: Schema.Literal("step_ok"),
      cmd: Schema.Struct({ id: Schema.String }),
      value: Schema.Struct({
        writes: Schema.Struct({
          "binding-wait": Schema.optionalKey(
            Schema.Struct({
              waiting: Schema.Boolean,
              deadline: Schema.Int,
              opening: Schema.optionalKey(Schema.Boolean),
            }),
          ),
        }),
      }),
    }),
  }),
});
export const ended = Schema.is(Ended);

/** A later build of the shared service, which answers the script's request or does not. */
export const build = Effect.fnUntraced(function* (n: number, serves: boolean) {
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

/** Opens a project and drives its service and its job, across restarts. */
export const drive = Effect.fnUntraced(function* (f: Effect.Success<ReturnType<typeof lab>>) {
  const outer = yield* Effect.scope;
  let { host } = f;
  const open = Effect.gen(function* () {
    const scope = yield* Scope.fork(outer);
    const project = yield* openStartup.pipe(
      Effect.provideService(StartupHost, host),
      Scope.provide(scope),
    );
    return { scope, project };
  });
  let live = yield* open;
  let serial = 0;
  /** Does this work while the project is closed, then opens it again. */
  const closedFor = <A, E, R>(work: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      yield* Scope.close(live.scope, Exit.void);
      const answer = yield* work;
      live = yield* open;
      return answer;
    });
  const reopen = closedFor(Effect.void);
  /** Opens the project again with the programs another build of it names. */
  const renamed = (other: typeof f) => {
    const { installation, replacements = [] } = other.host;
    host = { ...host, installation, replacements };
    return reopen;
  };
  const deploy = (text: string, answers?: Answers) =>
    Effect.suspend(() =>
      live.project.deploy({ ...file("start" + serial++, text), ...(answers && { answers }) }),
    );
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
  const journal = (job: Pick<Job, "name" | "id">) =>
    Effect.map(read(f.ledger, "journal/" + job.name + "#" + job.id), (rows) =>
      rows.map(({ body }) => body),
    );
  /** Wakes the job and says what it did with that wake: went on with its step, waits, or refused. */
  const woken = Effect.fnUntraced(function* (job: Pick<Job, "name" | "id">) {
    const wake = Effect.gen(function* () {
      const id = key("wake" + serial++);
      const message = { type: "message", body: { _tag: "@wake" } };
      yield* f.member.append("inbox/" + job.name, id, message);
      return id;
    });
    const step = read(f.ledger, ProcessLedger.streamOf(name("flow/" + job.id + "/0")));
    const running = (yield* step).length > 0;
    let sent = yield* wake;
    const deadline = performance.now() + 20_000;
    while (performance.now() < deadline) {
      const rows = yield* journal(job);
      if (rows.some((body) => JSON.stringify(body).includes("BindingRefused"))) return "refused";
      const end = rows.filter(ended).find(({ record }) => record.msg.cmd.id === sent);
      const wait = end?.record.msg.value.writes["binding-wait"];
      // The service was still opening after a restart, which says nothing about its version. Ask again.
      if (wait?.waiting && wait.opening) sent = yield* wake;
      else if (wait?.waiting) return "waits";
      // The step's own start can outlast the wake, so its record is enough. A running step's record is older than the wake.
      else if ((end || !running) && (yield* step).length) return "started";
      yield* Effect.promise(() => new Promise((done) => setTimeout(done, 20)));
    }
    return "stuck";
  });
  /** Every deadline these runners of one job have waited against, and the one the job saved. */
  const deadlines = Effect.fnUntraced(function* (...jobs: readonly Pick<Job, "name" | "id">[]) {
    const rows = (yield* Effect.forEach(jobs, journal)).flat().filter(ended);
    const waits = rows.flatMap(({ record }) => record.msg.value.writes["binding-wait"] ?? []);
    const saved = (yield* read(f.ledger, "os/binding-deadlines")).map(
      ({ body }) => (body as { deadline: number }).deadline,
    );
    return new Set([...saved, ...waits.filter((w) => !w.opening).map((w) => w.deadline)]);
  });
  return {
    change,
    closedFor,
    deadlines,
    deploy,
    launch,
    project: () => live.project,
    renamed,
    reopen,
    woken,
  };
});
