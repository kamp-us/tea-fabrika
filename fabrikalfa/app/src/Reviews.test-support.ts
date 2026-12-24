// What the laws of `review` share: a ticket with a plan, a job that holds it, one open change of a builder's pushed commit with its passed build,
// and a scripted reviewer that keeps its own book. All of it outlives the installed host, which a law stops at a chosen call and starts again.
import { expect } from "@effect/vitest";
import * as Builds from "@kalfa/ci/local";
import { Check, CodeHost, Errors, Read, RepositoryPath } from "@kalfa/codehost";
import * as deliver from "@kalfa/fabrika/deliver";
import * as review from "@kalfa/fabrika/review";
import type { CommitId } from "@kalfa/git/CommitId";
import * as Ref from "@kalfa/git/Ref";
import { NoSuchCommit, Repository } from "@kalfa/git/Repository";
import type { TreeId } from "@kalfa/git/Tree";
import { type Ledger, Revision } from "@kalfa/ledger";
import { BranchSettings, SendFailed } from "@kalfa/os";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import {
  Context,
  Deferred,
  Duration,
  Effect,
  Option,
  Redacted,
  Result,
  Schema,
  Semaphore,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";

import { editRows } from "./Authors.test-support.ts";
import { buildsOf, values } from "./Builds.test-support.ts";
import { world as changeWorld } from "./ChangeReads.test-support.ts";
import { ReviewHost } from "./LocalHosts.ts";
import { repository } from "./Merges.test-support.ts";
import { agentOf, basis } from "./ReviewRows.test-support.ts";
import type { Asked, Said } from "./ReviewRows.ts";
import { type Reviewers, reviewing } from "./Reviews.ts";
import type { Role } from "./RoleBriefs.ts";
import { plan, project, request } from "./Tracker.test-support.ts";

const BRANCH = "work/1";
const NAME = "/packs/fabrika/review";
const follower = { name: "/packs/fabrika/deliver", version: "installed" };
/** One agent of the project, by its id, under the name it is asked by. */
export const agents = {
  forge: agentOf("a-forge", "forge"),
  scout: agentOf("a-scout", "scout"),
  ranger: agentOf("a-ranger", "ranger"),
} as const;
type AgentName = keyof typeof agents;
export const checkRow = (relation = "checker", object = `checks:${repository}`) =>
  Schema.decodeUnknownSync(
    BranchSettings.relationship(RepositoryPath.RepositoryPath.make(object.split(":")[1]!)),
  )({
    subject: "program:fabrika/review",
    relation,
    object,
  });
const readToken = Schema.decodeUnknownSync(review.reviewed.token);
const readReply = Schema.decodeUnknownSync(
  Schema.Struct({
    _tag: Schema.Literal("@reviewed"),
    data: Schema.Struct({ result: Schema.Struct({ value: Schema.Json }) }),
  }),
);
const follows = Result.getOrThrow(
  Program.bind(
    { declaration: deliver.declaration, implementation: deliver.implementation },
    { name: follower.name },
  ),
);
const down = () => new Errors.HostUnavailable({ cause: Redacted.make("down") });
type Values = typeof values;

/** Runs this with the clock moved on, one second at a time, until it has ended. */
export const inTime = <A, E, R>(run: Effect.Effect<A, E, R>) =>
  Effect.raceFirst(
    run,
    TestClock.adjust("1 second").pipe(Effect.andThen(Effect.yieldNow), Effect.forever),
  );
/** Lets the host look again and again. A law asks after it that nothing was answered. */
export const settle = TestClock.adjust("1 second").pipe(
  Effect.andThen(Effect.yieldNow),
  Effect.repeat({ times: 30 }),
);

/** `planned`: whether the ticket has a plan. */
export const worldOf = Effect.fnUntraced(function* (planned: boolean) {
  const s = yield* changeWorld;
  const { ledger, git } = s;
  const edit = editRows(s.append);
  const builds = buildsOf(ledger);
  const ticket = yield* s.file();
  const asked = yield* s.brief(ticket);
  if (planned) yield* s.record(request("plan"), ticket, asked.revision, plan(""));
  const job = yield* s.job();
  const take = Effect.fnUntraced(function* () {
    expect(yield* s.take(job, yield* s.brief(ticket))).toMatchObject({ _tag: "held" });
  });
  yield* take();
  const writer = yield* s.writer(BRANCH);
  const treeOf = (commit: CommitId) => Effect.map(git.readCommit(commit), ({ tree }) => tree);

  // ---- the change
  let opened: Effect.Success<ReturnType<typeof s.open>> | undefined;
  /** One more commit on the change's branch. */
  const commit = Effect.fnUntraced(function* (more?: Parameters<typeof s.commit>[1]) {
    const id = yield* s.commit(BRANCH, more);
    return { commit: id, tree: yield* treeOf(id) };
  });
  /** Our own push of a commit, with its answer unless a law leaves that out. */
  const push = Effect.fnUntraced(function* (
    made: { readonly commit: CommitId; readonly tree: TreeId },
    named: { readonly job?: string; readonly answered?: boolean } = {},
  ) {
    const send = s.ask(writer, job.step.id, named.job ?? job.owner.id, [
      { tree: made.tree, message: "work" },
    ]);
    yield* send.accepted;
    yield* send.asked;
    yield* send.settled(made.commit);
    if (!opened) {
      opened = yield* s.open(BRANCH);
      yield* send.opened(opened.number);
    }
    if (named.answered !== false) yield* send.pushed(opened.number, made.commit);
  });
  /** A commit of a builder of this job, pushed and built. */
  const build = Effect.fnUntraced(function* (by: AgentName = "forge") {
    const made = yield* commit();
    yield* edit(agents[by], ticket, s.root, [made.tree], job.owner.id);
    yield* push(made);
    yield* builds.add(made.commit);
    return made.commit;
  });

  /** The script of a job, this one unless a law names another, asks a program of its own about a commit, `deliver` unless a law names another. */
  const slots = new Map<string, number>();
  const follow = Effect.fnUntraced(function* (
    commit: CommitId,
    {
      by = job,
      input = "observe",
      program = follower.name,
    }: {
      readonly by?: Pick<typeof job, "owner">;
      readonly input?: string;
      readonly program?: string;
    } = {},
  ) {
    const { id } = by.owner;
    // The scripts of these jobs have four steps of their own.
    const slot = slots.get(id) ?? 4;
    slots.set(id, slot + 1);
    const step = yield* s.writer(BRANCH, { step: { program, of: by.owner, slot }, args: null });
    const send = s.ask(step, id, id, [], { _tag: input, data: { commit } });
    yield* send.accepted;
    const delivery = { project, repository, name: step.name, id: step.id, request: send.id };
    return {
      ...send,
      /** The last rows that a delivery saves, once nothing of it can merge any more. Its program tells this end, or keeps quiet of `own`. */
      ends: Effect.fnUntraced(function* (end: Schema.JsonObject) {
        const save = (tag: string, more: Schema.JsonObject) =>
          s.append("os/deliveries", tag + send.id, tag, { _tag: tag, ...delivery, ...more });
        yield* save("leaving", { end, out: [] });
        yield* save("left", {});
      }),
      lands: (commit: CommitId, merged: CommitId) =>
        s.append("os/deliveries", "landed" + send.id, "landed", {
          _tag: "landed",
          ...delivery,
          commit,
          merged,
        }),
    };
  });

  // ---- where a life stops
  /** Every call that leaves the host, in order. */
  const calls: string[] = [];
  let stop:
    | {
        readonly at: number | string;
        readonly when: "before" | "after";
        readonly hit: Deferred.Deferred<void>;
      }
    | undefined;
  /** What happens in the project just before a call of this name, once. Every other call waits until it is over. */
  let met: { readonly name: string; readonly run: Effect.Effect<unknown, unknown> } | undefined;
  const meeting = yield* Semaphore.make(1);
  const meets = (name: string) =>
    Effect.suspend(() => {
      const first = met?.name === name ? met.run : Effect.void;
      if (met?.name === name) met = undefined;
      return meeting.withPermit(Effect.orDie(first));
    });
  /** Runs one call of the host. At the chosen one the life ends: before it, or when it is done and nobody heard of it. */
  const port = <A, E, R>(name: string, call: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.suspend(() => {
      calls.push(name);
      const run = Effect.andThen(meets(name), call);
      const here = stop && (calls.length === stop.at || name === stop.at) ? stop : undefined;
      if (!here) return run;
      const over = Effect.andThen(Deferred.succeed(here.hit, undefined), Effect.never);
      return here.when === "before" ? over : Effect.andThen(Effect.exit(run), over);
    });

  // ---- the reviewer
  const script = {
    /** Whom each name finds. */
    names: new Map<string, ReturnType<typeof agentOf>>(
      Object.values(agents).map((agent) => [agent.name, agent]),
    ),
    /** The version of the reviewer's brief. */
    brief: basis.brief,
    /** The role whose brief this build cannot use. */
    noBrief: undefined as Role | undefined,
    large: false,
    /** What the next turns say, or nothing yet. */
    says: (() => ({ _tag: "approved" })) as (commit: CommitId) => Said | undefined,
    refuses: undefined as "asker" | "payer" | "start" | undefined,
    refusesOnce: false,
    /** Whether the money's yes cannot be had right now, and what happens at each try. */
    isHeld: false,
    held: Effect.void as Effect.Effect<unknown, unknown>,
    /** What goes wrong with the next sends and posts, once each. `lost`: it is done and its reply is lost. */
    sends: [] as "lost"[],
    posts: [] as ("lost" | "down" | "refused" | "no commit")[],
    /** Whether the code host answers what check a commit has. */
    looks: true,
    asker: "Live" as "Live" | "Lost" | "Gone",
    /** The requests whose own step has ended. */
    gone: new Set<string>(),
    /** The requests whose own sender may not use the room now. */
    lost: new Set<string>(),
    /** What happens while the turn runs. */
    during: Effect.void as Effect.Effect<unknown, unknown>,
    relationships: [checkRow()],
    jobs: values.jobs as Values["jobs"] | readonly Values["jobs"][number][],
  };
  interface Turn {
    readonly basis: Asked["basis"];
    sent?: true;
    said?: Said | undefined;
  }
  const turns = new Map<string, Turn>();
  /** The commit of each turn that was paid for. */
  const paid: CommitId[] = [];
  const reviewers: Reviewers = {
    find: (by, _job) =>
      port(
        "find",
        Effect.suspend(() => {
          const agent = script.names.get(by.name);
          const { noBrief: role, brief } = script;
          type No = Effect.Error<ReturnType<Reviewers["find"]>>;
          if (!agent) return Effect.fail<No>({ _tag: "NoReviewer" });
          if (role) return Effect.fail<No>({ _tag: "NoRoleBrief", role });
          return Effect.succeed({ agent, brief, told: "", origin: {} as never });
        }),
      ),
    issue: (_request, _origin, { basis }) =>
      port(
        "issue",
        Effect.suspend(() => {
          if (script.large) return Effect.fail({ _tag: "TooLarge" } as const);
          const reference = "turn-" + (turns.size + 1);
          turns.set(reference, { basis });
          // It takes a while, so that two requests of one time meet here.
          return Effect.delay(Effect.succeed({ reference }), "1 second");
        }),
      ),
    take: (_request, { reference }) =>
      port(
        "take",
        Effect.gen(function* () {
          if (script.isHeld) {
            yield* Effect.orDie(script.held);
            return yield* new SendFailed({ reason: "unavailable" });
          }
          const { refuses } = script;
          if (!refuses || turns.get(reference)!.sent) return;
          if (script.refusesOnce) script.refuses = undefined;
          return yield* Effect.fail({ _tag: "Refused", why: refuses } as const);
        }),
      ),
    send: ({ reference }) =>
      port(
        "send",
        Effect.gen(function* () {
          const turn = turns.get(reference)!;
          if (turn.sent) return;
          turn.sent = true;
          paid.push(turn.basis.commit);
          yield* Effect.orDie(script.during);
          turn.said = script.says(turn.basis.commit);
          if (script.sends.shift()) return yield* new SendFailed({ reason: "unavailable" });
        }),
      ),
    said: ({ reference }) =>
      port(
        "said",
        Effect.sync(() => turns.get(reference)?.said),
      ),
  };

  // ---- the code host
  const codeHost = Context.get(s.local, CodeHost.CodeHost);
  const over = ReviewHost.over(repository, {
    host: codeHost,
    poster: Context.get(s.local, CodeHost.PostCheckWriter),
  });
  /** The checks that were posted, in order. */
  const posted: { readonly commit: CommitId; readonly state: string }[] = [];
  const host: ReviewHost["Service"] = {
    look: (commit) =>
      port(
        "look",
        Effect.suspend(() =>
          script.looks
            ? Effect.tap(over.look(commit), Effect.sleep("1 second"))
            : Effect.fail(down()),
        ),
      ),
    publish: (verdict) =>
      port(
        "post",
        Effect.gen(function* () {
          const fault = script.posts.shift();
          if (fault === "down") return yield* down();
          if (fault === "refused") return yield* new Errors.HostRefused({ reason: "denied" });
          if (fault === "no commit") return yield* new NoSuchCommit({ id: verdict.commit });
          posted.push({ commit: verdict.commit, state: verdict.check.state });
          yield* over.publish(verdict);
          if (fault === "lost")
            return yield* new Errors.WriteMayHaveApplied({ cause: Redacted.make("lost") });
        }),
      ),
  };
  const checkOf = (commit: CommitId) =>
    Effect.map(codeHost.get(Read.Read.checks(repository, commit)), ({ checks }) =>
      checks.find(({ name }) => name === "review"),
    );

  // ---- the host's lives
  const stopping: Ledger["Service"] = {
    ...ledger,
    transaction: (step) => port("ledger", ledger.transaction(step)),
  };
  /** Each request as it is in the inbox of one process. */
  const inbox = new Map<
    string,
    { readonly to: typeof Process.Id.Type; readonly message: Schema.Json }
  >();
  /** The first three requests go to processes of their own, all of one job. Any other goes to the first of them. */
  const steps = new Map([
    ["r2", job.step.id],
    ["r3", job.owner.id],
  ]);
  const told = new Map<string, Deferred.Deferred<Schema.Json>>();
  const answers: { readonly id: string; readonly answer: Schema.Json }[] = [];
  const context = s
    .hosts(() => Effect.void)
    .pipe(
      Context.add(Repository, git),
      Context.add(ReviewHost, host),
      Context.add(Builds.Builds, builds.host as Builds.Builds["Service"]),
    );
  /** One life of the host, which takes each request it is given, until the law's scope closes. */
  const open = Effect.fnUntraced(function* (name = NAME) {
    const install = yield* reviewing({
      project,
      computer: s.origin.computer,
      repository,
      tracker: s.db.host,
      reviewers,
      relationships: script.relationships,
      values: { ...values, jobs: script.jobs as Values["jobs"] },
      writer: {
        name: "/packs/fabrika/changerequest",
        version: "installed",
        program: s.writes,
      },
      follower: { ...follower, program: follows },
      poll: Duration.seconds(1),
    }).pipe(Effect.provideContext(context));
    const services = yield* install(
      {
        ledger: stopping,
        // Like the real one it knows a request only for the process that it was sent to.
        asker: (id) =>
          Effect.map(Effect.andThen(meets("asker " + id), ProcessLedger.Recipient), (recipient) => {
            const mail = inbox.get(id);
            return script.asker === "Gone" || script.gone.has(id) || mail?.to !== recipient || !mail
              ? { _tag: "Gone" as const }
              : {
                  _tag: script.lost.has(id) ? ("Lost" as const) : script.asker,
                  message: mail.message,
                };
          }),
        bind: (_name, _version, id) =>
          Effect.succeed({
            recipient: job.deep.id,
            senders: s.origin.senders,
            answer: (_token: string, message: Schema.Json) =>
              port(
                "answer",
                Effect.gen(function* () {
                  if (answers.some((other) => other.id === id)) return true;
                  const answer = readReply(message).data.result.value;
                  answers.push({ id, answer });
                  yield* Deferred.succeed(told.get(id)!, answer);
                  return true;
                }),
              ),
          }) as never,
      },
      { name, version: "v" },
    );
    /** Hands one request to the host. A new life is handed the same one, with the same use of its tool. */
    return Effect.fnUntraced(function* (
      id: string,
      commit: CommitId,
      {
        by = "scout",
        maxAge = "1 minute",
        step = steps.get(id) ?? job.deep.id,
        saved = commit,
      }: {
        readonly by?: string;
        readonly maxAge?: Duration.Input;
        readonly step?: typeof Process.Id.Type;
        /** The commit that its saved message names. */
        readonly saved?: CommitId;
      } = {},
    ) {
      inbox.set(id, { to: step, message: { _tag: "check", data: { commit: saved } } });
      if (!told.has(id)) told.set(id, yield* Deferred.make<Schema.Json>());
      yield* Context.get(services, review.Review)
        .call({
          id: Program.DeliveryId.make(id),
          metadata: {},
          args: {
            by: Schema.decodeUnknownSync(Program.ActorName)({ name: by }),
            reviewMaxAge: Duration.fromInputUnsafe(maxAge),
          },
          commit,
          token: readToken({ tool: "review.check", id: useOf(id) }),
        })
        .pipe(Effect.provideService(ProcessLedger.Recipient, step));
      return Deferred.await(told.get(id)!);
    });
  });
  const uses: string[] = [];
  const useOf = (id: string) => {
    if (!uses.includes(id)) uses.push(id);
    return "00000000-0000-4000-8000-" + String(uses.indexOf(id)).padStart(12, "0");
  };
  const rows = Stream.runCollect(ledger.read("reviews/" + project, Revision.make(0))).pipe(
    Effect.map((all) => all.map(({ body }) => body as { readonly _tag: string })),
  );
  /** Changes what the ticket says, or gives it another plan. */
  const move = Effect.fnUntraced(function* (what: "words" | "plan") {
    const { revision } = yield* s.brief(ticket);
    const n = "move" + revision;
    if (what === "plan") return yield* s.record(request(n), ticket, revision, plan("!"));
    return yield* s.db.host
      .editCriterion(s.binding(request(n)), {
        _tag: "add",
        ticket,
        expected: revision,
        words: "One more " + n,
      })
      .pipe(Effect.provide(s.live));
  });
  return {
    ...s,
    ticket,
    asking: job,
    commit,
    treeOf,
    push,
    edit,
    build,
    builds,
    follow,
    move,
    /** A commit that is on no change of this ticket. */
    elsewhere: s.commit("work/elsewhere"),
    commitOn: (branch: string) => s.commit(branch),
    /** Merged by hand. The host looks at the branch first, as it does before each merge. */
    mergeByHand: (...at: Parameters<typeof s.mergeByHand>) =>
      Effect.andThen(codeHost.get(Read.Read.changeRequest(at[0])), s.mergeByHand(...at)),
    /** The host looks at the branch, and gives its newest commit a number when it has none. */
    numbered: Effect.suspend(() => codeHost.get(Read.Read.changeRequest(opened!))),
    /** Somebody puts the branch back on an older commit. */
    putBack: Effect.fnUntraced(function* (from: CommitId, to: CommitId) {
      const ref = Ref.toRef(Ref.BranchName.make(BRANCH));
      yield* git.moveRef({ ref, from: Option.some(from), to });
    }),
    /** The one process that writes this change. */
    writing: writer,
    /** Another program, or a person, writes the check. Without more it has no state and no words. */
    postByHand: (
      commit: CommitId,
      {
        state = "None",
        summary,
      }: { readonly state?: Check.CheckState; readonly summary?: string } = {},
    ) =>
      Check.postCheck(repository, commit, {
        name: Check.CheckName.make("review"),
        state,
        ...(summary === undefined ? {} : { summary: Check.CheckSummary.make(summary) }),
      }).pipe(Effect.provideContext(s.local)),
    change: () => opened!,
    script,
    turns,
    paid,
    posted,
    checkOf,
    answers,
    calls,
    rows,
    open,
    /** What the reviewer says at last, for a turn that ran without an answer. */
    finish: (said: Said) => {
      for (const turn of turns.values()) if (turn.sent) turn.said ??= said;
    },
    /** Ends the next life at its `at`th call, or at the first of this name. */
    stopAt: Effect.fnUntraced(function* (at: number | string, when: "before" | "after") {
      const hit = yield* Deferred.make<void>();
      calls.length = 0;
      stop = { at, when, hit };
      return Deferred.await(hit);
    }),
    /** Runs this just before the next call of this name. `asker r1`: the next look at who waits for the first request. */
    meet: (name: string, run: Effect.Effect<unknown, unknown>) => {
      met = { name, run };
    },
    goOn: () => {
      stop = undefined;
      calls.length = 0;
    },
  };
});
export const world = worldOf(true);
export type World = Effect.Success<typeof world>;
/** One request in a life of its own, from its asking to its answer. */
export const asked = (
  w: World,
  id: string,
  commit: CommitId,
  options?: Parameters<Effect.Success<ReturnType<World["open"]>>>[2],
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const ask = yield* w.open();
      return yield* inTime(yield* ask(id, commit, options));
    }),
  );
