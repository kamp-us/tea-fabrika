// `edit` and `verify` as the app installs them: on the real project runner, over the project's own file, as steps of one typed script. What pays is a
// stand-in, and the builder's worktree is a real one.
import { NoSession } from "@kalfa/agents";
import * as ci from "@kalfa/fabrika/ci";
import * as deliver from "@kalfa/fabrika/deliver";
import * as review from "@kalfa/fabrika/review";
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
import { ProcessLedger } from "@kalfa/program/ledger";
import {
  Context,
  Deferred,
  Duration,
  Effect,
  Layer,
  Option,
  Result,
  Schedule,
  Schema,
} from "effect";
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

const NOTES = "Use less milk.";
type Origin = Parameters<Builders<Closed>["issue"]>[0];
const NAME = "/packs/fabrika/build";
/** A job that writes one edit and has it checked. Its way to a fix is not named `fix`, since a script with that input promises more than this one does. */
const JOB = `from ./work use edit, verify

args    --ticket --by
inputs  write worker.write
        repair worker.fix
outputs verified { edit, check }
        stopped { why }

edit --ticket $ticket --by $by as worker
verify as checker

@worker: edited    -> @checker.check
@worker: stuck     -> stopped!
@checker: verified -> verified!
@checker: failed   -> stopped!
`;
/** A job that goes on after each answer of its builder. It names `verify` so that the scene can start one, as with the other job. */
export const GOES_ON = `from ./work use edit, verify

args    --ticket --by
inputs  write worker.write
        repair worker.fix

edit --ticket $ticket --by $by as worker

@worker: edited -> edited
@worker: stuck  -> stuck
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
      move: <E, F, R, S>(...args: Parameters<typeof files.move<E, F, R, S>>) =>
        kept(files.move<E, F, R, S>(...args)),
      brief: (...args: Parameters<typeof files.brief>) => kept(files.brief(...args)),
      briefOf: (...args: Parameters<typeof files.briefOf>) => kept(files.briefOf(...args)),
    };
  },
}));

/** A program file of a pack, at a version of our own. */
const native = (path: string, sign: string, program: object) => {
  const version = ProgramVersion.make(sign.repeat(64));
  return { path, version, load: Effect.succeed({ ...program, version }) };
};

const steps = { worker: edit, checker: verify, reviewer: review, build: ci, lander: deliver };
/** A script that starts each program of a job and passes on whatever it says, with one line more. */
const withLine = (line: string) => `from ./work use edit, verify
from . use review, ci, deliver

args --ticket --by --reviewer --age

edit --ticket $ticket --by $by as worker
verify as checker
review --by $reviewer --reviewMaxAge $age as reviewer
ci as build
deliver as lander

${Object.entries(steps)
  .flatMap(([step, { declaration }]) =>
    Object.keys(declaration.events).map((event) => `@${step}: ${event} -> ${event}`),
  )
  .join("\n")}
