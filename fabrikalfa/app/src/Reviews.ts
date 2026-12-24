/**
 * The host of `review`: checks for free that a commit can be reviewed and by whom, buys at most one turn of the reviewer for a request, and
 * publishes the verdict from its saved row. What it cannot read now is never taken for a no: the request waits and pays nothing.
 */
import type { AgentsRefused, AgentsUnavailable } from "@kalfa/agents/ledger";
import type * as Agent from "@kalfa/agents/program";
import { Build, type Settings } from "@kalfa/ci";
import * as Builds from "@kalfa/ci/local";
import { ChangeRequest, Read, type RepositoryPath } from "@kalfa/codehost";
import * as changerequest from "@kalfa/fabrika/changerequest";
import * as deliver from "@kalfa/fabrika/deliver";
import * as program from "@kalfa/fabrika/review";
import { CommitId } from "@kalfa/git/CommitId";
import { Repository } from "@kalfa/git/Repository";
import type { Sender } from "@kalfa/identity";
import { EntryId, type Ledger, type Transaction } from "@kalfa/ledger";
import {
  BranchHosts,
  type BranchSettings,
  ChangeHosts,
  Deliveries,
  MayCheck,
  mayCheck,
  Pack,
  PackRefused,
  QueueHosts,
  type SendFailed,
  sentTo,
  type TurnRefused,
} from "@kalfa/os";
import type { PayingHost, ProjectHost } from "@kalfa/os/node";
import { type Process, Program, Tool } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import {
  Clock,
  Context,
  Data,
  type Duration,
  Effect,
  Option,
  Result,
  Schedule,
  Schema,
  Semaphore,
} from "effect";
import type * as Digest from "effect/crypto/Digest";

import { turnHosts } from "./AgentTurns.ts";
import { authorsOf, commitsOf, recorded } from "./Authors.ts";
import { look } from "./ChangeReads.ts";
import { ReviewHost } from "./LocalHosts.ts";
import type { buildPacks } from "./Packs.ts";
import { deskOf } from "./Planning.ts";
import { sameBrief } from "./Plans.ts";
import { holdings, isWithin } from "./Reservations.ts";
import { reviewerOn, type Reviewing } from "./Reviewer.ts";
import {
  Asked,
  type Basis,
  type Ended,
  endOf,
  isPaid,
  Joined,
  Left,
  lookedAt,
  Reviews,
  type Said,
  sameInputs,
  sameJobs,
  Sent,
  type Shown,
  unsent,
  WORK,
} from "./ReviewRows.ts";
import { noBrief, type Role } from "./RoleBriefs.ts";
import { type Checked, history, type TicketFailure } from "./TicketHistory.ts";
import type { tracker as Tracker } from "./Tracker.ts";
import { provenBuild } from "./Verdict.ts";

type Input = Parameters<program.Review["Service"]["call"]>[0];
type Answer = typeof program.reviewed.success.Type;
type Why = Extract<Answer, { readonly _tag: "stuck" }>["why"];
type Id = typeof Process.Id.Type;
type Request = Parameters<ProjectHost["bind"]>;

/** The agents' side cannot say now. It is asked again. */
type Fault = AgentsUnavailable | AgentsRefused | SendFailed | TicketFailure | TurnRefused;
/** What the reviewer is asked about. */
interface About {
  readonly job: Id;
  /** Of the job's reservation. */
  readonly version: number;
  readonly change: typeof ChangeRequest.ChangeNumber.Type;
  readonly basis: Basis;
}
type Origin = Pick<Agent.Origin, "start" | "caller">;
/** Nobody paid, and nobody will for this turn. */
interface Refused {
  readonly _tag: "Refused";
  readonly why: "asker" | "payer" | "start" | "changed" | "ticket" | "cut";
}
/** A live agent, and what the role brief of this job tells it. */
interface Reviewer {
  readonly agent: typeof Sender.cases.agent.Type;
  readonly origin: Origin;
  /** The version of `told`. */
  readonly brief: Basis["brief"];
  readonly told: string;
}
/**
 * Who reviews, and how a turn is asked. A project without one has no `review`. Before `send` every call is free: only a prompt that left can
 * cost money, and the row `sent` is saved before it leaves.
 */
