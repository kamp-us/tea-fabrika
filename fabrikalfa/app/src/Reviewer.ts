/**
 * The reviewer that `review` works with: finds the agent, picks the conversation a commit is read in, puts that commit in its folder, asks for
 * the money and says how the turn ended. It keeps no rows of its own.
 */
import type { NoSession } from "@kalfa/agents";
import type { AgentsRefused, AgentsUnavailable } from "@kalfa/agents/ledger";
import * as Agent from "@kalfa/agents/program";
import type { CommitId } from "@kalfa/git/CommitId";
import { Repository } from "@kalfa/git/Repository";
import { Ledger } from "@kalfa/ledger";
import { type Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Context, Effect } from "effect";
import * as Digest from "effect/crypto/Digest";

import { turnFor } from "./AgentTurns.ts";
import type { Builders } from "./Edits.ts";
import type { deskOf, Planners } from "./Planning.ts";
import { readVerdict } from "./ReviewAnswer.ts";
import { reviewPrompt } from "./ReviewPrompt.ts";
import { type Asked, isPaid, Reviews, WORK } from "./ReviewRows.ts";
import type { Reviewers } from "./Reviews.ts";
import type { RoleBriefs } from "./RoleBriefs.ts";
import type { refilling } from "./SessionFill.ts";
import { type Checked, unavailable } from "./TicketHistory.ts";
import type { tracker } from "./Tracker.ts";

type By = typeof Program.ActorName.Type;
type Job = typeof Process.Id.Type;

/** The agents' side of a review. It keeps every prompt and answer in its own private book. */
export interface ReviewAgents<E> extends Pick<
  Builders<E>,
  "issue" | "send" | "origin" | "outcome" | "home"
> {
  /** The agent that was summoned as this exact process and has not left. One that is only down is no answer yet. */
  readonly find: (
    by: Required<By>,
    job: Job,
  ) => Effect.Effect<
    {
      readonly agent: Asked["agent"];
      readonly origin: Pick<Agent.Origin, "start" | "caller">;
    },
    AgentsUnavailable | AgentsRefused | { readonly _tag: "NoReviewer" }
  >;
  /** Whether the conversation of this turn takes another prompt. A closed one is opened again first. It pays for nothing. */
  readonly resume: (
    reference: string,
  ) => Effect.Effect<boolean, AgentsUnavailable | AgentsRefused | NoSession>;
  /** How a turn ended and what the agent said last, or nothing while it has not ended. */
  readonly said: Planners["said"];
}
export interface Reviewing<E> {
  readonly tracker: Pick<ReturnType<typeof tracker>, "files">;
  readonly agents: ReviewAgents<E>;
  /** Puts a later commit in a session's folder, by the same repository and limits as its first one. */
  readonly refill: ReturnType<typeof refilling>;
  /** The role briefs of this build. A job takes them at its first step. */
  readonly briefs: RoleBriefs;
}

const ROLE = "reviewer";
const refused = (why: Extract<Refusal, { readonly _tag: "Refused" }>["why"]) =>
  Effect.fail({ _tag: "Refused", why } as const);
type Refusal = Effect.Error<ReturnType<Reviewers["take"]>>;
const none = (
  why: "asker" | "payer" | "start" | "changed" | "ticket" | "cut" | "stopped" | "unclear",
) => ({ _tag: "none", why }) as const;

