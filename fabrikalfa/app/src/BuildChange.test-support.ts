// `build` as a person types it, with every script and program of the real pack under it, on a real project file: the tickets, the reservations,
// the saved plan, the session files, real Git and the local code host with its two processes. Only the builder is a stand-in, and it works in
// a real worktree, so no turn costs money. Time is the test clock's, which stands still while a program of this process runs.
import type { NodeServices } from "@effect/platform-node";
import { NoSession } from "@kalfa/agents";
import { CheckPlan, check } from "@kalfa/fabrika/work/check_plan";
import { Repository } from "@kalfa/git/Repository";
import { EntryId, Ledger } from "@kalfa/ledger";
import { BranchHosts, SendDoor, Tree } from "@kalfa/os";
import type * as Node from "@kalfa/os/node";
import { ProgramVersion } from "@kalfa/os/version";
import { Process, Program } from "@kalfa/program";
import { Context, Duration, Effect, Layer, Result, Schedule, type Schema, Scope } from "effect";
import type { Digest } from "effect/crypto";
import { TestClock } from "effect/testing";

import { turnHosts } from "./AgentTurns.ts";
import { type mounted, place, project, read as rowsOf, type Target } from "./CI.test-support.ts";
import { type Closed, TESTS } from "./Edits.test-support.ts";
import { type Builders, installEdits, NoBuilder, rulesOf } from "./Edits.ts";
import { AFRESH, TWO, world } from "./EditsReal.test-support.ts";
import { configured } from "./Land.test-support.ts";
import { scene as folder } from "./LocalHosts.test-support.ts";
import { Place, projectHosts } from "./LocalHosts.ts";
import { localPrograms } from "./LocalPrograms.ts";
import type { buildPacks } from "./Packs.ts";
import { joined } from "./PlanningHost.test-support.ts";
import { reads, turned } from "./PlanRows.test-support.ts";
import { planSource } from "./PlanRows.ts";
import { PlanSource } from "./Plans.ts";
import { installPushes } from "./Pushes.ts";
import { briefs } from "./RoleBriefs.test-support.ts";
import { type Installed, type Life, Rest, run, stage, until } from "./ScriptStage.test-support.ts";
import { target } from "./SessionFiles.test-support.ts";
import { idOf } from "./TicketHistory.ts";
import { ticketHosts } from "./Tickets.ts";
import { TicketAdmission, tracker } from "./Tracker.ts";

const ROOT = "/packs/fabrika";
const BUILD = ROOT + "/build";
type Pack = Effect.Success<ReturnType<typeof buildPacks>>;
type Mounted = Effect.Success<ReturnType<typeof mounted>>;
type Origin = Parameters<Builders<Closed>["issue"]>[0];
type Job = typeof Target.Type;
const START = Process.Id.make("00000000-0000-4000-8000-0000000000aa");
const poll = Duration.seconds(1);

/** What the project has of a plan for ticket 1. */
export type Planned =
  /** One that fits. */
  | "fits"
  | "none"
  /** Accepted before the ticket got one more criterion. */
  | "old"
  /** The ticket names one, and its own rows are not there. */
  | "without its rows"
  /** One that fits, on a kalfa that has no `plan_work`, as every installed one today. */
  | "without plan_work";

/** What one turn of the builder does in its worktree, and whether it comes to its end. */
export interface Turn {
  readonly does: string;
  readonly ends?: false;
}
/** A first edit: a test, and then `a.txt`. */
export const first: Turn = { does: AFRESH + TWO };
/** One more commit, which leaves this text in `a.txt`. */
export const again = (text: string): Turn => ({
  does: `echo ${text} > a.txt\ngit add -A\ngit commit -q -m ${text}\n`,
});

/** Which step of `build_change` each one is. */
const STEPS = { editor: 0, writer: 3 } as const;
/** How many programs that this process started run now. */
const programsRunning = () =>
  process.getActiveResourcesInfo().filter((kind) => kind === "ProcessWrap").length;