export interface Reviewers {
  /** Whom `--by` meant when it was typed, for the step's saved request. `job` holds the ticket. */
  readonly find: (
    by: Input["args"]["by"],
    job: Id,
    request: Request,
  ) => Effect.Effect<
    Reviewer,
    | Fault
    | { readonly _tag: "NoReviewer" }
    /** This build has no usable brief for one of the roles. */
    | { readonly _tag: "NoRoleBrief"; readonly role: Role }
  >;
  /** Makes the turn for the step's saved request, and gives its reference. */
  readonly issue: (
    request: Request,
    reviewer: Reviewer,
    about: About,
  ) => Effect.Effect<
    { readonly reference: string },
    Fault | Refused | { readonly _tag: "TooLarge" }
  >;
  /** Asks for the money's yes, for the step's own turn. It can be asked for again. */
  readonly take: (request: Request, turn: Asked) => Effect.Effect<void, Fault | Refused>;
  /** Lets the prompt go. May cost money, and the same turn twice is one turn. */
  readonly send: (turn: Asked) => Effect.Effect<void, Fault>;
  /** Undefined: not known yet. */
  readonly said: (turn: Asked) => Effect.Effect<Said | undefined, Fault>;
}

interface Settled {
  /** The one repository whose changes this app publishes. */
  readonly repository: RepositoryPath.RepositoryPath;
  /** The reviewed rows that say which program may publish a verdict. */
  readonly relationships: readonly ReturnType<typeof BranchSettings.relationship>["Type"][];
  /** The project's jobs, as `ci` works by them. */
  readonly values: Settings.Values;
  /** How long to wait before the next look at anything that is not known yet. */
  readonly poll: Duration.Duration;
}
interface Options extends Settled {
  /** The project's one tracker. Its admission takes the rows of no other. */
  readonly tracker: Pick<ReturnType<typeof Tracker>, "reviews">;
  readonly reviewers: Reviewers;
  readonly project: Checked["project"];
  readonly computer: Checked["computer"];
  /** The program that alone may write a change. */
  readonly writer: Parameters<typeof look>[2]["writer"];
  /** The program that follows a commit until it lands. */
  readonly follower: Parameters<typeof sentTo>[1];
}
/** Who may hear the answer now. `Gone` never comes back, and `Lost` is one whose asker may not use the room. */
type Asker =
  | { readonly _tag: "Gone" }
  | { readonly _tag: "Lost" | "Live"; readonly message: Schema.Json };
/** What the host needs of the runner that its program runs on. */
interface Desk {
  readonly ledger: Ledger["Service"];
  /** Waits while the step is down. */
  readonly asker: (id: Program.DeliveryId) => Effect.Effect<Asker, SendFailed>;
  readonly bind: ProjectHost["bind"];
}
/** One request of a step, for as long as it waits. */
interface Asking {
  readonly input: Input;
  readonly request: EntryId;
  readonly step: Id;
  /** As the runner saved it. */
  readonly bound: Request;
  /** Whether its asker may use the room at this moment. */
  readonly isLive: Effect.Effect<boolean, SendFailed>;
}
interface Installed {
  readonly name: string;
  readonly version: string;
}

/** The review ends here, before any turn. */
class Stuck extends Data.TaggedError("Stuck")<{ readonly why: Why }> {}
const stuck = (why: Why) => Effect.fail(new Stuck({ why }));
/** Nothing is answered here: the commit is covered, and the job's own `deliver` says what comes next. */
class Covered extends Data.TaggedError("Covered")<{}> {}
/** Nobody can say yet. It is looked at again. */
class Unknown extends Data.TaggedError("Unknown")<{ readonly what: string }> {}
const unknown = (what: string) => Effect.fail(new Unknown({ what }));

