// The project's process of `AgentsResume.integration.test.ts`: jobs that ask one agent for a review of one commit after another (ticket 4422).
// Node runs this file directly, outside Vitest. The runner, the installed slot, the reviewer, the money, the rows and Git are real. Only
// `find` and `send` of the reviewer's agents are made here, since nothing installed has them yet.
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { NodeServices } from "@effect/platform-node";
import * as Agent from "@kalfa/agents/program";
import * as Builds from "@kalfa/ci/local";
import * as ci from "@kalfa/fabrika/ci";
import { CommitId } from "@kalfa/git/CommitId";
import * as Git from "@kalfa/git/process";
import { Repository } from "@kalfa/git/Repository";
import { AgentId, AgentName, HumanId, Membership, Sender } from "@kalfa/identity";
import * as Identity from "@kalfa/identity/ledger";
import { EntryId, Ledger, RemoteLedger } from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { Tree } from "@kalfa/os";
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
  Stream,
} from "effect";
import { Digest } from "effect/crypto";
import { ChildProcessSpawner } from "effect/process";

import { projectAgents, sessionsOf } from "./Agents.ts";
import { kinds, storeOf } from "./AgentsProcess.process.test-support.ts";
import { hashOf } from "./AgentsResume.agent.test-support.ts";
import { gitSettings } from "./Changes.test-support.ts";
import { computer, database, mounted, place, project, put, read } from "./CI.test-support.ts";
import { deskOf } from "./Planning.ts";
import { type ReviewAgents, reviewerOn, type Reviewing } from "./Reviewer.ts";
import { basis, turn } from "./ReviewRows.test-support.ts";
import { type Asked, type Ended, endOf, Reviews, Sent, unsent } from "./ReviewRows.ts";
import { briefs } from "./RoleBriefs.test-support.ts";
import { handsOn } from "./Runner.test-support.ts";
import { refilling } from "./SessionFill.ts";
import { TicketFailure } from "./TicketHistory.ts";
import { TicketAdmission, tracker } from "./Tracker.ts";

/** The name of the stand-in in the project's file. */
export const HARNESS = "my_own";
/** The jobs of a project, by the names that their processes are started with. */
const JOBS = ["after", "other"] as const;
/** One question of a law about a session, as a job of the project would ask it. */
export const Probe = Schema.fromJsonString(
  Schema.Struct({
    call: Schema.Literals(["resume", "outcome", "said", "origin", "home", "read"]),
    reference: Schema.String,
    /** What differs from the origin of that prompt. */
    but: Schema.Struct({
      start: Schema.optionalKey(Process.Id),
      caller: Schema.optionalKey(Schema.String),
      job: Schema.optionalKey(Schema.String),
    }),
    command: Schema.NonEmptyArray(Schema.String),
  }),
);
export interface Told {
  /** Only the one who asks all the time writes down an "again". The others ask on, as a job does. */
  readonly is: "yes" | "no" | "again" | "refused";
  readonly value?: unknown;
}
/** What a law sees of one review. */
export interface Seen {
  readonly request: string;
  readonly reference: string;
  readonly commit: string;
  /** The name of the conversation that it was asked in. */
  readonly session: string;
  /** How the review ended: the reviewer's words, or why there are none. */
  readonly end: string | null;
  /** What the agents process told of the turn, with its cost. */
  readonly told: readonly string[];
}

const agent = Sender.cases.agent.make({
  id: AgentId.make("scout-1"),
  name: AgentName.make("scout"),
  // The first member of the project, whose command starts all of this.
  actsFor: HumanId.make("member"),
});
const Known = Schema.fromJsonString(
  Schema.Struct({
    agent: Schema.Struct({ name: Process.Name, id: Process.Id, room: Schema.String }),
    jobs: Schema.Array(Schema.Struct({ name: Process.Name, id: Process.Id, room: Schema.String })),
  }),
);
const Reported = Schema.Struct({
  _tag: Schema.Literal("told"),
  report: Schema.Struct({
    _tag: Schema.String,
    reference: Schema.String,
    cost: Schema.optional(Schema.NullOr(Schema.Struct({ amount: Schema.Finite }))),
  }),
});

