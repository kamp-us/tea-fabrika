// `edit` and `verify` as the app installs them: on the real project runner, over the project's own file, as steps of one typed script. What pays is a
// stand-in, and the builder's worktree is a real one.
import { NoSession } from "@kalfa/agents";
import * as edit from "@kalfa/fabrika/work/edit";
import * as verify from "@kalfa/fabrika/work/verify";
import * as Repository from "@kalfa/git/Repository";
import { AgentId, AgentName, Sender } from "@kalfa/identity";
import { Ledger } from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { BranchHosts, Script, SendDoor, Tree, type TurnHosts } from "@kalfa/os";
import { assemble } from "@kalfa/os/build";
import * as Node from "@kalfa/os/node";
import { ProgramVersion } from "@kalfa/os/version";
import { Process, Program } from "@kalfa/program";
import { Context, Deferred, Duration, Effect, Layer, Option, Result } from "effect";
import * as FileSystem from "effect/FileSystem";

import {
  computer,
  database,
  mounted,
  place,
  project,
  publicationsOf,
  read,
  Target,
} from "./CI.test-support.ts";
import { type Closed, TESTS } from "./Edits.test-support.ts";
import { type Builders, installEdits, NoBuilder, rulesOf } from "./Edits.ts";
import { world } from "./EditsReal.test-support.ts";
import { briefs } from "./RoleBriefs.test-support.ts";
import { target } from "./SessionFiles.test-support.ts";
import { memory, request, world as tickets } from "./Tracker.test-support.ts";
import { TicketAdmission, tracker } from "./Tracker.ts";

type Origin = Parameters<Builders<Closed>["issue"]>[0];
const NAME = "/packs/fabrika/build";
/** A job that writes one edit and has it checked. */
const JOB = `from ./work use edit, verify

args    --ticket --by
inputs  write worker.write
outputs verified { edit, check }
        stopped { why }

edit --ticket $ticket --by $by as worker
verify as checker

@worker: edited    -> @checker.check
@worker: stuck     -> stopped!
@checker: verified -> verified!
@checker: failed   -> stopped!
`;
/** What the planner left on the ticket. */
const planned = {
  source: "planner",
  version: "v1",
  inputs: "inputs-1",
  result: "result-1",
  parts: [{ text: "Warm the pot first." }] as const,
  corrections: [],
};

/** A ticket with its plan, in the project's own file, before any runner has it open. */
export const filed = Effect.fnUntraced(function* (
  file: string,
  senders: readonly [Sender, ...Sender[]],
) {
  const host = tracker();
  const saved = Sqlite.fromNodeSqlite(yield* database(file));
  const ledger = yield* Ledger.pipe(
    Effect.provide(
      Sqlite.layer(saved, undefined, [TicketAdmission]).pipe(
        Layer.provide(Layer.succeed(TicketAdmission, host.admission)),
      ),
    ),
  );
  const { connect, origin } = yield* tickets(false);
  const api = connect({ ledger, host }, { ...origin, project, computer: place, senders });
  yield* api.fileTicket(request("file"));
  yield* api.record(request("plan"), 1, 1, planned);
  const [found] = yield* api.runRead(1);
  if (!found?.answer || !("brief" in found.answer)) return yield* Effect.die("no ticket");
  return found.answer.brief;
}, Effect.scoped);

/** The rows of a session go to a Ledger with the guard. No installed project has it yet (ticket 4206). */
export const guards = Effect.map(memory, (store) => ({
  store,
  files: (host: Parameters<typeof store.host.files>[0]) => {
    const files = store.host.files(host);
    const kept = Effect.provideService(Ledger, store.ledger);
    return {
      ...files,
      pin: (...args: Parameters<typeof files.pin>) => kept(files.pin(...args)),
      of: (...args: Parameters<typeof files.of>) => kept(files.of(...args)),
      ask: <A, E, R>(...args: Parameters<typeof files.ask<A, E, R>>) =>
        kept(files.ask<A, E, R>(...args)),
      brief: (...args: Parameters<typeof files.brief>) => kept(files.brief(...args)),
      briefOf: (...args: Parameters<typeof files.briefOf>) => kept(files.briefOf(...args)),
    };
  },
}));