${line}
`;
const Refused = Schema.Struct({ range: Schema.Struct({ start: Schema.Int, end: Schema.Int }) });
/** What the project's own script checker refuses of each line, as the words it points at. It gives null for a line that it takes. */
export const refusedOf = Effect.fnUntraced(function* (lines: readonly string[]) {
  const file = `${yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped()}/project.db`;
  const pack = yield* assemble("fabrika", [
    native("work/edit.fab.ts", "a", edit),
    native("work/verify.fab.ts", "b", verify),
    native("review.fab.ts", "c", review),
    native("ci.fab.ts", "d", ci),
    native("deliver.fab.ts", "e", deliver),
    ...lines.map((line, at) => ({
      path: `joined${at}.fab`,
      bytes: new TextEncoder().encode(withLine(line)),
    })),
  ]);
  const { caller } = yield* mounted(file, pack, true);
  const tree = Tree.layer({ project, computer: place, senders: [caller] }).pipe(
    Layer.provide(Sqlite.layer(Sqlite.fromNodeSqlite(yield* database(file)))),
  );
  return yield* Effect.forEach(lines, (line, at) =>
    Script.prepare(pack, "/packs/fabrika", "joined" + at).pipe(
      Effect.as(null),
      Effect.catchIf(Schema.is(Refused), ({ range }) =>
        Effect.succeed(withLine(line).slice(range.start, range.end)),
      ),
    ),
  ).pipe(Effect.provide(tree));
});

/** One project file with one ticket in it, and any number of lives of its runner. */
export const sceneOf = Effect.fnUntraced(function* (text: string) {
  const { real, turn } = yield* world;
  const file = `${yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped()}/project.db`;
  const pack = yield* assemble("fabrika", [
    native("work/edit.fab.ts", "a", edit),
    native("work/verify.fab.ts", "b", verify),
    { path: "build.fab", bytes: new TextEncoder().encode(text) },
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
  const worked = new Set<string>();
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
          worked.add(reference);
          yield* Deferred.succeed(running, undefined);
        }),
      origin: (reference) =>
        Effect.suspend(() => {
          const origin = turns.get(reference);
          return origin ? Effect.succeed(origin) : Effect.fail(new NoSession());
        }),
      outcome: (reference) =>
        Effect.sync(() =>
          script.ends && worked.has(reference) ? { how: "ended", reason: "end_turn" } : undefined,
        ),
      resume: () => Effect.succeed(true),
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
        rules: {
          first: rulesOf({ commits: { least: 2, most: 2 }, tests: TESTS }),
          fix: rulesOf({ commits: { least: 1, most: 4 }, tests: [] }),
        },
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
    /** The job's own step that writes, as the runner started it. */
    const builderOf = ({ id }: typeof Target.Type) => {
      const name = Script.childName(id, 0);
      return Effect.map(read(ledger, ProcessLedger.streamOf(name)), (all) => {
        const row = all.map(({ body }) => body).find(Schema.is(ProcessLedger.Started));
        return row?.id && { name, id: row.id, journal: row.journal };
      });
    };
    return {
      /** Types the job, which has the work from then on, and sends its builder these in order: the ticket with its plan, or a fix. */
      start: (...sends: readonly ("write" | "fix")[]) =>
        Effect.gen(function* () {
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
            const step = yield* Effect.repeat(runner.step(sent.send), {
              until: (value) => !!value,
            });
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
          const messages = {
            write: { _tag: "write", data: { brief, plan: brief.plan! } },
            fix: { _tag: "repair", data: { notes: NOTES } },
          } as const;
          for (const send of sends)
            yield* runner.submit(to, Program.DeliveryId.make(send), messages[send]);
          return Target.make({ name: to.name, id: to.id, owner: by });
        }).pipe(live),
      /** Hands a fix under this id to the job, or straight to its builder. */
      fix: (job: typeof Target.Type, as: string, straight = false) =>
        Effect.gen(function* () {
          const { name, id } = straight ? (yield* builderOf(job))! : job;
          const to = { name, id, room: "public", computer: place };
          const data = { notes: NOTES };
          const _tag = straight ? "fix" : "repair";
          yield* runner.submit(to, Program.DeliveryId.make(as), { _tag, data });
        }).pipe(live),
      /** Waits until the job's builder refused so many messages. */
      refused: (job: typeof Target.Type, count: number) =>
        Effect.gen(function* () {
          const step = yield* builderOf(job);
          const rows = step ? yield* read(ledger, "journal/" + step.journal) : [];
          return rows.filter((row) => JSON.stringify(row).includes("step_err")).length >= count;
        }).pipe(Effect.repeat({ until: (found) => found, schedule: Schedule.spaced("20 millis") })),
      /** What the job published, once there are so many events. */
      end: (job: typeof Target.Type, count = 1) =>
        Effect.map(seen.published(job, count), (all) => all.map(({ event }) => event)),
      rows: Effect.map(read(ledger, "edits/" + project), (all) => all.map(({ body }) => body)),
      /** How many paid turns the project saved a request for. */
      asked: Effect.map(
        read(ledger, "os/turns"),
        (all) => all.filter(({ type }) => type === "job").length,
      ),
    };
  });
  return { life, paid, running: Deferred.await(running), script, turn, base: real.base };
});

export const scene = sceneOf(JOB);
