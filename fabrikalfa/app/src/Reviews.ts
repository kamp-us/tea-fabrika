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
import * as program from "@kalfa/fabrika/review";
import { CommitId } from "@kalfa/git/CommitId";
import { Repository } from "@kalfa/git/Repository";
import type { Sender } from "@kalfa/identity";
import { EntryId, type Ledger, type Transaction } from "@kalfa/ledger";
import {
  answering,
  BranchHosts,
  type BranchSettings,
  ChangeHosts,
  MayCheck,
  mayCheck,
  Pack,
  PackRefused,
  QueueHosts,
  type SendFailed,
} from "@kalfa/os";
import type { ProjectHost } from "@kalfa/os/node";
import { type Process, type Program, Tool } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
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

import { authorsOf } from "./Authors.ts";
import { look } from "./ChangeReads.ts";
import { ReviewHost } from "./LocalHosts.ts";
import type { buildPacks } from "./Packs.ts";
import { sameBrief } from "./Plans.ts";
import { holdings } from "./Reservations.ts";
import {
  Asked,
  type Basis,
  type Ended,
  endOf,
  isPaid,
  Joined,
  lookedAt,
  Reviews,
  type Said,
  sameInputs,
  type Shown,
} from "./ReviewRows.ts";
import { type Checked, history } from "./TicketHistory.ts";
import type { tracker } from "./Tracker.ts";
import { provenBuild } from "./Verdict.ts";

type Input = Parameters<program.Review["Service"]["call"]>[0];
type Answer = typeof program.reviewed.success.Type;
type Why = Extract<Answer, { readonly _tag: "stuck" }>["why"];
type Id = typeof Process.Id.Type;
type Request = Parameters<ProjectHost["bind"]>;

/** The agents' side cannot say now. It is asked again. */
type Fault = AgentsUnavailable | AgentsRefused | SendFailed;
/** What the reviewer is asked about. */
interface About {
  readonly job: Id;
  readonly change: typeof ChangeRequest.ChangeNumber.Type;
  readonly basis: Basis;
}
/** Who reviews, and how a turn is asked. A project without one has no `review`. */
export interface Reviewers {
  /** The live agent behind a name, and the version of its brief: null while the project keeps none. */
  readonly find: (
    by: Input["args"]["by"],
    job: Id,
  ) => Effect.Effect<
    {
      readonly agent: typeof Sender.cases.agent.Type;
      readonly origin: Agent.Origin;
      readonly brief: string | null;
    },
    Fault | { readonly _tag: "NoReviewer" }
  >;
  /** Free. It gives the turn's reference. */
  readonly issue: (
    origin: Agent.Origin,
    about: About,
  ) => Effect.Effect<{ readonly reference: string }, Fault | { readonly _tag: "TooLarge" }>;
  /** May cost money. The same turn twice is one turn. */
  readonly send: (
    turn: Asked,
  ) => Effect.Effect<
    void,
    Fault | { readonly _tag: "Refused"; readonly why: "asker" | "payer" | "start" }
  >;
  /** Undefined: not known yet. */
  readonly said: (reference: string) => Effect.Effect<Said | undefined, Fault>;
}