export const reviewerOn = Effect.fnUntraced(function* <E>(
  desk: ReturnType<typeof deskOf>,
  { name, version }: { readonly name: string; readonly version: string },
  project: Checked["project"],
  { tracker, agents, refill, briefs }: Reviewing<E>,
) {
  const git = yield* Repository;
  const own = Context.make(Repository, git).pipe(
    Context.add(Digest.Digest, yield* Digest.Digest),
    Context.add(Ledger, desk.ledger),
  );
  const files = tracker.files({ project, jobOf: desk.jobOf });
  const rows = desk.ledger
    .transaction((tx) => Reviews.read(tx, project))
    .pipe(Effect.mapError(unavailable), Effect.flatMap(Effect.fromResult));
  /** Runs a look as the step that asked for this turn. Whoever joined it is another one, and learns nothing about it as itself. */
  const asOf =
    ({ step }: Asked) =>
    <A, F, R>(look: Effect.Effect<A, F, R>) =>
      Effect.provideService(look, ProcessLedger.Recipient, step);
  const askerOf = (turn: Asked) =>
    desk.asker(Program.DeliveryId.make(turn.request)).pipe(asOf(turn));

  /** The conversation of a turn, or nothing for one that the agents' side does not know. */
  const originOf = ({ reference }: Asked) =>
    agents.origin(reference).pipe(Effect.catchTag("NoSession", () => Effect.succeed(undefined)));
  /** The turns of this agent in this job, oldest first, without the one of `request`. */
  const beside = (
    reviews: Reviews,
    { agent, job, request }: Pick<Asked, "agent" | "job"> & { readonly request?: string },
  ) =>
    reviews.all.filter(
      (turn) => turn.agent.id === agent.id && turn.job === job && turn.request !== request,
    );
  const inSession = (session: Agent.Origin, turns: readonly Asked[]) =>
    Effect.filter(turns, (turn) =>
      Effect.map(originOf(turn), (one) => !!one && Agent.key(one) === Agent.key(session)),
    );
  /** Opens the conversation again when it is closed. A turn that cost nothing has none, so the newest paid one names it. */
  const resumed = Effect.fnUntraced(function* (reviews: Reviews, turns: readonly Asked[]) {
    const last = turns.findLast((turn) => {
      const end = reviews.endOf(turn);
      return end && isPaid(end);
    });
    if (!last) return true;
    return yield* agents
      .resume(last.reference)
      .pipe(Effect.catchTag("NoSession", () => Effect.succeed(false)));
  });
  /**
   * Whether a conversation with these other turns can take one more. Not once a turn in it was cut off or could not start: its folder may be
   * half full, and a cut one takes no prompt.
   */
  const isOpen = Effect.fnUntraced(function* (reviews: Reviews, turns: readonly Asked[]) {
    for (const turn of turns) {
      const end = reviews.endOf(turn);
      if (end?._tag === "failed" && (end.why === "cut" || end.why === "start")) return false;
      // It may run on, and nobody will say when it is over.
      if (!end && (yield* askerOf(turn))._tag === "Gone") return false;
    }
    return yield* resumed(reviews, turns);
  });
  /** Honest about a turn that may still run, and about one that may still be sent: both are not over, whatever became of its request. */
  const isOver = Effect.fnUntraced(function* (reference: string) {
    const reviews = yield* rows;
    const turn = reviews.all.find((other) => other.reference === reference);
    if (!turn || !reviews.endOf(turn)) return false;
    return !reviews.isSent(turn) || (yield* agents.outcome(reference)) !== undefined;
  });

  /** Why a turn was refused. Only the asker's own check tells who lost access. */
  const causeOf = Effect.fnUntraced(
    function* (turn: Asked) {
      const { request, reference } = turn;
      const id = Program.DeliveryId.make(request);
      const asker = yield* desk.asker(id);
      if (asker._tag === "Gone") return "start";
      const status = yield* desk.turns.status([name, version, id, asker.message], reference);
      const now = status?._tag === "started" ? status.again : status;
      const isLost = asker._tag === "Lost";
      // Someone who may not read the room is told nothing.
      if (!now) return isLost ? "asker" : "start";
      if (now._tag !== "no") return "start";
      if (now.why === "access") return isLost ? "asker" : "payer";
      if (now.why === "changed") return "changed";
      if (now.why === "lost") return "ticket";
      return now.why === "over" ? "cut" : "start";
    },
    (look, turn) => asOf(turn)(look),
  );

  return {
    find: ({ name: called, to }, job, request) =>
      Effect.gen(function* () {
        // A name can move to another agent. The process that it meant does not.
        if (!to) return yield* Effect.fail({ _tag: "NoReviewer" } as const);
        const { agent, origin } = yield* agents.find({ name: called, to }, job);
        if (origin.start !== to.id) return yield* Effect.fail({ _tag: "NoReviewer" } as const);
        // Kept for the outermost job, whatever job holds the ticket, and saved before anything else of this review.
        const outermost = yield* desk.jobOf(request);
        const { version, text } = yield* files.brief(outermost, ROLE, briefs);
        return { agent, origin, brief: version, told: text };
      }).pipe(Effect.provideContext(own)),
    issue: (request, { agent, origin: { start, caller }, told }, { job, basis }) =>
      Effect.gen(function* () {
        const asker = yield* desk.asker(request[2]);
        if (asker._tag === "Gone") return yield* unavailable("the step ended");
        const { room, senders } = asker.from;
        const reviews = yield* rows;
        const before = beside(reviews, { agent, job });
        // One at a time, also for another person. A turn that nobody brings to its end any more holds up nobody.
        for (const turn of before)
          if (
            reviews.isSent(turn) &&
            !reviews.endOf(turn) &&
            (yield* askerOf(turn))._tag !== "Gone"
          )
            return yield* unavailable("an earlier review still runs");
        const at = (session: string) => ({
          start,
          caller,
          work: { agent: agent.id, starter: senders[0].actsFor, room, role: ROLE, job: session },
        });
        /** The newest conversation of this very start of the agent with this person. Another person's is another one. */
        let last: Agent.Origin | undefined;
        for (const turn of before.toReversed()) {
          const origin = yield* originOf(turn);
          if (origin && Agent.key(at(origin.work.job)) === Agent.key(origin)) {
            last = origin;
            break;
          }
        }
        let session: string = job;
        if (last)
          session = (yield* isOpen(reviews, yield* inSession(last, before)))
            ? last.work.job
            : job + "/" + (before.length + 1);
        const text = yield* reviewPrompt(git, basis, told).pipe(
          Effect.mapError((error) => (error._tag === "TooLarge" ? error : unavailable(error))),
        );
        return yield* files
          .ask(
            request,
            at(session),
            { _tag: "prompt", text },
            { commit: basis.commit, edits: false, roleBrief: basis.brief },
            agents.issue,
          )
          .pipe(
            Effect.catchTags({
              NoSession: () => refused("start"),
              TicketFailure: (error) =>
                error.reason === "unavailable" ? Effect.fail(error) : refused("start"),
            }),
          );
      }).pipe(Effect.provideContext(own)),
    take: (request, turn) =>
      Effect.gen(function* () {
        const { agent, reference, version: reserved } = turn;
        const { commit, ticket, brief } = turn.basis;
        yield* desk.turns.ask(request, {
          reference,
          agent,
          ...turnFor({ ...ticket, commit }, { work: WORK, version: reserved }, brief),
        });
        const origin = yield* agents.origin(reference);
        const reviews = yield* rows;
        // It may have been cut off since this one picked it. The next request gets a fresh one.
        if (!(yield* isOpen(reviews, yield* inSession(origin, beside(reviews, turn)))))
          return yield* refused("start");
        const fill = (to: CommitId) =>
          Effect.gen(function* () {
            const home = yield* agents.home(origin).pipe(
              // It was never filled, so it gets this commit at its first start.
              Effect.catchTag("NoSession", () => Effect.succeed(undefined)),
            );
            if (home) yield* refill(to, home).pipe(Effect.catch(() => refused("start")));
          });
        return yield* files.move(origin, { commit, turn: reference }, { isOver, fill });
      }).pipe(
        Effect.catchTags({
          NoSession: () => refused("start"),
          TurnRefused: (error) =>
            error.reason === "unavailable" || error.reason === "ended"
              ? Effect.fail(error)
              : refused("start"),
          TicketFailure: (error) =>
            error.reason === "unavailable" ? Effect.fail(error) : refused("start"),
        }),
        Effect.provideContext(own),
      ),
    send: (turn) =>
      Effect.gen(function* () {
        const reviews = yield* rows;
        const origin = yield* agents.origin(turn.reference);
        // The project may have started again since the fill. A conversation that does not open refuses the prompt, and that is its end.
        yield* resumed(reviews, yield* inSession(origin, beside(reviews, turn)));
        yield* agents.send(turn.agent.id, turn.reference);
      }).pipe(
        // There is nothing to send any more. What became of it is said by `said`.
        Effect.catchTag("NoSession", () => Effect.void),
      ),
    said: (turn) =>
      Effect.gen(function* () {
        const said = yield* agents.said(turn.reference);
        if (!said) return undefined;
        if (said.how === "refused") return none(yield* causeOf(turn));
        if (said.how === "stuck") return none("cut");
        if (said.how !== "ended") return none("unclear");
        if (said.reason !== "end_turn") return none("stopped");
        // What is missing could be a word beside an approval.
        if (!said.whole) return none("unclear");
        const verdict = readVerdict(said.text);
        if (verdict._tag !== "unclear") return verdict;
        const { began } = verdict;
        return began ? { ...none("unclear"), began } : none("unclear");
      }).pipe(
        // The agent was stopped, or its words may not be read any more. The turn may have cost money all the same.
        Effect.catchTag("NoSession", () => Effect.succeed(none("cut"))),
      ),
  } satisfies Reviewers;
});
