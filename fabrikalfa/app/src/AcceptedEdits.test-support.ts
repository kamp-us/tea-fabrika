// `edit`, `verify` and `changerequest` in one project: the real programs on the real runner, over real Git and the local hosts, as steps of typed
// jobs. What pays is a stand-in, and each builder's worktree is a real one. The publish side comes whole from `localPrograms`.
import { NoSession } from "@kalfa/agents";
import * as changerequest from "@kalfa/fabrika/changerequest";
import * as ci from "@kalfa/fabrika/ci";
import * as deliver from "@kalfa/fabrika/deliver";
import * as edit from "@kalfa/fabrika/work/edit";
import * as reader from "@kalfa/fabrika/work/read_change_request";
import * as verify from "@kalfa/fabrika/work/verify";
import { CommitId } from "@kalfa/git/CommitId";
import * as Git from "@kalfa/git/process";
import * as Repository from "@kalfa/git/Repository";
import { TreeId } from "@kalfa/git/Tree";
import { AgentId, AgentName, Sender } from "@kalfa/identity";
import { Ledger } from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { BranchHosts, Script, SendDoor, Tree, type TurnHosts } from "@kalfa/os";
import { assemble } from "@kalfa/os/build";
import * as Node from "@kalfa/os/node";
import { ProgramVersion } from "@kalfa/os/version";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Array, Context, Duration, Effect, Layer, Option, Result, Schedule, Schema } from "effect";

import {
  computer,
  database,
  mounted,
  place as at,
  project,
  publicationsOf,
  read,
} from "./CI.test-support.ts";
import { type Closed, TESTS } from "./Edits.test-support.ts";
import { type Builders, installEdits, NoBuilder, rulesOf } from "./Edits.ts";
import { world } from "./EditsReal.test-support.ts";
import { filed, guards } from "./EditsRunner.test-support.ts";
import { gitSettings } from "./LocalGit.ts";
import { scene as hosts } from "./LocalHosts.test-support.ts";
import { Place, projectHosts } from "./LocalHosts.ts";
import { localPrograms } from "./LocalPrograms.ts";
import { briefs } from "./RoleBriefs.test-support.ts";
import { target } from "./SessionFiles.test-support.ts";

type Origin = Parameters<Builders<Closed>["issue"]>[0];
type Id = typeof Process.Id.Type;
const WRITES = `inputs  propose writer.propose
        push writer.push`;
const WRITER = `changerequest --repository ${target.repository} --branch $branch --target main as writer`;
/** A script says again what each of its steps says. */
const says = (step: string) =>
  ["pushed", "refused", "moved"].map((event) => `@${step}: ${event} -> ${event}`).join("\n");
/** Three scripts, one inside the other, and each of them has a change writer of its own to send to. */
const SCRIPTS = {
  deep: `from . use changerequest

args    --branch
${WRITES}

${WRITER}

${says("writer")}
`,
  inner: `from . use changerequest, deep

args    --branch --deepest
${WRITES}
        propose_deep deep.propose
        push_deep deep.push

${WRITER}
deep --branch $deepest as deep

${says("writer")}
${says("deep")}
`,
  job: `from . use changerequest, inner
from ./work use edit, verify

args    --ticket --by --branch --deeper --deepest
${WRITES}
        propose_inner inner.propose
        push_inner inner.push
        propose_deep inner.propose_deep
        push_deep inner.push_deep
        write worker.write
        repair worker.fix
        check checker.check

${WRITER}
inner --branch $deeper --deepest $deepest as inner
edit --ticket $ticket --by $by as worker
verify as checker

${says("writer")}
${says("inner")}
@worker: edited    -> edited
@worker: stuck     -> stuck
@checker: verified -> verified
@checker: failed   -> failed
`,
};
/** Who sends a request: the job itself, a step inside it, or a step of that step. */
export const DEPTHS = ["job", "inner", "deep"] as const;
type Depth = (typeof DEPTHS)[number];

const Edited = Schema.Struct({ ...edit.Edit.fields, request: Schema.NonEmptyString });
const Rows = Schema.Array(
  Schema.Union([
    Schema.Struct({ _tag: Schema.Literal("asked"), reference: Schema.String }),
    Schema.Struct({ _tag: Schema.Literal("accepted"), edit: Edited }),
    Schema.Struct({ _tag: Schema.Literals(["taken", "stuck", "verified"]) }),
  ]),
);
/**
 * How long a law here waits for one thing to come. A word that crosses two scripts waits 20 of these seconds in the
 * product alone (https://github.com/kamp-us/tea-fabrika/issues/4608), and the rest is work that grows on a slow
 * machine. With 60 seconds N12 passed on CI's usual machines and ran out on one that ran the app's files 1.48 times
 * slower (run 51768446670, "no answer 15 from deep"), with no fault found in the product. In run 51700282482 the
 * job's own word never came in that time, on a change that was taken back with its cause not proven. Twice the time
 * leaves room for a machine twice as slow. The shared limit of @kalfa/quality's base is for a law's whole run and is
 * not raised here: these are waits inside laws that already have a longer limit of their own.
 */