interface Settled {
  /** The project's one tracker. Its admission takes the rows of no other. */
  readonly tracker: Pick<ReturnType<typeof tracker>, "reviews">;
  readonly reviewers: Reviewers;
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
  readonly project: Checked["project"];
  readonly computer: Checked["computer"];
  /** The program that alone may write a change. */
  readonly writer: Parameters<typeof look>[2]["writer"];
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
interface Installed {
  readonly name: string;
  readonly version: string;
}

/** The review ends here, before any turn. */
class Stuck extends Data.TaggedError("Stuck")<{ readonly why: Why }> {}
const stuck = (why: Why) => Effect.fail(new Stuck({ why }));
/** Nobody can say yet. It is looked at again. */
class Unknown extends Data.TaggedError("Unknown")<{ readonly what: string }> {}
const unknown = (what: string) => Effect.fail(new Unknown({ what }));

/** The kind of work that a job reserves to change a ticket's code. */
const WORK = "land";
const Sent = Schema.TaggedStruct("check", { data: program.declaration.inputs.check });
const readSent = Schema.decodeUnknownOption(Schema.toCodecJson(Sent));
const isSent = (message: Schema.Json, { commit }: Input) =>
  Option.exists(readSent(message), ({ data }) => data.commit === commit);

export const reviewing = Effect.fnUntraced(function* (options: Options) {
  const { project, computer, repository, writer, reviewers, relationships, values, poll } = options;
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

    /** The ticket that the job of this step works on, with its plan. */
    const ground = Effect.fnUntraced(function* (step: Id) {
      const { slots, tickets, revisions } = yield* on((tx) =>
        Result.gen(function* () {
          const slots = yield* (yield* holdings(tx, project)).around(step, WORK);
          return { slots, ...(yield* history(tx, { project, computer })) };
        }),
      );
      const [slot, ...more] = slots;
      const today = slot && tickets.get(slot.ticket)?.brief;
      // With two of them nobody can say which one this commit is for.
      if (!today || more.length) return yield* stuck("ticket");
      const { plan } = today;
      const accepted = plan && revisions.get(today.ticket)?.get(plan.accepted);
      if (!accepted || !sameBrief(accepted, today)) return yield* stuck("plan");
      return { job: slot.holder, ticket: { ...today, plan } };
    });

    /** The ticket's one open change, when this commit is the newest on it, and where its target branch is now. */
    const changeOf = Effect.fnUntraced(function* (ticket: number, step: Id, commit: CommitId) {
      const found = yield* look(ledger, context, {
        project,
        repository,
        writer,
        ticket,
        asker: step,
      });
      if (found._tag === "waiting") return yield* unknown("change");
      if (found._tag === "refused")
        return yield* stuck(found.reason === "denied" ? "ticket" : "unknown");
      if (found._tag !== "open" && found._tag !== "queued") return yield* stuck("closed");
      const id = new ChangeRequest.ChangeRequestId({
        repository,
        number: ChangeRequest.ChangeNumber.make(found.change),
      });
      const { host, patchSet } = Context.get(context, ChangeHosts);
      const change = Option.getOrUndefined(yield* host.get(Read.Read.changeRequest(id)));
      if (!change) return yield* unknown("change");
      const target = yield* Context.get(context, BranchHosts).head(repository, change.target);
      if (Option.isNone(target)) return yield* unknown("target branch");
      if (change.newest !== commit) {
        // The host numbers no commit that a later one covered before it looked, and none in the middle of a push.
        const isOlder =
          Option.isSome(yield* patchSet(id, commit)) ||
          (yield* git
            .walk({ include: [change.newest], exclude: [target.value] })
            .pipe(Effect.catchTag("TooMany", () => stuck("large")))).some(
            (one) => one.id === commit,
          );
        return yield* stuck(isOlder ? "newer" : "closed");
      }
      return { number: id.number, branch: change.source.name, target: target.value };
    });

    /** Everything that is free: what a verdict on this commit would be given on, and by whom. */
    const prepare = Effect.fnUntraced(function* ({ args, ...input }: Input, step: Id) {
      const commit = CommitId.make(input.commit);
      const { job, ticket } = yield* ground(step);
      const change = yield* changeOf(ticket.ticket, step, commit);
      const built = yield* provenBuild(ledger, builds, ci, commit);
      if (built._tag === "none") return yield* stuck("build");
      if (built._tag === "waiting") return yield* unknown("build");
      const { agent, origin, brief } = yield* reviewers
        .find(args.by, job)
        .pipe(Effect.catchTag("NoReviewer", () => stuck("agent")));
      const { branch, target } = change;
      const authors = yield* authorsOf(
        { git, ledger },
        { project, repository, branch, ticket: ticket.ticket, commit, target },
      );
      if (authors._tag === "waiting") return yield* unknown("authors");
      if (authors._tag !== "known") return yield* stuck(authors._tag);
      if (authors.agents.has(agent.id)) return yield* stuck("author");
      // Nobody pays for a verdict that could not be published.
      yield* right;
      const base = yield* git
        .mergeBases(commit, target)
        .pipe(Effect.catchTag("TooMany", () => stuck("large")));
      const { build, jobs } = built;
      const basis: Basis = { commit, base, ticket, jobs, build, outside: authors.outside, brief };
      return { agent, origin, about: { job, change: change.number, basis } };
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

    /** Takes a saved turn to its end, from its row alone. A turn that was sent before is asked about first. */
    const run = (turn: Asked) =>
      Effect.gen(function* () {
        const before = (yield* all).endOf(turn);
        if (before) return before;
        const { reference } = turn;
        let said = yield* reviewers.said(reference);
        if (!said)
          said = yield* reviewers.send(turn).pipe(
            Effect.andThen(reviewers.said(reference)),
            Effect.catchTag("Refused", ({ why }) => Effect.succeed({ _tag: "none", why } as const)),
          );
        while (!said) {
          yield* Effect.sleep(poll);
          said = yield* reviewers.said(reference);
        }
        const end = endOf(turn, said);
        yield* save(end);
        return end;
      }).pipe(alone(turn));

    /** Keeps what the code host showed, when that says something new. */
    const keep = Effect.fnUntraced(function* (
      commit: CommitId,
      shown: Exclude<Shown, "down">,
      maxAge: Duration.Duration,
    ) {
      const looked = lookedAt(commit, shown, yield* Clock.currentTimeMillis);
      if ((yield* all).isNews(looked, maxAge)) yield* save(looked);
      return looked;
    });
    /** Puts the verdict of an ended turn on its commit, unless it was there before: what somebody changed since is never written back. */
    const publish = (turn: Asked, maxAge: Duration.Duration) =>
      Effect.gen(function* () {
        const reviews = yield* all;
        const verdict = reviews.verdictOf(turn);
        if (!verdict || reviews.wasShown(turn)) return;
        const { commit, check } = verdict;
        // The reply of an earlier try may be lost.
        const { check: now } = yield* keep(commit, yield* host.look(commit), maxAge);
        if (verdict.isShown(now)) return;
        const refused = () => stuck("unpublished");
        yield* host
          .publish(verdict)
          .pipe(
            MayCheck.provide(yield* right),
            Effect.catchTags({ HostRefused: refused, NoSuchCommit: refused }),
          );
        yield* keep(commit, Option.some(check), maxAge);
      }).pipe(alone(turn));

    /** Saved before the turn has an end, so that a restart finds the same one. */
    const join = (request: EntryId, turn: Asked) =>
      Effect.as(save(Joined.make({ request, to: turn.request })), turn);
    /** The turn that answers a request, bought only when no other one does. */
    const begin = Effect.fnUntraced(function* (input: Input, request: EntryId, step: Id) {
      const { reviewMaxAge } = input.args;
      const { agent, origin, about } = yield* prepare(input, step);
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
          if (shown !== "down") yield* keep(commit, shown, reviewMaxAge);
          if (standing === "waiting") return yield* unknown("verdict");
          if (standing === "stands") return yield* join(request, like);
        }
        const { reference } = yield* reviewers
          .issue(origin, about)
          .pipe(Effect.catchTag("TooLarge", () => stuck("large")));
        const turn = Asked.make({ request, agent, reference, ...about });
        // Again here, for two that started together. The turn of this one has no row then, and is never sent.
        const saved = yield* on((tx) =>
          Result.gen(function* () {
            const other = (yield* Reviews.read(tx, project)).like(agent.id, about.basis);
            if (other && other.request !== like?.request) return false;
            yield* rows.save(tx, project, turn);
            return true;
          }),
        );
        if (saved) return turn;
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
        yield* publish(turn, args.reviewMaxAge).pipe(Effect.catchTag("Stuck", () => Effect.void));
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

    /** Undefined: there is no answer, and an asker who may not use the room now buys none. */
    const review = Effect.fnUntraced(
      function* (input: Input, step: Id, isLive: boolean) {
        const request = EntryId.make(input.id);
        let turn = (yield* all).turnOf(request);
        for (;;) {
          if (!turn && !isLive) return undefined;
          turn ??= yield* begin(input, request, step);
          const end = yield* run(turn);
          // Nobody paid for the turn it joined, for a reason of that one's own asker. So this one asks for itself.
          if (turn.request === request || isPaid(end)) return yield* answerOf(turn, end, input);
          turn = undefined;
        }
      },
      Effect.catchTag("Stuck", ({ why }) => Effect.succeed({ _tag: "stuck", why } as const)),
    );

    const scope = yield* Effect.scope;
    const waiting = new Set<string>();
    const call = Effect.fnUntraced(function* (input: Input) {
      const { id, token } = input;
      if (waiting.has(token.id)) return;
      waiting.add(token.id);
      let answer: Answer | undefined;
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
        if (!isSent(who.message, input)) {
          yield* Effect.logWarning("a review stops, it is not the saved request");
          return true;
        }
        answer ??= yield* review(input, step, who._tag === "Live");
        if (!answer || who._tag === "Lost") return false;
        const bound: Request = [name, version, id, who.message];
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

/** Runs the `review` program for a project whose reviewer is given. The hosts it takes must outlive each runner opened on it. */
export const installReviews = Effect.fn("fabrikalfa.reviews.install")(function* (
  pack: Effect.Success<ReturnType<typeof buildPacks>>,
  settled: Settled,
) {
  const selected = yield* pack.inspect("/packs/fabrika", "review");
  const loaded = yield* pack.resolve(selected);
  const writer = yield* pack.resolve(yield* pack.inspect("/packs/fabrika", "changerequest"));
  if (!Pack.matches(loaded, program) || !Pack.matches(writer, changerequest))
    return yield* new PackRefused({ reason: "mismatch" });
  const { project, computer } = selected.read;
  const open = yield* reviewing({ ...settled, project, computer, writer });
  return {
    program: loaded.program,
    version: loaded.version,
    services: ({ ledger, bind }: Pick<ProjectHost, "ledger" | "bind">) =>
      open(
        { ledger, bind, asker: answering(ledger, { project, place: computer }, loaded) },
        loaded,
      ),
  };
});