/** One project file with one ticket in it, and any number of lives of its runner. */
export const scene = Effect.gen(function* () {
  const { real } = yield* world;
  const file = `${yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped()}/project.db`;
  const native = (path: string, sign: string, program: typeof edit | typeof verify) => {
    const version = ProgramVersion.make(sign.repeat(64));
    return { path, version, load: Effect.succeed({ ...program, version }) };
  };
  const pack = yield* assemble("fabrika", [
    native("work/edit.fab.ts", "a", edit),
    native("work/verify.fab.ts", "b", verify),
    { path: "build.fab", bytes: new TextEncoder().encode(JOB) },
  ]);
  const { caller } = yield* mounted(file, pack, true);
  const senders = [caller] as const;
  const agent = Sender.cases.agent.make({
    id: AgentId.make("worker"),
    name: AgentName.make("worker"),
    actsFor: caller.actsFor,
  });

  const opened = Effect.map(database(file), Sqlite.fromNodeSqlite);
  const brief = yield* filed(file, senders);

  /** Who has the work. The law starts one job, and no `reserve` runs here. */
  let holder:
    | { readonly id: typeof Process.Id.Type; readonly name: typeof Process.Name.Type }
    | undefined;
  const hosts: TurnHosts = {
    current: (_tx, asked) =>
      Result.succeed({
        reservation: holder ? { holder: holder.id, version: 1 } : null,
        about: asked.about,
        same: true,
      }),
    budget: () => Result.succeed(20),
  };
  const { store, files: guarded } = yield* guards;

  const turns = new Map<string, Origin>();
  const paid: string[] = [];
  const running = yield* Deferred.make<void>();
  const script = { ends: false };

  /** One life of the runner, to the end of the scope. */
  const life = Effect.gen(function* () {
    let host: Node.PayingHost | undefined;
    const builders: Builders<Closed> = {
      find: (by, job) =>
        by.name === agent.name
          ? Effect.succeed({
              agent,
              origin: {
                start: Process.Id.make("00000000-0000-4000-8000-0000000000aa"),
                caller: "signed",
                work: {
                  starter: agent.actsFor,
                  room: "public",
                  agent: agent.id,
                  role: "builder",
                  job,
                },
              },
            })
          : Effect.fail(new NoBuilder()),
      issue: (origin) =>
        Effect.sync(() => {
          const reference = crypto.randomUUID();
          turns.set(reference, origin);
          return { reference };
        }),
      send: (_, reference) =>
        Effect.gen(function* () {
          if (paid.includes(reference)) return;
          const origin = turns.get(reference)!;
          const files = guarded({ project, jobOf: host!.jobOf });
          yield* real.open(origin, files, store.ledger, (_name, run) => run);
          paid.push(reference);
          yield* real.work(origin);
          yield* Deferred.succeed(running, undefined);
        }),
      origin: (reference) =>
        Effect.suspend(() => {
          const origin = turns.get(reference);
          return origin ? Effect.succeed(origin) : Effect.fail(new NoSession());
        }),
      outcome: () =>
        Effect.sync(() => (script.ends ? { how: "ended", reason: "end_turn" } : undefined)),
      home: real.home,
    };
    /** The project's tree: over the file until the runner has it open, and through the runner after that. */
    const reading = <A, E>(use: (tree: Tree["Service"]) => Effect.Effect<A, E>) =>
      Effect.gen(function* () {
        const ledger = host
          ? Layer.succeed(Ledger, host.ledger)
          : Sqlite.layer(yield* Effect.orDie(opened));
        const layer = Tree.layer({ project, computer: place, senders });
        const built = yield* Effect.orDie(Layer.build(layer.pipe(Layer.provide(ledger))));
        return yield* use(Context.get(built, Tree));
      }).pipe(Effect.scoped);
    const tree = Tree.of({
      open: (...args) => reading((at) => at.open(...args)),
      resume: (...args) => reading((at) => at.resume(...args)),
      check: (...args) => reading((at) => at.check(...args)),
    });
    const { job, installed } = yield* Effect.gen(function* () {
      const job = yield* Script.prepare(pack, "/packs/fabrika", "build");
      const installed = yield* installEdits(pack, {
        hosts,
        builders,
        tickets: {
          current: () =>
            Result.succeed(
              Option.map(Option.fromUndefinedOr(holder), ({ id: holder, name }) => ({
                holder,
                name,
                version: 1,
                project,
                ticket: 1,
                work: "land",
              })),
            ),
          files: guarded,
        },
        target,
        briefs,
        rules: rulesOf({ commits: 2, tests: TESTS }),
        limit: { bytes: 1_000_000, time: Duration.minutes(1), commits: 10 },
        tries: 3,
        pause: Duration.millis(20),
        poll: Duration.millis(20),
      });
      return { job, installed };
    }).pipe(
      Effect.provideService(Tree, tree),
      Effect.provideService(Repository.Repository, real.git),
      Effect.provideService(
        BranchHosts,
        BranchHosts.local(target.repository, real.git, Effect.never),
      ),
    );
    const runner = yield* Node.openWith(
      {
        file,
        computer,
        programs: job.programs,
        versions: job.versions,
        senders,
        authority: {
          verify: () => Result.fail("denied"),
          policy: () => ({ project: "allow" }),
        },
      },
      (given) => {
        host = given;
        return Effect.map(installed.services(given), Context.add(Tree, tree));
      },
    ).pipe(Effect.provideService(Tree, tree));
    const { ledger } = host!;
    const live = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(
        Effect.provideService(SendDoor, SendDoor.bound(project, place, senders)),
        Effect.provideService(Tree, tree),
      );
    const binding = [...job.versions].find(([program]) => Program.binding(program).name === NAME)!;
    const seen = publicationsOf(ledger, ...binding);
    return {
      /** Types the job, which has the work from then on, and gives its builder the ticket and the plan. */
      start: Effect.gen(function* () {
        const prompt = yield* runner
          .fabsh({
            packs: new Map([["fabrika", pack]]),
            script: () => Effect.succeed(job.declaration),
          })
          .prompt("/public");
        /** Types a line that starts a process, and waits until it has started. */
        const started = Effect.fnUntraced(function* (text: string) {
          const line = yield* prompt.line(text);
          if (line._tag !== "accepted") return yield* Effect.die(line);
          const sent = (yield* runner.find()).find(
            ({ decision }) => decision._tag === "accepted" && decision.entry === line.entry,
          )!;
          const step = yield* Effect.repeat(runner.step(sent.send), { until: (value) => !!value });
          if (step?.result._tag !== "started") return yield* Effect.die("not started");
          return { to: step.result.to, by: step.to.id };
        });
        for (const use of [
          "from /packs/fabrika/work use verify",
          "from /packs/fabrika use build",
        ]) {
          const imported = yield* prompt.line(use);
          if (imported._tag !== "local") return yield* Effect.die(imported);
        }
        // `--by @worker` must name somebody in the room. `builders` knows its worker by that name alone, so any program will do.
        yield* started("verify as worker");
        const { to, by } = yield* started("build --ticket 1 --by @worker as job");
        holder = to;
        yield* runner.submit(to, Program.DeliveryId.make("write"), {
          _tag: "write",
          data: { brief, plan: brief.plan! },
        });
        return Target.make({ name: to.name, id: to.id, owner: by });
      }).pipe(live),
      /** What the job published, once there is an event. */
      end: (job: typeof Target.Type) =>
        Effect.map(seen.published(job, 1), (all) => all.map(({ event }) => event)),
      rows: Effect.map(read(ledger, "edits/" + project), (all) => all.map(({ body }) => body)),
      /** How many paid turns the project saved a request for. */
      asked: Effect.map(
        read(ledger, "os/turns"),
        (all) => all.filter(({ type }) => type === "job").length,
      ),
    };
  });
  return { life, paid, running: Deferred.await(running), script, base: real.base };
});