const WAIT = "120 seconds";
export const eventually = <A, E, R>(what: string, look: Effect.Effect<A | undefined, E, R>) =>
  Effect.repeat(Effect.andThen(Effect.sleep("5 millis"), look), {
    until: (found): found is A & {} => found !== undefined,
  }).pipe(
    Effect.timeoutOrElse({
      duration: WAIT,
      orElse: () => Effect.die(what + " never came"),
    }),
  );
const encoder = new TextEncoder();

/** One project file with one ticket, and any number of lives of its runner. */
export const publishing = Effect.gen(function* () {
  const on = yield* world;
  const local = yield* hosts;
  // The builders' own repository is the project's one.
  const place = Place.make({ ...local.place, git: on.root + "/ours" });
  yield* local.child("builds", "never", place);
  yield* local.child("queue", "never", place);
  yield* Effect.scoped(
    Effect.retry(
      Layer.build(projectHosts(place)),
      Schedule.max([Schedule.spaced("50 millis"), Schedule.recurs(200)]),
    ),
  );
  const file = local.root + "/project.db";
  const programs = {
    changerequest,
    ci,
    deliver,
    "work/edit": edit,
    "work/verify": verify,
    "work/read_change_request": reader,
  };
  const pack = yield* assemble("fabrika", [
    ...Object.entries(programs).map(([path, module], n) => {
      const version = ProgramVersion.make((n + 1).toString(16).repeat(64));
      return { path: path + ".fab.ts", version, load: Effect.succeed({ ...module, version }) };
    }),
    ...Object.entries(SCRIPTS).map(([name, text]) => ({
      path: name + ".fab",
      bytes: encoder.encode(text),
    })),
  ]);
  const { caller } = yield* mounted(file, pack, true);
  const senders = [caller] as const;
  const brief = yield* filed(file, senders);
  const agent = Sender.cases.agent.make({
    id: AgentId.make("worker"),
    name: AgentName.make("worker"),
    actsFor: caller.actsFor,
  });
  const originOf = (job: Id): Origin => ({
    start: Process.Id.make("00000000-0000-4000-8000-0000000000aa"),
    caller: "signed",
    work: { starter: agent.actsFor, room: "public", agent: agent.id, role: "builder", job },
  });

  const script = {
    /** How many commits the next edits must be. */
    commits: 2,
    /** Whether the next turns end. */
    ends: true,
  };
  /** Who has the ticket's work now. The law gives it to one job at a time, and no `reserve` runs here. */
  let holder: { readonly id: Id; readonly name: typeof Process.Name.Type } | undefined;
  const turnHosts: TurnHosts = {
    current: (_tx, asked) =>
      Result.succeed({
        reservation: holder ? { holder: holder.id, version: 1 } : null,
        about: asked.about,
        same: true,
      }),
    budget: () => Result.succeed(1000),
  };
  let worker = false;
  const { store, files: guarded } = yield* guards;
  const turns = new Map<string, Origin>();
  const paid = new Set<string>();
  const over = new Set<string>();

  /** One life of the runner, to the end of the scope. */
  const life = Effect.gen(function* () {
    let host: Node.PayingHost | undefined;
    const opened = Effect.map(database(file), Sqlite.fromNodeSqlite);
    /** The project's tree: over the file until the runner has it open, and through the runner after that. */
    const reading = <A, E>(use: (tree: Tree["Service"]) => Effect.Effect<A, E>) =>
      Effect.gen(function* () {
        const ledger = host
          ? Layer.succeed(Ledger, host.ledger)
          : Sqlite.layer(yield* Effect.orDie(opened));
        const layer = Tree.layer({ project, computer: at, senders });
        const built = yield* Effect.orDie(Layer.build(layer.pipe(Layer.provide(ledger))));
        return yield* use(Context.get(built, Tree));
      }).pipe(Effect.scoped);
    const tree = Tree.of({
      open: (...args) => reading((each) => each.open(...args)),
      resume: (...args) => reading((each) => each.resume(...args)),
      check: (...args) => reading((each) => each.check(...args)),
    });
    const git = Context.get(
      yield* Layer.build(Git.layer({ path: place.git, settings: gitSettings })),
      Repository.Repository,
    );
    const builders: Builders<Closed> = {
      find: (by, job) =>
        by.name === agent.name
          ? Effect.succeed({ agent, origin: originOf(job) })
          : Effect.fail(new NoBuilder()),
      issue: (origin) =>
        Effect.sync(() => {
          const reference = crypto.randomUUID();
          turns.set(reference, origin);
          return { reference };
        }),
      send: (_, reference) =>
        Effect.gen(function* () {
          if (paid.has(reference)) return;
          const origin = turns.get(reference)!;
          const files = guarded({ project, jobOf: host!.jobOf });
          yield* on.real.open(origin, files, store.ledger, (_name, run) => run);
          paid.add(reference);
          yield* on.real.work(origin);
          if (script.ends) over.add(reference);
        }),
      origin: (reference) =>
        Effect.suspend(() => {
          const origin = turns.get(reference);
          return origin ? Effect.succeed(origin) : Effect.fail(new NoSession());
        }),
      outcome: (reference) =>
        Effect.sync(() => (over.has(reference) ? { how: "ended", reason: "end_turn" } : undefined)),
      resume: () => Effect.succeed(true),
      home: on.real.home,
    };
    const { plan, writing, publishes } = yield* Effect.gen(function* () {
      return {
        plan: yield* Script.prepare(pack, "/packs/fabrika", "job"),
        publishes: yield* localPrograms(
          pack,
          place,
          [
            {
              subject: "program:fabrika/changerequest",
              relation: "pusher",
              object: `branches:${target.repository}/fabrikalfa/**`,
            },
          ],
          // Nobody asks it for a review.
          undefined,
        ),
        writing: yield* installEdits(pack, {
          hosts: turnHosts,
          builders,
          tickets: {
            current: () =>
              Result.succeed(
                Option.map(Option.fromUndefinedOr(holder), ({ id, name }) => ({
                  holder: id,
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
            first: {
              text: () => "",
              // A second write holds the job's whole line too, so the number of its commits grows with each one.
              judge: (...args) =>
                rulesOf({
                  commits: { least: script.commits, most: script.commits },
                  tests: TESTS,
                }).judge(...args),
            },
            fix: rulesOf({ commits: { least: 1, most: 4 }, tests: [] }),
          },
          limit: { bytes: 64 * 1024 * 1024, time: Duration.minutes(1), commits: 10 },
          tries: 3,
          pause: Duration.millis(20),
          poll: Duration.millis(20),
        }).pipe(
          Effect.provideService(Repository.Repository, git),
          Effect.provideService(
            BranchHosts,
            BranchHosts.local(target.repository, git, Effect.never),
          ),
        ),
      };
    }).pipe(Effect.provideService(Tree, tree));
    const known = new Map<string, readonly [Program.Any, string]>();
    for (const [program, version] of [...publishes.versions, ...plan.versions]) {
      const { name } = Program.binding(program);
      if (!known.has(name)) known.set(name, [program, version]);
    }
    const runner = yield* Node.openWith(
      {
        file,
        computer,
        programs: [...known.values()].map(([program]) => program),
        versions: new Map(known.values()),
        senders,
        authority: {
          verify: () => Result.fail("denied"),
          policy: () => ({ project: "allow" }),
        },
      },
      (given) => {
        host = given;
        return Effect.gen(function* () {
          return Context.merge(
            yield* publishes.services(given),
            yield* writing.services(given),
          ).pipe(Context.add(Tree, tree));
        });
      },
    ).pipe(Effect.provideService(Tree, tree));
    const { ledger, root } = host!;
    const live = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(
        Effect.provideService(SendDoor, SendDoor.bound(project, at, senders)),
        Effect.provideService(Tree, tree),
      );
    const seen = publicationsOf(ledger, ...known.get("/packs/fabrika/changerequest")!);
    const scripts = publicationsOf(ledger, ...known.get("/packs/fabrika/job")!);

    const Started = Schema.Struct({ _tag: Schema.Literal("starting"), id: Process.Id });
    /** The process of one step, counted in the order its script starts them. */
    const stepOf = (owner: Id, slot: number) => {
      const name = Script.childName(owner, slot);
      return eventually(
        name,
        Effect.map(
          read(ledger, ProcessLedger.streamOf(name)),
          (rows) => rows.map(({ body }) => body).find(Schema.is(Started))?.id,
        ),
      ).pipe(Effect.map((id) => ({ name, id, owner })));
    };
    /** Types a line that starts a process, and waits until it has started. */
    const typed = Effect.fnUntraced(function* (use: string, text: string) {
      const prompt = yield* runner
        .fabsh({
          packs: new Map([["fabrika", pack]]),
          script: () => Effect.succeed(plan.declaration),
        })
        .prompt("/public");
      const imported = yield* prompt.line(use);
      if (imported._tag !== "local") return yield* Effect.die(imported);
      const line = yield* prompt.line(text);
      if (line._tag !== "accepted") return yield* Effect.die(line);
      const sent = (yield* runner.find()).find(
        ({ decision }) => decision._tag === "accepted" && decision.entry === line.entry,
      )!;
      const step = yield* eventually("the start", runner.step(sent.send));
      if (step.result._tag !== "started") return yield* Effect.die(step.result);
      return { to: step.result.to, by: step.to.id };
    });
    // `--by @worker` must name somebody in the room. `builders` knows its worker by that name alone, so any program will do.
    if (!worker)
      yield* typed("from /packs/fabrika/work use verify", "verify as worker").pipe(
        Effect.scoped,
        live,
      );
    worker = true;
    /** Types one job. Its branches are its own. */
    const start = (alias: string) =>
      Effect.gen(function* () {
        const branches = { job: `fabrikalfa/${alias}`, inner: "", deep: "" };
        branches.inner = branches.job + "-inner";
        branches.deep = branches.job + "-deep";
        const { to, by } = yield* typed(
          "from /packs/fabrika use job",
          `job --ticket 1 --by @worker --branch ${branches.job} --deeper ${branches.inner} --deepest ${branches.deep} as ${alias}`,
        );
        const inner = yield* stepOf(to.id, 1);
        const deep = yield* stepOf(inner.id, 1);
        return {
          to,
          by,
          alias,
          branches,
          ids: { job: to.id, inner: inner.id, deep: deep.id },
          /** Every other step inside the job. */
          others: [
            yield* stepOf(to.id, 0),
            yield* stepOf(to.id, 2),
            yield* stepOf(to.id, 3),
            yield* stepOf(inner.id, 0),
            yield* stepOf(deep.id, 0),
          ].map(({ id }) => id),
          writers: {
            job: yield* stepOf(to.id, 0),
            inner: yield* stepOf(inner.id, 0),
            deep: yield* stepOf(deep.id, 0),
          },
        };
      }).pipe(Effect.scoped, live);
    type Job = Effect.Success<ReturnType<typeof start>>;
    const submit = Effect.fnUntraced(function* ({ to }: Job, message: Schema.Json) {
      const id = Program.DeliveryId.make(crypto.randomUUID());
      const { _tag } = yield* live(runner.submit(to, id, message));
      if (_tag !== "accepted") return yield* Effect.die(_tag);
    });
    const rows = Effect.map(read(ledger, "edits/" + project), (all) => all.map(({ body }) => body));
    const checked = Effect.map(
      rows,
      (all) => Schema.decodeUnknownSync(Rows)(all).filter(({ _tag }) => _tag === "verified").length,
    );
    /** Has the job's builder do one turn, and gives the turn's name and what is saved of it once the turn has an end. */
    const turnOf = Effect.fnUntraced(function* (job: Job, message: Schema.Json, text: string) {
      holder = job.to;
      on.turn.turn = text;
      const before = new Set(turns.keys());
      yield* submit(job, message);
      const turn = yield* eventually(
        "the turn",
        Effect.sync(() => [...paid].find((each) => !before.has(each))),
      );
      if (!script.ends) return { turn, edit: undefined };
      const count = paid.size;
      const all = yield* eventually(
        "the end of a turn",
        Effect.map(rows, (all) => {
          const found = Schema.decodeUnknownSync(Rows)(all);
          const ended = found.filter(({ _tag }) => _tag === "accepted" || _tag === "stuck");
          return ended.length === count ? found : undefined;
        }),
      );
      const last = all.at(-1);
      return { turn, edit: last?._tag === "accepted" ? last.edit : undefined };
    });
    /** A first edit, or another write on top of what is there, which is so many commits by then. */
    const write = (job: Job, commits: number, text: string) =>
      Effect.suspend(() => {
        script.commits = commits;
        const data = { brief, plan: brief.plan! };
        return turnOf(job, { _tag: "write", data } as Schema.Json, text);
      });
    const fix = (job: Job, text: string) =>
      turnOf(job, { _tag: "repair", data: { notes: "Use less milk." } }, text);
    /** Has the job's accepted edit checked, and waits for the yes. */
    const check = Effect.fnUntraced(function* (job: Job, accepted: typeof Edited.Type) {
      holder = job.to;
      const before = yield* checked;
      yield* submit(job, { _tag: "check", data: { edit: accepted } });
      yield* eventually(
        "the check",
        Effect.map(checked, (count) => (count > before ? true : undefined)),
      );
    });
    const told = new Map<string, number>();
    /** Sends a request to the writer of this job or of a step in it, from there, and gives what the writer then says. */
    const ask = Effect.fnUntraced(function* (
      job: Job,
      from: Depth,
      { _tag, data }: { readonly _tag: "propose" | "push"; readonly data: Schema.Json },
    ) {
      yield* submit(job, { _tag: from === "job" ? _tag : `${_tag}_${from}`, data });
      const writer = job.writers[from];
      const count = (told.get(writer.id) ?? 0) + 1;
      told.set(writer.id, count);
      const events = yield* seen.published(writer, count).pipe(
        Effect.timeoutOrElse({
          duration: WAIT,
          orElse: () =>
            Effect.flatMap(read(ledger, "os/branch-outcomes"), (rows) =>
              Effect.die(
                `no answer ${count} from ${from} of ${job.alias}: ${JSON.stringify(rows.at(-1)?.body)}`,
              ),
            ),
        }),
      );
      return Schema.decodeUnknownSync(Said)(events[count - 1]!.event);
    });
    /**
     * Waits until the job has said again each answer its writers gave. A script passes on what its steps said once it has had no input for
     * 10 seconds, and takes no input while it does.
     */
    const passed = ({ to: { id, name }, by, writers }: Job) =>
      eventually(
        "the job's own word",
        Effect.map(scripts.events({ id, name, owner: by }), (events) => {
          const answers = events.filter(({ event }) => Schema.is(Said)(event));
          const given = Object.values(writers).map((writer) => told.get(writer.id) ?? 0);
          return answers.length === Array.reduce(given, 0, (sum, count) => sum + count)
            ? true
            : undefined;
        }),
      );
    /** The requests that have come to the writer of this job or of a step in it. */
    const arrived = ({ writers }: Job, from: Depth) =>
      Effect.map(
        read(ledger, "inbox/" + writers[from].name),
        (all) => all.filter(({ body }) => Schema.is(Request)(body)).length,
      );
    return {
      ledger,
      root,
      passed,
      arrived,
      start,
      write,
      fix,
      check,
      submit,
      ask,
      entries: read(ledger, "edits/" + project),
      outcomes: read(ledger, "os/branch-outcomes"),
      kill: Effect.fnUntraced(function* ({ alias, to }: Job) {
        const ending = yield* live(
          Effect.scoped(
            Effect.flatMap(runner.fabsh({ packs: new Map() }).prompt("/public"), (prompt) =>
              prompt.line(`kill @${alias} --yes`),
            ),
          ),
        );
        if (ending._tag !== "ending") return yield* Effect.die(ending);
        yield* eventually(
          "the end of a job",
          Effect.map(read(ledger, ProcessLedger.streamOf(to.name)), (all) =>
            all.find(({ type }) => type === "released"),
          ),
        );
      }),
    };
  });
  /** The commits on top of the starting one in the worktree of a job's builder, oldest first, as its own Git lists them. */
  const madeBy = Effect.fnUntraced(function* (job: Id) {
    const text = yield* on.inside(
      originOf(job),
      `git log --reverse --format='%H %T' ${on.base}..HEAD`,
    );
    return Schema.decodeUnknownSync(Made)(
      text
        .trim()
        .split("\n")
        .map((line) => line.split(" ")),
    ).map(([commit, tree]) => ({ commit, tree }));
  });
  return {
    life,
    script,
    madeBy,
    base: on.base,
    elsewhere: on.real.elsewhere,
    ours: on.ours,
    /** Takes the builder's own folder away. */
    forget: (job: Id) => on.inside(originOf(job), "cd ..; rm -rf tree"),
  };
});
const Request = Schema.Struct({
  message: Schema.Struct({ _tag: Schema.Literals(["propose", "push"]) }),
});
const Made = Schema.Array(Schema.Tuple([CommitId, TreeId]));
const Said = Schema.Union([
  Schema.Struct({
    name: Schema.Literal("pushed"),
    data: Schema.Struct({ commit: CommitId, asker: Schema.Struct({ turn: Schema.String }) }),
  }),
  Schema.Struct({
    name: Schema.Literal("refused"),
    data: Schema.Struct({ why: Schema.String, turn: Schema.String }),
  }),
  Schema.Struct({
    name: Schema.Literal("moved"),
    data: Schema.Struct({ turn: Schema.String }),
  }),
]);
export type Life = Effect.Success<Effect.Success<typeof publishing>["life"]>;
export type Accepted = typeof Edited.Type;