const Message = Schema.TaggedStruct("check", { data: program.declaration.inputs.check });
const readMessage = Schema.decodeUnknownOption(Schema.toCodecJson(Message));
const { ready, observe } = deliver.declaration.inputs;
const readFollowed = Schema.decodeUnknownOption(
  Schema.toCodecJson(
    Schema.Struct({
      message: Schema.Union([
        Schema.TaggedStruct("ready", { data: ready }),
        Schema.TaggedStruct("observe", { data: observe }),
      ]),
    }),
  ),
);
const isSaved = (message: Schema.Json, { commit }: Input) =>
  Option.exists(readMessage(message), ({ data }) => data.commit === commit);

export const reviewing = Effect.fnUntraced(function* (options: Options) {
  const { project, computer, repository, writer, follower } = options;
  const { reviewers, relationships, values, poll } = options;
  const { reviews: rows } = options.tracker;
  const context = yield* Effect.context<
    BranchHosts | ChangeHosts | QueueHosts | Repository | Builds.Builds | ReviewHost
  >();
  const git = Context.get(context, Repository);
  const builds = Context.get(context, Builds.Builds);
  const host = Context.get(context, ReviewHost);
  const ci = { repository: Build.Repository.make(repository), values };
  const required = values.jobs.filter(({ counts }) => counts).map(({ name }) => name);

  return Effect.fnUntraced(function* ({ ledger, asker, bind }: Desk, { name, version }: Installed) {
    const on = <A, F>(step: (tx: Transaction) => Result.Result<A, F>) =>
      ledger
        .transaction((tx) => ({ found: step(tx) }))
        .pipe(Effect.flatMap(({ found }) => Effect.fromResult(found)));
    const all = on((tx) => Reviews.read(tx, project));
    const save = (row: Parameters<typeof rows.save>[2]) => on((tx) => rows.save(tx, project, row));
    const right = Effect.suspend(() =>
      Option.match(mayCheck(relationships, name, repository), {
        onNone: () => stuck("unpublished"),
        onSome: Effect.succeed,
      }),
    );

    /** The ticket that the job of this step works on now, with its plan. */
    const ground = (tx: Transaction, step: Id) =>
      Result.gen(function* () {
        const slots = yield* (yield* holdings(tx, project)).around(step, WORK);
        const { tickets, revisions } = yield* history(tx, { project, computer });
        const [slot, ...more] = slots;
        const today = slot && tickets.get(slot.ticket)?.brief;
        // With two of them nobody can say which one this commit is for.
        if (!today || more.length) return yield* Result.fail(new Stuck({ why: "ticket" }));
        const { plan } = today;
        const accepted = plan && revisions.get(today.ticket)?.get(plan.accepted);
        if (!accepted || !sameBrief(accepted, today))
          return yield* Result.fail(new Stuck({ why: "plan" }));
        return { job: slot.holder, version: slot.version, ticket: { ...today, plan } };
      });

    /** One change as the code host has it, and where its target branch is now. */
    const changeAt = Effect.fnUntraced(function* (number: About["change"]) {
      const id = new ChangeRequest.ChangeRequestId({ repository, number });
      const change = Option.getOrUndefined(
        yield* Context.get(context, ChangeHosts).host.get(Read.Read.changeRequest(id)),
      );
      if (!change) return yield* unknown("change");
      const target = yield* Context.get(context, BranchHosts).head(repository, change.target);
      if (Option.isNone(target)) return yield* unknown("target branch");
      return { id, change, target: target.value };
    });

    /** What this job itself asked `deliver` about this commit: how each has ended, or none for one that has not. */
    const followed = (tx: Transaction, job: Id, commit: CommitId) =>
      Result.gen(function* () {
        const ends = [];
        for (const { to, id, refused } of sentTo(tx, follower).sent) {
          const mail = tx.get(InboxLedger.streamOf(to.name), EntryId.make(id));
          const isAbout = Option.exists(mail, ({ body }) =>
            Option.exists(readFollowed(body), ({ message }) => message.data.commit === commit),
          );
          if (refused || !isAbout || !(yield* isWithin(tx, job, to.id))) continue;
          const at = { project, name: to.name, id: to.id, request: EntryId.make(id) };
          ends.push(yield* Deliveries.end(tx, at));
        }
        return ends;
      });
    /** The ticket's one open change, when this commit is the newest on it. */
    const changeOf = Effect.fnUntraced(function* (
      { ticket, job }: { readonly ticket: number; readonly job: Id },
      step: Id,
      commit: CommitId,
    ) {
      const { found } = yield* look(ledger, context, {
        project,
        repository,
        writer,
        ticket,
        asker: step,
      });
      if (found._tag === "waiting") return yield* unknown("change");
      if (found._tag === "refused")
        return yield* stuck(found.reason === "denied" ? "ticket" : "unknown");
      if (found._tag === "absent" || found._tag === "closed") return yield* stuck("closed");
      const { id, change, target } = yield* changeAt(ChangeRequest.ChangeNumber.make(found.change));
      if (change.newest === commit && found._tag !== "merged")
        return { number: id.number, branch: change.source.name, target };
      const sets = Option.getOrElse(
        yield* Context.get(context, ChangeHosts).patchSets(id),
        () => [],
      );
      /** The last time a commit was put on this change. The host numbers none that a later one covered before it looked. */
      const lastOf = (one: CommitId) => sets.findLast((set) => set.commit === one)?.patchSet ?? 0;
      const asks = yield* on((tx) => followed(tx, job, commit));
      // A job that heard from its own `deliver` what took the place of this commit goes on from there. An end from before the commit was put
      // back, or one that names no other commit, told it nothing of that.
      const isTold = asks.some(
        Option.exists((end) =>
          end._tag === "replaced"
            ? end.change === id.number && end.patchSet > lastOf(commit)
            : end._tag === "own" && lastOf(end.commit) > lastOf(commit),
        ),
      );
      if (found._tag === "merged") {
        // The job can hear of the merge from its `deliver` later than this look sees it.
        const merging = yield* on((tx) => followed(tx, job, change.newest));
        const isFollowed = merging.some(
          Option.match({ onNone: () => true, onSome: ({ _tag }) => _tag === "landed" }),
        );
        return yield* isTold || isFollowed ? new Covered() : stuck("closed");
      }
      // The host has no number for a commit in the middle of a push either.
      const isOlder =
        lastOf(commit) > 0 ||
        (yield* git
          .walk({ include: [change.newest], exclude: [target] })
          .pipe(Effect.catchTag("TooMany", () => stuck("large")))).some((one) => one.id === commit);
      if (!isOlder) return yield* stuck("closed");
      // Until `deliver` has ended, the push can still be undone, and then `deliver` says nothing. So this looks again.
      if (asks.some(Option.isNone)) return yield* unknown("a newer commit");
      return yield* isTold ? new Covered() : stuck("newer");
    });

    /** Nobody reviews code that it wrote. */
    const judge = Effect.fnUntraced(function* (
      authors: Effect.Success<ReturnType<typeof authorsOf>>,
      { id }: Asked["agent"],
    ) {
      if (authors._tag === "waiting") return yield* unknown("authors");
      if (authors._tag !== "known") return yield* stuck(authors._tag);
      if (authors.agents.has(id)) return yield* stuck("author");
      return authors;
    });

    /**
     * Everything that is free: what a verdict on this commit would be given on now, and by whom. `isStill` says in a later transaction
     * whether all that the project's own rows said is true then.
     */
    const prepare = Effect.fnUntraced(function* <
      A extends { readonly agent: Asked["agent"]; readonly brief: Basis["brief"] },
      E,
    >(input: Input, step: Id, find: (job: Id) => Effect.Effect<A, E>) {
      const commit = CommitId.make(input.commit);
      const { job, version, ticket } = yield* on((tx) => ground(tx, step));
      const change = yield* changeOf({ ticket: ticket.ticket, job }, step, commit);
      const built = yield* provenBuild(ledger, builds, ci, commit);
      if (built._tag === "none") return yield* stuck("build");
      if (built._tag === "waiting") return yield* unknown("build");
      const reviewer = yield* find(job);
      const { agent, brief } = reviewer;
      const { branch, target } = change;
      const subject = { project, repository, branch, ticket: ticket.ticket, commit, target };
      const large = () => stuck("large");
      const commits = yield* commitsOf(git, subject).pipe(Effect.catchTag("TooMany", large));
      const { outside } = yield* judge(yield* on((tx) => recorded(tx, subject, commits)), agent);
      // Nobody pays for a verdict that could not be published.
      yield* right;
      const base = yield* git.mergeBases(commit, target).pipe(Effect.catchTag("TooMany", large));
      const { build, jobs } = built;
      const basis: Basis = { commit, base, ticket, jobs, build, outside, brief };
      const isStill = (tx: Transaction) =>
        Result.gen(function* () {
          const now = ground(tx, step);
          if (Result.isFailure(now))
            return now.failure instanceof Stuck ? false : yield* Result.fail(now.failure);
          const at = now.success;
          const authors = yield* recorded(tx, subject, commits);
          return (
            at.job === job &&
            at.version === version &&
            sameInputs(basis, { ticket: at.ticket, jobs }) &&
            authors._tag === "known" &&
            !authors.agents.has(agent.id)
          );
        });
      return { reviewer, about: { job, version, change: change.number, basis }, isStill };
    });

    /** Whoever works on one turn, one at a time, so two never send it or publish it at once. */
    const working = new Map<string, Semaphore.Semaphore>();
    const alone =
      ({ request }: Asked) =>
      <A, E, R>(work: Effect.Effect<A, E, R>) => {
        const one = working.get(request) ?? Semaphore.makeUnsafe(1);
        working.set(request, one);
        return one.withPermit(work);
      };

    /**
     * Brings a turn that never left to its `sent` row, or to an end that cost nothing. The checks come after the money's yes, which can take a
     * while, so they are true when the prompt leaves. Undefined: its asker may not use the room now.
     */
    const leave = Effect.fnUntraced(
      function* (turn: Asked, { input, request, step, bound, isLive }: Asking) {
        if (turn.request !== request) {
          // Only the process that a request was sent to is told of it, and the first one may have been sent to another.
          const first = yield* asker(Program.DeliveryId.make(turn.request)).pipe(
            Effect.provideService(ProcessLedger.Recipient, turn.step),
          );
          // Nobody else may take it up, and the one that joined it buys its own.
          if (first._tag === "Gone") return yield* stuck("start");
          return yield* unknown("the first asker");
        }
        if (!(yield* isLive)) return undefined;
        yield* reviewers
          .take(bound, turn)
          .pipe(Effect.catchTag("Refused", ({ why }) => stuck(why)));
        const { agent, basis } = turn;
        const changed = () => stuck("changed");
        if (!sameJobs(basis.jobs, required)) return yield* changed();
        const { about, isStill } = yield* prepare(input, step, () =>
          Effect.succeed({ agent, brief: basis.brief }),
        ).pipe(
          Effect.catchTag("Stuck", ({ why }) =>
            why === "ticket" || why === "plan" ? changed() : stuck(why),
          ),
        );
        if (
          about.job !== turn.job ||
          about.version !== turn.version ||
          !sameInputs(about.basis, basis)
        )
          return yield* changed();
        if (!(yield* isLive)) return undefined;
        const isSaved = yield* on((tx) =>
          Result.gen(function* () {
            if (!(yield* isStill(tx))) return false;
            yield* rows.save(tx, project, Sent.make({ request: turn.request }));
            return true;
          }),
        );
        // The next look says which of them it was.
        return isSaved ? ("sent" as const) : yield* unknown("inputs");
      },
      (work, turn) =>
        work.pipe(
          Effect.catchTag("Stuck", ({ why }) => {
            const end = unsent(turn, why);
            return Effect.as(save(end), end);
          }),
          // Whoever joined this turn waits for no answer of it. Both rows are saved together, so no later life answers with the word of this end.
          Effect.tapErrorTag("Covered", () =>
            on((tx) =>
              Result.andThen(rows.save(tx, project, unsent(turn, "newer")), () =>
                rows.save(tx, project, Left.make({ request: turn.request })),
              ),
            ),
          ),
        ),
    );
    /** Takes a saved turn to its end. One with a `sent` row may be paid for, so nothing is held against it any more. */
    const run = (turn: Asked, asking: Asking) =>
      Effect.gen(function* () {
        const reviews = yield* all;
        const before = reviews.endOf(turn);
        if (before) return before;
        if (!reviews.isSent(turn)) {
          const left = yield* leave(turn, asking);
          if (left !== "sent") return left;
        }
        let said = yield* reviewers.said(turn);
        if (!said) {
          yield* reviewers.send(turn);
          said = yield* reviewers.said(turn);
        }
        while (!said) {
          yield* Effect.sleep(poll);
          said = yield* reviewers.said(turn);
        }
        const end = endOf(turn, said);
        yield* save(end);
        return end;
      }).pipe(alone(turn));

    /** Keeps what the code host showed for this turn, when that says something new. */
    const keep = Effect.fnUntraced(function* (
      turn: Asked,
      shown: Exclude<Shown, "down">,
      maxAge: Duration.Duration,
    ) {
      const looked = lookedAt(turn, shown, yield* Clock.currentTimeMillis);
      if ((yield* all).isNews(looked, maxAge)) yield* save(looked);
    });
    /** The authors once more, since an agent can be asked to build while its own turn runs. */
    const stillReviews = Effect.fnUntraced(function* ({ agent, change: number, basis }: Asked) {
      const { change, target } = yield* changeAt(number);
      const { commit, ticket } = basis;
      const branch = change.source.name;
      yield* judge(
        yield* authorsOf(
          { git, ledger },
          { project, repository, branch, ticket: ticket.ticket, commit, target },
        ),
        agent,
      );
    });
    /** Puts the verdict of an ended turn on its commit, unless it was there before: what somebody changed since is never written back. */
    const publish = (turn: Asked, maxAge: Duration.Duration) =>
      Effect.gen(function* () {
        const verdict = (yield* all).verdictOf(turn);
        if (!verdict) return;
        const { commit, check } = verdict;
        const isOut = Effect.map(all, (reviews) => reviews.wasShown(turn));
        // The reply of an earlier try may be lost.
        if (!(yield* isOut)) yield* keep(turn, yield* host.look(commit), maxAge);
        const isDone = yield* isOut;
        yield* stillReviews(turn);
        if (isDone) return;
        const refused = () => stuck("unpublished");
        yield* host
          .publish(verdict)
          .pipe(
            MayCheck.provide(yield* right),
            Effect.catchTags({ HostRefused: refused, NoSuchCommit: refused }),
          );
        yield* keep(turn, Option.some(check), maxAge);
      }).pipe(alone(turn));

    /** Saved before the turn has an end, so that a restart finds the same one. */
    const join = (request: EntryId, turn: Asked) =>
      Effect.as(save(Joined.make({ request, to: turn.request })), turn);
    /** The turn that answers a request, bought only when no other one does. */
    const begin = Effect.fnUntraced(function* ({ input, request, step, bound }: Asking) {
      const { by, reviewMaxAge } = input.args;
      const { reviewer, about, isStill } = yield* prepare(input, step, (job) =>
        reviewers.find(by, job, bound).pipe(
          Effect.catchTags({
            NoReviewer: () => stuck("agent"),
            NoRoleBrief: ({ role }) => stuck(noBrief(role)),
          }),
        ),
      );
      const { agent } = reviewer;
      const { commit } = about.basis;
      for (;;) {
        const reviews = yield* all;
        const like = reviews.like(agent.id, about.basis);
        // It still runs, or its verdict is on its way to the host.
        if (like && !reviews.wasShown(like)) return yield* join(request, like);
        if (like) {
          const seen = yield* Effect.result(host.look(commit));
          const shown = Result.getOrElse(seen, () => "down" as const);
          const now = yield* Clock.currentTimeMillis;
          // By the rows from before the look: a verdict that was posted during it is not gone.
          const standing = reviews.standing(like, shown, now, reviewMaxAge);
          if (shown !== "down") yield* keep(like, shown, reviewMaxAge);
          if (standing === "waiting") return yield* unknown("verdict");
          if (standing === "stands") return yield* join(request, like);
        }
        const { reference } = yield* reviewers.issue(bound, reviewer, about).pipe(
          Effect.catchTags({
            TooLarge: () => stuck("large"),
            Refused: ({ why }) => stuck(why),
          }),
        );
        const turn = Asked.make({ request, step, agent, reference, ...about });
        // Again here, for two that started together. The turn of this one has no row then, and is never sent.
        const saved = yield* on((tx) =>
          Result.gen(function* () {
            const other = (yield* Reviews.read(tx, project)).like(agent.id, about.basis);
            if (other && other.request !== like?.request) return "other";
            if (!(yield* isStill(tx))) return "changed";
            yield* rows.save(tx, project, turn);
            return "saved";
          }),
        );
        if (saved === "saved") return turn;
        // It starts again from the first check, which says what it was.
        if (saved === "changed") return yield* unknown("inputs");
      }
    });

    /** The answer of an ended turn. It is about the commit that was asked for, whatever the change holds by now. */
    const answerOf = Effect.fnUntraced(function* (
      turn: Asked,
      end: Ended,
      { commit, args }: Input,
    ) {
      if (end._tag === "failed") {
        // A check that says why there is no verdict is a help, and its own refusal is no reason.
        yield* publish(turn, args.reviewMaxAge).pipe(
          Effect.catchTag("Stuck", ({ why }) => (why === "unpublished" ? Effect.void : stuck(why))),
        );
        return yield* stuck(end.why);
      }
      yield* publish(turn, args.reviewMaxAge);
      const { ticket } = turn.basis.ticket;
      const { tickets } = yield* on((tx) => history(tx, { project, computer }));
      const today = tickets.get(ticket)?.brief;
      if (
        !today?.plan ||
        !sameInputs(turn.basis, { ticket: { ...today, plan: today.plan }, jobs: required })
      )
        return yield* stuck("changed");
      const { answer } = end;
      return answer._tag === "approved"
        ? ({ _tag: "approved", commit } as const)
        : ({ _tag: "changes", commit, notes: answer.notes } as const);
    });

    /** Undefined: there is no answer, and an asker who may not use the room now buys none. `left`: there never is one. */
    const review = Effect.fnUntraced(
      function* (asking: Asking) {
        const { input, request, isLive } = asking;
        const reviews = yield* all;
        if (reviews.isLeft(request)) return "left" as const;
        let turn = reviews.turnOf(request);
        for (;;) {
          if (!turn) {
            if (!(yield* isLive)) return undefined;
            turn = yield* begin(asking);
          }
          const end = yield* run(turn, asking);
          if (!end) return undefined;
          // Nobody paid for the turn it joined, for a reason of that one's own asker. So this one asks for itself.
          if (turn.request === request || isPaid(end)) return yield* answerOf(turn, end, input);
          turn = undefined;
        }
      },
      (work, { request }) =>
        work.pipe(
          Effect.catchTags({
            Stuck: ({ why }) => Effect.succeed({ _tag: "stuck", why } as const),
            Covered: () => Effect.as(save(Left.make({ request })), "left" as const),
          }),
        ),
    );

    const scope = yield* Effect.scope;
    const waiting = new Set<string>();
    const call = Effect.fnUntraced(function* (input: Input) {
      const { id, token } = input;
      if (waiting.has(token.id)) return;
      waiting.add(token.id);
      let answer: Answer | "left" | undefined;
      let told: string | undefined;
      /** Each reason to wait is said once, when it is another than the last. */
      const pending = (why: string) => {
        if (told === why) return Effect.void;
        told = why;
        return Effect.logWarning("review pending", why);
      };
      /** Whether the request is over. False means look again. */
      const once = Effect.gen(function* () {
        const who = yield* asker(id);
        const step = yield* ProcessLedger.Recipient;
        if (who._tag === "Gone" || !step) {
          yield* Effect.logWarning("a review stops, its process has ended or changed");
          return true;
        }
        if (!isSaved(who.message, input)) {
          yield* Effect.logWarning("a review stops, it is not the saved request");
          return true;
        }
        const bound: Request = [name, version, id, who.message];
        const isLive = Effect.map(asker(id), ({ _tag }) => _tag === "Live");
        answer ??= yield* review({
          input,
          request: EntryId.make(id),
          step,
          bound,
          isLive,
        });
        if (answer === "left") return true;
        // Its turn can take long, so who may hear the answer is asked again.
        if (!answer || !(yield* isLive)) return false;
        const reply = { _tag: "@reviewed", data: Tool.succeed(token, answer) };
        const json = yield* Schema.decodeUnknownEffect(Schema.Json)(reply);
        return yield* (yield* bind(...bound)).answer(token.id, json);
      });
      yield* once.pipe(
        Effect.catch((error) =>
          Effect.as(
            pending(error._tag === "Unknown" ? error.what : error._tag),
            // It is not the saved request, or it has another answer already. No later look can change that.
            error._tag === "SendFailed" &&
              (error.reason === "invalid" || error.reason === "conflict"),
          ),
        ),
        // A defect, such as a row that does not read, must not end the work without a word.
        Effect.catchDefect(() => Effect.as(pending("defect"), false)),
        Effect.repeat({ while: (over) => !over, schedule: Schedule.spaced(poll) }),
        Effect.ensuring(Effect.sync(() => waiting.delete(token.id))),
        Effect.forkIn(scope),
      );
    });
    return Context.make(program.Review, { contract: program.review, call });
  });
});