const sceneOf = Effect.fnUntraced(function* (
  pack: Pack,
  planned: Planned,
  /** What the builder does, turn by turn. One turn more is a fault of the law. */
  turns: readonly Turn[],
) {
  const { on, local, at } = yield* TestClock.withLive(
    Effect.gen(function* () {
      const on = yield* world;
      const local = yield* folder;
      // The builders' own repository is the project's one.
      const at = Place.make({ ...local.place, git: on.root + "/ours" });
      yield* local.child("builds", "never", at);
      yield* local.child("queue", "never", at);
      yield* Effect.scoped(
        Effect.retry(
          Layer.build(projectHosts(at)),
          Schedule.max([Schedule.spaced("50 millis"), Schedule.recurs(200)]),
        ),
      );
      return { on, local, at };
    }),
  );
  /** The build host and the queue process run all the time. Any other program of this process is one that somebody waits for. */
  const lasting = programsRunning();
  const rest = TestClock.withLive(
    Effect.repeat(Effect.sleep("1 millis"), { while: () => programsRunning() > lasting }),
  ).pipe(Effect.asVoid);
  const tickets = tracker();
  const file = local.root + "/project.db";

  // ---- the builder

  const issued = new Map<string, Origin>();
  /** Each paid turn, in order. */
  const paid: string[] = [];
  const over = new Set<string>();
  const refused = new Set<string>();
  let agent: Effect.Success<ReturnType<typeof joined>>;
  let opened: Node.PayingHost;
  const booking = () => opened.turns(turnHosts(tickets, 100));
  const attemptOf = (reference: string) => ({
    reference,
    turn: "turn:" + reference,
    attempt: reference.replace(/^./u, (c) => (c === "0" ? "1" : "0")),
  });
  /** Tells the project that a turn is over and what it cost, as its computer does. */
  const ended = Effect.fnUntraced(function* (caller: Mounted["caller"], reference: string) {
    const attempt = attemptOf(reference);
    yield* booking().record(caller, { _tag: "ended", ...attempt, reason: "end_turn" });
    const cost = { amount: 0.5, currency: "USD" };
    yield* booking().record(caller, { _tag: "cost", ...attempt, count: 0, cost });
    over.add(reference);
  });
  const builders = (caller: Mounted["caller"]): Builders<Closed> => ({
    find: ({ name }, job) =>
      name === agent.name
        ? Effect.succeed({
            agent,
            origin: {
              start: START,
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
        issued.set(reference, origin);
        return { reference };
      }),
    send: (_, reference) =>
      Effect.gen(function* () {
        if (paid.includes(reference) || refused.has(reference)) return;
        const origin = issued.get(reference)!;
        const { ledger, jobOf } = opened;
        const own = tickets.files({ project, jobOf });
        yield* on.real.open(origin, own, ledger, (_name, run) => run);
        // The project is asked to pay, as a computer asks it before each turn.
        const decision = yield* booking().admit(caller, attemptOf(reference));
        if (decision._tag !== "yes") {
          refused.add(reference);
          return;
        }
        const turn = turns[paid.push(reference) - 1];
        if (!turn) return yield* Effect.die("a turn that nobody asked for");
        on.turn.turn = turn.does;
        yield* on.real.work(origin);
        if (turn.ends !== false) yield* ended(caller, reference);
      }).pipe(Effect.orDie),
    origin: (reference) =>
      Effect.suspend(() => {
        const origin = issued.get(reference);
        return origin ? Effect.succeed(origin) : Effect.fail(new NoSession());
      }),
    outcome: (reference) =>
      Effect.sync(() =>
        over.has(reference)
          ? { how: "ended", reason: "end_turn" }
          : refused.has(reference)
            ? { how: "refused" }
            : undefined,
      ),
    resume: () => Effect.succeed(true),
    home: on.real.home,
  });

  // ---- the project

  /** One request of the person, straight to the ticket's record. */
  const asPerson = (caller: Mounted["caller"], ledger: Ledger["Service"], local: string) => {
    const senders = [caller] as const;
    const request = { issuer: START, local: EntryId.make(local) };
    const scope = {
      project,
      computer: place,
      room: "public",
      recipient: START,
      writer: ProgramVersion.make("f".repeat(64)),
      sentAt: 1,
      request,
    };
    return {
      bound: { ...scope, senders },
      delivery: (operation: string) => ({
        id: Program.DeliveryId.make(idOf(request)),
        metadata: {
          identity: { _tag: "stamped", senders },
          tickets: { ...scope, operation },
        },
      }),
      live: Context.make(Ledger, ledger).pipe(
        Context.add(SendDoor, SendDoor.bound(project, place, senders)),
      ),
    };
  };
  /** The check of a saved plan as `plan_work` makes it, which an app gets with ticket 4441. */
  const checking = (caller: Mounted["caller"], ledger: Ledger["Service"]) =>
    CheckPlan.of({
      contract: check,
      call: ({ id, brief }) =>
        Effect.gen(function* () {
          const { bound, delivery, live } = asPerson(caller, ledger, id);
          const { call } = yield* tickets.bindPlan({ ...bound, _tag: "check_plan", brief }).pipe(
            Effect.provideService(
              PlanSource,
              planSource(place, () => Result.succeed(reads)),
            ),
            Effect.provideContext(live),
          );
          return yield* call({ ...delivery("check_plan"), brief });
        }).pipe(Effect.orDie),
    });
  const install = Effect.fnUntraced(function* ({ caller, device }: Mounted) {
    if (!device) return yield* Effect.die("no device");
    agent = yield* joined(file, caller, device);
    const tree = yield* Tree;
    // Without its scope: that one closes before the first life.
    const platform = Context.omit(Scope.Scope)(
      yield* Effect.context<
        Layer.Success<typeof NodeServices.layer> | Digest.Digest | Scope.Scope
      >(),
    );
    /** Everything again for each life, as a kalfa that starts has it. */
    const all = Effect.gen(function* () {
      const git = yield* on.repository;
      return {
        // Nobody asks it for a review.
        publishes: yield* localPrograms(
          pack,
          at,
          [
            {
              subject: "program:fabrika/changerequest",
              relation: "pusher",
              object: `branches:${target.repository}/fabrikalfa/**`,
            },
          ],
          undefined,
        ),
        edits: yield* installEdits(pack, {
          hosts: turnHosts(tickets, 100),
          builders: builders(caller),
          tickets,
          target,
          briefs,
          rules: {
            first: rulesOf({ commits: { least: 2, most: 2 }, tests: TESTS }),
            fix: rulesOf({ commits: { least: 1, most: 4 }, tests: [] }),
          },
          limit: { bytes: 64 * 1024 * 1024, time: Duration.minutes(1), commits: 10 },
          tries: 3,
          pause: Duration.seconds(70),
          poll,
        }).pipe(
          Effect.provideService(Repository, git),
          Effect.provideService(
            BranchHosts,
            BranchHosts.local(target.repository, git, Effect.never),
          ),
        ),
        pushes: yield* installPushes(pack, { repository: target.repository, tickets, poll }),
      };
    }).pipe(Effect.provideService(Tree, tree), Effect.provideContext(platform));
    const { publishes, edits, pushes } = yield* all;
    const programs = new Map<Program.Any, string>([
      ...publishes.versions,
      ...[...edits.programs, ...pushes.programs].map(
        ({ program, version }) => [program, version] as const,
      ),
    ]);
    const services: Installed["services"] = (host, versionOf) =>
      Effect.gen(function* () {
        opened = host;
        const { publishes, edits, pushes } = yield* all;
        const ticketed = yield* ticketHosts(
          (path) => Effect.succeed(versionOf(`${ROOT}/${path}`)),
          tickets,
        ).install({ project, computer: place, repository: target.repository }, host);
        return Context.mergeAll(
          planned === "without plan_work"
            ? ticketed
            : Context.add(ticketed, CheckPlan, checking(caller, host.ledger)),
          yield* publishes.services(host),
          yield* edits.services(host),
          yield* pushes.services(host),
        );
      }).pipe(Effect.orDie);
    return {
      programs,
      admissions: [{ tag: TicketAdmission, admission: tickets.admission }],
      services,
    };
  });
  const { open, caller } = yield* stage(file, pack, [BUILD], install, undefined, yield* configured);

  /** Files ticket 1, and records its plan. */
  const files = Effect.fnUntraced(function* ({ ledger }: Life) {
    const person = (local: string) => asPerson(caller, ledger, local);
    const args = { title: "Help link", body: "", criteria: ["Help opens a page."] };
    const filed = person("file");
    const { filing } = yield* tickets
      .bind({ ...filed.bound, _tag: "file_ticket", args })
      .pipe(Effect.provideContext(filed.live));
    yield* filing.call({ args, ...filed.delivery("file_ticket") });
    const plan = person("plan");
    const recorded = Effect.gen(function* () {
      if (planned === "none") return;
      if (planned === "without its rows")
        return yield* tickets.recordPlan(plan.bound, {
          ticket: 1,
          expected: 1,
          plan: {
            source: "planner",
            version: "v1",
            inputs: "inputs",
            result: "result",
            parts: [{ text: "Add the link." }],
            corrections: [],
          },
        });
      return yield* tickets.savePlan(plan.bound, turned(), "Add the link.", 120);
    });
    const saved = yield* recorded.pipe(Effect.provideContext(plan.live));
    if (saved && saved._tag !== "recorded") return yield* Effect.die(saved);
    if (planned !== "old") return;
    const edit = person("edit");
    yield* tickets
      .editCriterion(edit.bound, {
        _tag: "add",
        ticket: 1,
        expected: 2,
        words: "Help opens in one click.",
      })
      .pipe(Effect.provideContext(edit.live));
  });

  // ---- what a law does and reads

  const start = (life: Life, name = "tea", ticket = 1) =>
    life.start(BUILD, `build --ticket ${ticket} --by @scribe as ${name}`, "start-" + name);
  /** A step of the `build_change` in this job. */
  const step = (life: Life, job: Job, name: keyof typeof STEPS) =>
    Effect.flatMap(life.stepOf(job, 2), (builder) => life.stepOf(builder, STEPS[name]));
  /** Waits until the job said so many things, and gives all it said. */
  const told = (life: Life, job: Job, count: number) =>
    until(
      `word ${count} of the job`,
      Effect.map(life.told(job), (all) => (all.length >= count ? all : undefined)),
    );
  const rows = (life: Life, stream: string) =>
    Effect.map(rowsOf(life.ledger, `${stream}/${project}`), (all) =>
      all.map(({ body }) => body as Schema.JsonObject & { readonly _tag: string }),
    );
  /** The job's branch, which its writer named: its commits on top of the starting one, oldest first, with the text of `a.txt` in each. */
  const branch = Effect.fnUntraced(function* (life: Life, job: Job) {
    const writer = yield* step(life, job, "writer");
    const name = "fabrikalfa/1-" + writer.id.slice(0, 8);
    const text = yield* on.ours(
      `for c in $(git rev-list --reverse ${on.base}..${name}); do echo "$c $(git show $c:a.txt)"; done`,
    );
    return {
      name,
      commits: text
        .trim()
        .split("\n")
        .map((line) => {
          const [commit = "", text = ""] = line.split(" ");
          return { commit, text };
        }),
    };
  });
  return {
    open,
    files,
    start,
    step,
    told,
    rows,
    branch,
    paid,
    /** Lets the last turn come to its end. */
    ends: Effect.suspend(() => ended(caller, paid.at(-1)!)),
    /** Types a fix to the job of this name. */
    fix: (life: Life, id: string, notes: string, name = "tea") =>
      life.type(`@${name} fix --notes "${notes}"`, id),
    /** Every row of a paid turn that the project saved. */
    turns: (life: Life) =>
      Effect.map(rowsOf(life.ledger, "os/turns"), (all) => all.map(({ type }) => type)),
    /** Puts one more commit on a branch, as a person with plain Git does, and gives its id. */
    pushesByHand: (name: string) =>
      Effect.map(
        on.ours(
          `c=$(git -c user.name=person -c user.email=person@example.com commit-tree ${name}^{tree} -p ${name} -m "by hand")
git update-ref refs/heads/${name} $c
echo $c`,
        ),
        (text) => text.trim(),
      ),
    rest,
  };
});
export type Scene = Effect.Success<ReturnType<typeof sceneOf>>;

/** Runs one law on a project of its own. */
export const law = <A, E>(
  use: (
    scene: Scene,
  ) => Effect.Effect<A, E, Layer.Success<typeof NodeServices.layer> | Digest.Digest | Scope.Scope>,
  ...scene: Parameters<typeof sceneOf>
) =>
  run(Effect.flatMap(sceneOf(...scene), (f) => use(f).pipe(Effect.provideService(Rest, f.rest))));