const projectSide = Effect.fnUntraced(function* (folder: string) {
  const at = (name: string) => join(folder, name);
  const text = (name: string) => (existsSync(at(name)) ? readFileSync(at(name), "utf8") : "");
  const lines = (name: string) => text(name).split("\n").filter(Boolean);
  const looks = Schedule.spaced("20 millis");
  const once = (is: () => boolean) =>
    Effect.repeat(Effect.sync(is), { until: (yes) => yes, schedule: looks });
  /** Stops here while a law holds this place. */
  const hold = (name: string) =>
    Effect.suspend(() => {
      if (!existsSync(at(name))) return Effect.void;
      put(at(name + ".at"), "");
      return Effect.asVoid(once(() => !existsSync(at(name))));
    });

  const file = at("project.db");
  const version = ProgramVersion.make("c".repeat(64));
  const pack = yield* assemble("fabrika", [
    { path: "ci.fab.ts", version, load: Effect.succeed({ ...ci, version }) },
  ]);
  const first = !existsSync(file);
  const { caller, alternate, device } = yield* mounted(file, pack, first);
  const { program: step, name: named } = yield* Effect.scoped(
    Effect.gen(function* () {
      const saved = Sqlite.layer(Sqlite.fromNodeSqlite(yield* database(file)));
      const tree = Tree.layer({ project, computer: computer.place, senders: [caller] });
      return yield* Effect.flatMap(pack.inspect("/packs/fabrika", "ci"), pack.resolve).pipe(
        Effect.provide(tree.pipe(Layer.provide(saved))),
      );
    }),
  );
  const program = Agent.supervise(ProcessLedger.restartAfter([1000, 1000, 1000, 1000, 1000]));
  const tickets = tracker();
  const slot = projectAgents(tickets);
  const git = Context.get(
    yield* Layer.build(Git.layer({ path: storeOf(folder), settings: gitSettings })),
    Repository,
  );
  const commits = lines("commits").map((commit) => CommitId.make(commit));
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const fill = refilling(
    { store: storeOf(folder), read: Builds.reader(spawner) },
    { bytes: 1_000_000, time: Duration.seconds(30) },
  );
  const refill: Reviewing<never>["refill"] = (commit, home) =>
    Effect.tap(fill(commit, home), () => hold("hold-moved"));
  /** Each ticket is the work of one job. A later life knows it too. */
  const holderOf = (ticket: number) => "holder-" + ticket;
  const ticketOf = (job: string) => {
    for (let n = 1; ; n++) {
      const holder = text(holderOf(n));
      if (holder === job) return n;
      if (!holder) {
        put(at(holderOf(n)), job);
        return n;
      }
    }
  };
  const facts: Parameters<Node.PayingHost["turns"]>[0] = {
    current: (_tx, asked) =>
      Result.succeed({
        reservation: {
          holder: Process.Id.make(text(holderOf(JSON.parse(asked.work).ticket))),
          version: 1,
        },
        about: asked.about,
        same: true,
      }),
    budget: () => Result.succeed(20),
  };

  let host: Node.PayingHost | undefined;
  const target = yield* Deferred.make<(typeof Known.Type)["agent"]>();
  const hands = yield* Deferred.make<ReturnType<typeof handsOn>>();
  const before = performance.now();
  const runner = yield* Node.openWith(
    {
      file,
      computer,
      programs: [step, program],
      versions: new Map<Program.Any, string>([
        [step, version],
        [program, slot.version],
      ]),
      senders: [caller],
      admissions: [{ tag: TicketAdmission, admission: tickets.admission }],
    },
    (given) =>
      Effect.gen(function* () {
        host = given;
        const scope = yield* Effect.scope;
        const paid = given.turns(facts);
        const { own } = paid;
        if (!own) return yield* Effect.die("more than one key");
        const listed = {
          ...given,
          turns: {
            ...paid,
            own: {
              ...own,
              admit: (ask: unknown) => Effect.andThen(hold("hold-admit"), own.admit(ask)),
            },
          },
        };
        const mine = { project, settings: folder } as Parameters<typeof slot.turns.install>[0];
        const turns = Context.getUnsafe(
          yield* Effect.orDie(slot.turns.install(mine, listed)),
          Agent.Turns,
        );
        const sessions = sessionsOf(mine);
        if (!sessions) return yield* Effect.die("the installed slot has no agents");
        const agents: ReviewAgents<
          Effect.Error<ReturnType<Effect.Success<ReturnType<typeof sessions.home>>["read"]>>
        > = {
          ...sessions,
          issue: (origin, request) =>
            Effect.tap(sessions.issue(origin, request), ({ reference }) =>
              Effect.sync(() => {
                const hash = request._tag === "prompt" ? hashOf(request.text) : "";
                appendFileSync(at("issued"), JSON.stringify({ reference, hash }) + "\n");
              }),
            ),
          find: ({ to }) =>
            Effect.flatMap(Deferred.await(target), ({ id }) =>
              to.id === id
                ? Effect.succeed({ agent, origin: { start: id, caller: "signed" } })
                : Effect.fail({ _tag: "NoReviewer" } as const),
            ),
          send: (_agent, reference) =>
            Effect.gen(function* () {
              const to = yield* Deferred.await(target);
              yield* hold("hold-send");
              const { submit } = yield* Deferred.await(hands);
              const message = { _tag: "prompt", data: { reference } };
              yield* Effect.orDie(submit({ ...to, computer: computer.place }, reference, message));
            }),
        };
        const desk = deskOf(
          given,
          { name: named, version },
          { project, computer: computer.place },
          paid,
        );
        const reviewer = yield* reviewerOn(desk, { name: named, version }, project, {
          tracker: tickets,
          agents,
          refill,
          briefs,
        }).pipe(Effect.provideService(Repository, git), Effect.provide(Digest.layerWebCrypto));
        const rows = given.ledger
          .transaction((tx) => Reviews.read(tx, project))
          .pipe(Effect.flatMap(Effect.fromResult), Effect.orDie);
        const save = (row: Parameters<typeof tickets.reviews.save>[2]) =>
          given.ledger
            .transaction((tx) => tickets.reviews.save(tx, project, row))
            .pipe(Effect.flatMap(Effect.fromResult), Effect.orDie);
        /** Again until it is no "ask again", as the host of `review` does. */
        const patient = <A, E extends { readonly _tag: string }, R>(run: Effect.Effect<A, E, R>) =>
          Effect.retry(run, {
            while: (error) =>
              !["Refused", "TooLarge", "NoReviewer", "NoRoleBrief"].includes(error._tag) &&
              !(error instanceof TicketFailure && error.reason !== "unavailable"),
            schedule: Schedule.spaced("50 millis"),
          });
        /** One review, from wherever an earlier life left it. */
        const review = Effect.fnUntraced(function* (
          bound: Parameters<typeof reviewer.take>[0],
          commit: CommitId,
          recipient: typeof Process.Id.Type,
        ) {
          const request = bound[2];
          let one: Asked | undefined = (yield* rows).turnOf(request);
          if (!one) {
            const job = yield* patient(desk.jobOf(bound));
            const to = yield* Deferred.await(target);
            const found = yield* patient(
              reviewer.find(
                Program.ActorName.make({ name: agent.name, to: { ...to, computer: place } }),
                job,
                bound,
              ),
            );
            const ticket = { ...basis.ticket, ticket: ticketOf(job) };
            const known = {
              job,
              version: 1,
              change: turn("any").change,
              basis: { ...basis, ticket, commit, base: [commits[0]!], brief: found.brief },
            };
            const { reference } = yield* patient(reviewer.issue(bound, found, known));
            one = turn(request, { step: recipient, agent, reference, ...known });
            yield* save(one);
          }
          const turned = one;
          const now = yield* rows;
          if (now.endOf(turned)) return;
          const finish = (end: Ended) => save(end);
          if (!now.isSent(turned)) {
            const no = yield* patient(Effect.as(reviewer.take(bound, turned), undefined)).pipe(
              Effect.catchTag("Refused", ({ why }) => Effect.succeed(why)),
            );
            if (no) return yield* finish(unsent(turned, no));
            yield* save(Sent.make({ request: EntryId.make(request) }));
          }
          const look = patient(reviewer.said(turned));
          let said = yield* look;
          if (!said) yield* patient(reviewer.send(turned));
          while (!said) {
            yield* Effect.sleep("50 millis");
            said = yield* look;
          }
          yield* finish(endOf(turned, said));
        });
        const broken = (cause: Parameters<typeof kinds>[0]) =>
          Effect.sync(() => appendFileSync(at("broken"), kinds(cause).join(", ") + "\n"));
        const working = new Set<string>();
        /** The step that asks for a review. A later life hands it over again. */
        const check: ci.Check["Service"]["call"] = ({ commit, id }) =>
          Effect.gen(function* () {
            const recipient = yield* ProcessLedger.Recipient;
            if (!recipient) return yield* Effect.die("no step");
            if (working.has(id)) return;
            working.add(id);
            const bound = [named, version, id, { _tag: "check", data: { commit } }] as const;
            yield* review([...bound], CommitId.make(commit), recipient).pipe(
              Effect.provideService(ProcessLedger.Recipient, recipient),
              Effect.tapCause(broken),
              Effect.forkIn(scope),
            );
          }).pipe(Effect.orDie);

        const probe = Effect.fnUntraced(function* ({
          call,
          reference,
          but: { job, ...but },
          command,
        }: typeof Probe.Type) {
          const from = Effect.map(sessions.origin(reference), (origin) => ({
            ...origin,
            ...but,
            work: { ...origin.work, ...(job !== undefined && { job }) },
          }));
          const limit = { bytes: 1_000_000, time: Duration.seconds(10) };
          const asks = {
            resume: sessions.resume(reference),
            outcome: sessions.outcome(reference),
            said: sessions.said(reference),
            origin: sessions.origin(reference),
            home: Effect.map(Effect.flatMap(from, sessions.home), ({ folder }) => folder),
            read: from.pipe(
              Effect.flatMap(sessions.home),
              Effect.flatMap(({ read }) => read(command, limit, Stream.make(Buffer.from("given")))),
              Effect.map((bytes) => Buffer.from(bytes).toString()),
            ),
          };
          return yield* (
            asks[call] as Effect.Effect<unknown, Effect.Error<(typeof asks)[typeof call]>>
          ).pipe(
            Effect.map((value): Told => ({ is: "yes", value })),
            Effect.catchTags({
              NoSession: () => Effect.succeed<Told>({ is: "no" }),
              AgentsUnavailable: () => Effect.succeed<Told>({ is: "again" }),
              ContainerRefused: ({ reason }) =>
                Effect.succeed<Told>({ is: "refused", value: reason }),
            }),
          );
        });
        // Asked from inside the installer, so while the project still opens too.
        const probing = new Set<number>();
        yield* Effect.sync(() => {
          for (let n = 0; existsSync(at("probe-" + n)); n++)
            if (!probing.has(n) && !existsSync(at("told-" + n))) {
              probing.add(n);
              return Option.some(n);
            }
          return Option.none<number>();
        }).pipe(
          Effect.flatMap(
            Option.match({
              onNone: () => Effect.sleep("10 millis"),
              onSome: (n) =>
                probe(Schema.decodeSync(Probe)(text("probe-" + n))).pipe(
                  Effect.repeat({ until: ({ is }) => is !== "again", schedule: looks }),
                  Effect.tap((told) =>
                    Effect.sync(() => put(at("told-" + n), JSON.stringify(told))),
                  ),
                  Effect.tapCause(broken),
                  Effect.forkIn(scope),
                ),
            }),
          ),
          Effect.forever,
          Effect.forkScoped,
        );
        /** Whoever asks again and again whether a session goes on, from before the project is open. */
        yield* Effect.suspend(() => {
          const reference = text("watch");
          if (!reference) return Effect.void;
          return Effect.map(
            probe({ call: "resume", reference, but: {}, command: ["true"] }),
            ({ is, value }) =>
              appendFileSync(at("watched"), (is === "yes" ? String(value) : is) + "\n"),
          );
        }).pipe(Effect.andThen(Effect.sleep("10 millis")), Effect.forever, Effect.forkScoped);
        const files = tickets.files({ project, jobOf: given.jobOf });
        /** What is saved of each review. The file belongs to this process while it is open, so a law reads it there. */
        yield* Effect.gen(function* () {
          const reviews = yield* rows;
          const told = (yield* read(given.ledger, "os/turns"))
            .map(({ body }) => body)
            .filter(Schema.is(Reported))
            .map(({ report }) => report);
          const seen = yield* Effect.forEach(reviews.all, (one) =>
            Effect.gen(function* () {
              const { reference, request } = one;
              const from = Option.getOrThrow(yield* files.prompted(reference));
              const end = reviews.endOf(one);
              return {
                request,
                reference,
                commit: one.basis.commit,
                session: from.work.job,
                end: !end
                  ? null
                  : end._tag === "failed"
                    ? end.why
                    : end.answer._tag === "changes"
                      ? end.answer.notes.join("\n")
                      : end.answer._tag,
                told: told
                  .filter((report) => report.reference === reference)
                  .map(({ _tag, cost }) => (cost ? _tag + " " + cost.amount : _tag)),
              } satisfies Seen;
            }),
          );
          put(at("reviews"), JSON.stringify(seen));
        }).pipe(
          Effect.provideService(Ledger, given.ledger),
          Effect.tapCause(broken),
          Effect.andThen(Effect.sleep("50 millis")),
          Effect.forever,
          Effect.forkScoped,
        );
        // Everybody can be asked by now, and no agent is up before the project is open.
        yield* hold("hold-open");
        return Context.make(ci.Observe, { contract: ci.observe, call: () => Effect.void }).pipe(
          Context.add(ci.Check, { contract: ci.check, call: check }),
          Context.add(Agent.Turns, turns),
        );
      }),
  );
  put(at("opened"), String(Math.round(performance.now() - before)));
  const { ledger, agents } = host!;
  const handed = handsOn({
    runner,
    ledger,
    pack,
    name: "ci",
    program: step,
    version,
    sender: caller,
    alternate,
    device,
  });
  if (first) {
    if (!device || !agents) return yield* Effect.die("not the first start");
    const { home, services } = yield* agents;
    const members = yield* Membership.make.pipe(
      Effect.provide(Identity.layer),
      Effect.provideService(RemoteLedger, ledger),
    );
    const none = { typed: null, resolved: null };
    const session = Agent.make({
      signer: device,
      error: Schema.Never,
      program,
      version: slot.version,
      home,
    });
    const context = services.pipe(
      Context.add(Ledger, ledger),
      Context.add(Membership, members),
      Context.add(Agent.Turns, {
        contract: Agent.operation,
        call: () => Effect.die("the turns of whoever summoned"),
        retire: () => Effect.void,
      }),
    );
    const { name, id } = yield* session
      .summon({ name: agent.name, project, harness: HARNESS, model: none, effort: none }, agent.id)
      .pipe(Effect.provideContext(context));
    const room = yield* home.room(agent.id);
    const jobs = yield* Effect.forEach(JOBS, (job) =>
      Effect.map(handed.start("ci as " + job), ({ to }) => ({
        name: to.name,
        id: to.id,
        room: to.room,
      })),
    );
    put(at("known"), Schema.encodeSync(Known)({ agent: { name, id, room }, jobs }));
    yield* once(() => existsSync(at("stop"))).pipe(
      Effect.andThen(session.stop(agent.id)),
      Effect.andThen(Effect.sync(() => put(at("stopped"), ""))),
      Effect.provideContext(context),
      Effect.forkScoped,
    );
  }
  const known = Schema.decodeSync(Known)(text("known"));
  yield* Deferred.succeed(target, known.agent);
  yield* Deferred.succeed(hands, handed);
  // Each job asks its next question by itself, once it has the answer to the one before. A repeat is the same message.
  yield* Effect.forEach(
    known.jobs,
    (to, job) =>
      Effect.gen(function* () {
        for (let n = 0; ; n++) {
          const name = "questions-" + job;
          yield* once(() => lines(name).length > n);
          const data = { commit: lines(name)[n]! };
          const request = "ask-" + job + "-" + n;
          yield* handed.submit({ ...to, computer: place }, request, { _tag: "check", data });
          yield* once(() =>
            (JSON.parse(text("reviews") || "[]") as Seen[]).some(
              (one) => one.request === request && one.end !== null,
            ),
          );
        }
      }),
    { concurrency: "unbounded", discard: true },
  ).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => appendFileSync(at("broken"), kinds(cause).join(", ") + "\n")),
    ),
    Effect.forkScoped,
  );
});

if (import.meta.main) {
  const [folder = ""] = process.argv.slice(2);
  process.umask(0o077);
  await Effect.runPromise(
    Effect.gen(function* () {
      yield* projectSide(folder);
      process.stdout.write("up\n");
      return yield* Effect.never;
    }).pipe(
      Effect.tapCause((cause) => Effect.sync(() => console.error("project", kinds(cause)))),
      Effect.scoped,
      Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)),
    ),
  );
}