/**
 * Runs the `review` program for a project whose agents are given. `budget` is the project's `turns.budget`. The hosts it takes must outlive
 * each runner opened on it.
 */
export const installReviews = Effect.fn("fabrikalfa.reviews.install")(function* <E>(
  pack: Effect.Success<ReturnType<typeof buildPacks>>,
  {
    tracker,
    agents,
    refill,
    briefs,
    budget,
    ...settled
  }: Settled &
    Reviewing<E> & {
      readonly tracker: Pick<ReturnType<typeof Tracker>, "reviews" | "current">;
      readonly budget: number;
    },
) {
  const selected = yield* pack.inspect("/packs/fabrika", "review");
  const loaded = yield* pack.resolve(selected);
  const writer = yield* pack.resolve(yield* pack.inspect("/packs/fabrika", "changerequest"));
  const follower = yield* pack.resolve(yield* pack.inspect("/packs/fabrika", "deliver"));
  if (
    !Pack.matches(loaded, program) ||
    !Pack.matches(writer, changerequest) ||
    !Pack.matches(follower, deliver)
  )
    return yield* new PackRefused({ reason: "mismatch" });
  const { project, computer } = selected.read;
  const hosts = yield* Effect.context<
    Effect.Services<ReturnType<typeof reviewing>> | Digest.Digest
  >();
  return {
    program: loaded.program,
    version: loaded.version,
    services: Effect.fnUntraced(function* (host: PayingHost) {
      const turns = host.turns(turnHosts(tracker, budget));
      const desk = deskOf(host, loaded, { project, computer }, turns);
      const reviewers = yield* reviewerOn(desk, loaded, project, {
        tracker,
        agents,
        refill,
        briefs,
      });
      const open = yield* reviewing({
        ...settled,
        tracker,
        reviewers,
        project,
        computer,
        writer,
        follower,
      });
      return yield* open(desk, loaded);
    }, Effect.provideContext(hosts)),
  };
});
