/**
 * The host of `plan_work`: finds a ticket's plan for free, buys one planning turn for a request, whatever stops the project's computer,
 * and publishes the plan once every part of it is saved and read back.
 */
import type { NoSession, StopReason } from "@kalfa/agents";
import type { AgentsRefused, AgentsUnavailable } from "@kalfa/agents/ledger";
import type * as Agent from "@kalfa/agents/program";
import type { brief as TicketBrief } from "@kalfa/fabrika/tickets/read_ticket";
import * as work from "@kalfa/fabrika/work/plan_work";
import { CommitId } from "@kalfa/git/CommitId";
import { Repository } from "@kalfa/git/Repository";
import { BlobId } from "@kalfa/git/Tree";
import { Sender } from "@kalfa/identity";
import { EntryId, Ledger, type Transaction } from "@kalfa/ledger";
import {
  answering,
  BranchHosts,
  Pack,
  PackRefused,
  SendDoor,
  SendFailed,
  waitingOnPause,
} from "@kalfa/os";
import type { PayingHost } from "@kalfa/os/node";
import { ProgramVersion } from "@kalfa/os/version";
import { type Process, Program, Tool } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import {
  Array,
  Context,
  type Duration,
  Effect,
  Option,
  Redacted,
  Result,
  Schedule,
  Schema,
} from "effect";
import * as Digest from "effect/crypto/Digest";

import { turnFor, turnHosts } from "./AgentTurns.ts";
import type { buildPacks } from "./Packs.ts";
import { answerRules, answerVersion, type Limits, readAnswer } from "./PlanAnswer.ts";
import { type Files, planSource, type TurnRow, type Turned } from "./PlanRows.ts";
import { PlanSource, type Reads, sameBrief } from "./Plans.ts";
import { noBrief, type RoleBriefs } from "./RoleBriefs.ts";
import { type Checked, history, idOf, TicketFailure, unavailable } from "./TicketHistory.ts";
import type { tracker } from "./Tracker.ts";

/** The name after `--by` is no agent that this asker may use for planning. It never says which of these it is. */
export class NoPlanner extends Schema.TaggedError<NoPlanner>()("NoPlanner", {}) {}

type Refused = NoSession | AgentsUnavailable | AgentsRefused;
type By = Input["args"]["by"];
type Job = typeof Process.Id.Type;
/** The agents' side of a planning turn. It keeps every prompt and answer in its own private book. */
export interface Planners {
  readonly find: (
    by: By,
    job: Job,
  ) => Effect.Effect<
    {
      readonly agent: typeof Sender.cases.agent.Type;
      readonly origin: Pick<Agent.Origin, "start" | "caller">;
    },
    TicketFailure | SendFailed | NoPlanner
  >;
  readonly issue: (
    origin: Agent.Origin,
    prompt: Agent.PrivateRequest,
  ) => Effect.Effect<{ readonly reference: string }, Refused>;
  readonly send: (
    session: Pick<Agent.Origin, "start" | "work">,
    reference: string,
  ) => Effect.Effect<unknown, AgentsUnavailable>;
  readonly said: (reference: string) => Effect.Effect<
    | {
        readonly how: "ended";
        readonly reason: StopReason;
        readonly text: string;
        readonly whole: boolean;
      }
    | { readonly how: "malformed" | "stuck" | "refused" }
    | undefined,
    NoSession | AgentsUnavailable
  >;
}
/** The saved request behind one use, as the tracker checks it, and the name of the step it went to. */
interface From extends Omit<Checked, "senders"> {
  readonly senders: Array.NonEmptyReadonlyArray<Sender>;
  readonly name: typeof Process.Name.Type;
}
/** Who may hear the answer now. `Gone` never comes back, and `Lost` is one whose asker may not use the room. */
type Asker =
  | { readonly _tag: "Gone" }
  | { readonly _tag: "Lost" | "Live"; readonly message: Schema.Json; readonly from: From };
type Known = Extract<Asker, { readonly from: From }>;
/** What the host needs of the runner that its programs run on. */
export interface Desk {
  readonly ledger: Ledger["Service"];
  /** Waits while the step is down. */
  readonly asker: (id: Program.DeliveryId) => Effect.Effect<Asker, SendFailed>;
  readonly jobOf: PayingHost["jobOf"];
  readonly turns: Pick<ReturnType<PayingHost["turns"]>, "ask" | "status">;
  readonly bind: PayingHost["bind"];
}
/** What the project gives its planner. Each read may fail for a while. Then it is asked again, and nothing is paid. */
interface Options {
  readonly tracker: ReturnType<typeof tracker>;
  /** Where a job's code comes from. */
  readonly target: Parameters<SessionFiles["pin"]>[1];
  readonly planners: Planners;
  /** The settings that the planner role runs with. */
  readonly inputs: (
    job: Job,
  ) => Effect.Effect<
    Pick<Reads, "settings" | "harness" | "model" | "effort">,
    TicketFailure | SendFailed
  >;
  /** The role briefs of this build. A job takes them at its first step. */
  readonly briefs: RoleBriefs;
  /** `poll` is how often to look for the end of a turn. */
  readonly settings: Limits & { readonly poll: Duration.Duration };
}
type SessionFiles = ReturnType<ReturnType<typeof tracker>["files"]>;
type Brief = typeof TicketBrief.Type;
type Input = Parameters<work.Prepare["Service"]["call"]>[0];
type Outcome = typeof work.prepared.success.Type.outcome;
type Why = Extract<Outcome, { readonly _tag: "blocked" }>["why"];
type Asked = Extract<TurnRow, { readonly _tag: "asked" }>;
type Answered = Extract<TurnRow, { readonly _tag: "answered" }>;

/** The work that `pickup` reserves for a job that plans or builds a ticket. */
const WORK = "land";
const ROLE = "planner";
/** Why nothing more is written for a request. Never an error of the host. */
class Ended extends Schema.TaggedError<Ended>()("Ended", {
  why: work.prepared.success.fields.outcome.cases.blocked.fields.why,
}) {}
const end = (why: Why | "no_planner") =>
  new Ended({ why: why === "no_planner" ? "unverified" : why });
/** What a person is told of a failure that will not pass. */
const finalOf = (reason: "invalid" | "denied") => (reason === "denied" ? "denied" : "unverified");
/** Nobody can say yet. The host looks again. */
const later = (cause: string) => Effect.fail(unavailable(cause));
/** What `savePlan` answers when it wrote nothing more, in the words a person reads. */
const unsaved = new Map<string, Why>([
  ["Ticket or criterion changed", "changed"],
  ["A newer plan is recorded", "lost"],
  ["No local ticket", "denied"],
]);
const isBrief = Schema.toEquivalence(work.check.input.fields.brief);
const Sent = {
  check: Schema.toCodecJson(work.declaration.inputs.check),
  prepare: Schema.toCodecJson(work.declaration.inputs.prepare),
};
/** Whether the saved message is the request this use carries. */
const isSent = (kind: "check" | "prepare", saved: Schema.Json, brief: Brief) =>
  Option.exists(
    Schema.decodeUnknownOption(Schema.TaggedStruct(kind, { data: Sent[kind] }))(saved),
    ({ data }) => isBrief(data.brief, brief),
  );
const isAnswer = Schema.is(
  Schema.TaggedStruct("answer", { data: Schema.Struct({ choice: Schema.String }) }),
);
const bytes = (text: string) => new TextEncoder().encode(text);

/** All the work that the planner is told. What it is told to be comes with its session. It stays in the private book: the project's rows never hold it. */
const promptOf = (brief: Brief, { answers }: Reads, limits: Limits) =>
  [
    `# Ticket ${brief.ticket}: ${brief.title}`,
    brief.body.trim(),
    ...(brief.criteria.length ? ["## Criteria"] : []),
    brief.criteria
      .filter(({ state }) => state !== "dropped")
      .map(({ id, words }) => `${id}. ${words}`)
      .join("\n"),
    ...(answers.length ? ["## What a person decided"] : []),
    ...answers.map(({ question, answer }) => `${question}\n${answer}`),
    "# Your answer",
    answerRules(limits),
  ]
    .filter(Boolean)
    .join("\n\n");

/** The three services of `plan_work` over what one runner hands its programs. */
export const plannerHost = Effect.fnUntraced(function* (
  desk: Desk,
  { name, version }: { readonly name: string; readonly version: string },
  { tracker, target, planners, inputs, briefs, settings }: Options,
) {
  const scope = yield* Effect.scope;
  const git = yield* Repository;
  const digest = yield* Digest.Digest;
  // Taken now, so that whoever opens the runner need not hold them.
  const hosts = Context.make(BranchHosts, yield* BranchHosts).pipe(
    Context.add(Repository, git),
    Context.add(Digest.Digest, digest),
    Context.add(Ledger, desk.ledger),
  );
  const { ledger } = desk;
  const { turns } = tracker;
  const sha = (text: string) => digest.digestHex(Digest.sha256, bytes(text));
  const requestOf = (id: Program.DeliveryId, message: Schema.Json) =>
    [name, version, id, message] as Parameters<PayingHost["bind"]>;
  const step = <A, E>(run: (tx: Transaction) => Result.Result<A, E | TicketFailure>) =>
    ledger.transaction(run).pipe(
      Effect.mapError(unavailable),
      Effect.flatMap(Effect.fromResult),
      Effect.catchDefect((cause) => Effect.fail(unavailable(cause))),
    );
  const jobOf = (id: Program.DeliveryId, message: Schema.Json) =>
    Effect.mapError(desk.jobOf(requestOf(id, message)), unavailable);
  /** Fails unless this job's step may still write and still holds the ticket's work. `reserved` is the version it held before. */
  const holds = (tx: Transaction, from: From, job: Job, ticket: number, reserved?: number) =>
    Result.gen(function* () {
      const { project, computer, recipient } = from;
      const pause = waitingOnPause(tx, { id: recipient, name: from.name }, { project, computer });
      const slot = Option.getOrUndefined(
        yield* tracker.current(tx, { project, ticket, work: WORK }),
      );
      if (
        pause === false ||
        slot?.holder !== job ||
        (reserved !== undefined && slot.version !== reserved)
      )
        return yield* Result.fail(end("lost"));
      if (pause !== undefined) return yield* Result.fail(unavailable("paused"));
      return slot.version;
    });
  const todayOf = (tx: Transaction, from: From, ticket: number) =>
    Result.map(history(tx, from), ({ tickets }) => tickets.get(ticket));
  /** Fails once the ticket no longer has the words of this revision. */
  const same = (tx: Transaction, from: From, ticket: number, revision: number) =>
    Result.gen(function* () {
      const { tickets, revisions } = yield* history(tx, from);
      const read = revisions.get(ticket)?.get(revision);
      const today = tickets.get(ticket)?.brief;
      if (!read || !today || !sameBrief(read, today)) return yield* Result.fail(end("changed"));
      return today;
    });
  /** Fails unless this sender could save a plan of this ticket and read it back: all three rights, in the ticket's room and in the job's. */
  const mayPublish = (tx: Transaction, from: From, ticket: number) =>
    Result.gen(function* () {
      const door = yield* SendDoor.bound(from.project, from.computer, from.senders)(tx);
      const room = (yield* todayOf(tx, from, ticket))?.room ?? from.room;
      for (const one of new Set([room, from.room]))
        for (const action of ["use", "read", "write"] as const) yield* door.gate.check(one, action);
    }).pipe(
      Result.mapError((cause) =>
        cause.reason === "unavailable" ? unavailable(cause) : end("denied"),
      ),
    );

  /** What the project's planner reads today for this ticket, in this job. */
  const readsFor = Effect.fnUntraced(function* (from: From, job: Job, ticket: number) {
    const files = tracker.files({ project: from.project, jobOf: desk.jobOf });
    // Before anything is saved for the job, so that a build with a bad role brief leaves nothing behind.
    const { version: roleBrief } = yield* files
      .brief(job, ROLE, briefs)
      .pipe(Effect.provideContext(hosts));
    const given = yield* inputs(job);
    const commit = yield* files.pin(job, target).pipe(Effect.provideContext(hosts));
    const { chosen } = yield* step((tx) => turns.all(tx, from.project));
    // The latest answer to a question counts.
    const answers = new Map(
      [...chosen.values()]
        .filter((row) => row.ticket === ticket)
        .map(({ question, choice }) => [question, choice]),
    );
    const reads: Reads = {
      ...given,
      repository: target.repository,
      commit,
      // The planner reads both from the starting commit, so that names their versions.
      instructions: commit,
      records: commit,
      planning: roleBrief + "/" + answerVersion,
      answers: [...answers].map(([question, answer]) => ({ question, answer })),
    };
    return { commit, reads, roleBrief };
  });
  /** The comparison of `check_plan`, as this asker. */
  const compare = Effect.fnUntraced(function* (from: From, brief: Brief, reads: Reads) {
    const { name: _name, senders, ...scope } = from;
    const source = planSource(from.computer, () => Result.succeed(reads));
    const { call } = yield* tracker
      .bindPlan({ ...scope, senders, _tag: "check_plan", brief })
      .pipe(
        Effect.provideService(PlanSource, source),
        Effect.provideService(Ledger, ledger),
        Effect.provideService(SendDoor, SendDoor.bound(from.project, from.computer, senders)),
      );
    return yield* call({
      id: Program.DeliveryId.make(idOf(from.request)),
      metadata: {
        identity: { _tag: "stamped", senders },
        tickets: { ...scope, operation: "check_plan" },
      },
      brief,
    });
  });

  /** The ids of the files a plan relies on, at the commit it was made from. A list that is wrong anywhere is no list. */
  const filesAt = Effect.fnUntraced(function* (
    commit: CommitId,
    listed: Extract<ReturnType<typeof readAnswer>, { readonly _tag: "plan" }>["files"],
  ): Effect.fn.Return<Files, TicketFailure> {
    if (listed._tag === "unknown") return listed;
    const files = [];
    for (const { path, isNew } of listed.files) {
      const held = yield* git.readFile(commit, path).pipe(
        Effect.flatMap((found) =>
          Effect.gen(function* () {
            if (Option.isNone(found)) return { _tag: "nothing" } as const;
            // Git's own name for the content.
            const header = bytes("blob " + found.value.length + "\0");
            const whole = new Uint8Array([...header, ...found.value]);
            const id = BlobId.make(yield* digest.digestHex(Digest.sha1, whole));
            return { _tag: "file", id } as const;
          }),
        ),
        Effect.catchTags({
          NotAFile: ({ holds }) => Effect.succeed({ _tag: "other", holds } as const),
          FileTooLarge: () => Effect.succeed({ _tag: "other", holds: "large" } as const),
          // Git answered that the repository lost the commit. Another look cannot help, and the turn is paid.
          NoSuchCommit: () => Effect.succeed({ _tag: "gone" } as const),
        }),
        Effect.mapError(unavailable),
      );
      if (held._tag === "gone") return { _tag: "unknown", why: "unreadable" };
      if ((held._tag === "nothing") !== isNew) return { _tag: "unknown", why: "mismatch" };
      files.push({ path, held });
    }
    return Array.isArrayNonEmpty(files)
      ? { _tag: "known", files }
      : { _tag: "unknown", why: "missing" };
  });

  /** Buys the one turn of this request, or finds the plan that already fits. Until `asked` is saved nothing can cost money. */
  const ask = Effect.fnUntraced(function* (
    { id, args, brief }: Input,
    from: From,
    message: Schema.Json,
  ) {
    const { project } = from;
    const { ticket, revision } = brief;
    const job = yield* jobOf(id, message);
    /** Every reason not to pay that the project's own rows know. It is asked once before the reads, and again as the turn is saved. */
    const may = (tx: Transaction) =>
      Result.gen(function* () {
        const { asked } = yield* turns.all(tx, project);
        if ([...asked.values()].some((row) => row.job === job))
          return yield* Result.fail(end("repeated"));
        yield* same(tx, from, ticket, revision);
        return yield* holds(tx, from, job, ticket);
      });
    if (args.ticket !== ticket) return yield* end("changed");
    yield* step(may);
    const { commit, reads, roleBrief } = yield* readsFor(from, job, ticket);
    const found = yield* compare(from, brief, reads);
    if (found._tag === "unavailable") return yield* later("the plan check");
    if (found._tag === "wait") return yield* end(found.reason);
    if (found._tag === "ready")
      return { _tag: "ready", brief: found.brief, plan: found.plan } as const;
    // The plan is recorded with the asker's own rights, so nobody pays for one that they could not publish.
    yield* step((tx) => mayPublish(tx, from, ticket));
    const { agent, origin } = yield* planners.find(args.by, job);
    const session = {
      start: origin.start,
      work: {
        // Taken from the saved request and never from the program's input.
        starter: from.senders[0].actsFor,
        room: from.room,
        agent: agent.id,
        role: ROLE,
        // One planner session a job, and a job of its own for each: a home is filled once.
        job: job + "/1",
      },
    };
    const { reference } = yield* tracker
      .files({ project, jobOf: desk.jobOf })
      .ask(
        requestOf(id, message),
        { ...session, caller: origin.caller },
        { _tag: "prompt", text: promptOf(brief, reads, settings) },
        { commit, edits: false, roleBrief },
        planners.issue,
      )
      .pipe(
        Effect.provideContext(hosts),
        Effect.catchTags({
          NoSession: () => end("start"),
          AgentsRefused: () => end("start"),
          TicketFailure: (error) =>
            error.reason === "unavailable" ? Effect.fail(error) : Effect.fail(end("start")),
        }),
      );
    const read = { ticket, revision, reads };
    const made = yield* sha(JSON.stringify(read));
    return yield* step((tx) =>
      Result.gen(function* () {
        const reserved = yield* may(tx);
        return yield* turns.first<"asked">(tx, project, {
          _tag: "asked",
          ...read,
          inputs: made,
          id,
          request: from.request,
          job,
          agent,
          session,
          reservation: { work: WORK, version: reserved },
          roleBrief,
          reference,
        });
      }),
    );
  });

  /** Why a turn that was refused did not run. Only the asker's own check tells who lost access, so it comes first. */
  const causeOf = Effect.fnUntraced(function* (asked: Asked, message: Schema.Json) {
    const asker = yield* desk.asker(asked.id);
    if (asker._tag === "Lost") return "asker";
    if (asker._tag !== "Live") return yield* later("the step ended");
    const status = yield* desk.turns.status(requestOf(asked.id, message), asked.reference);
    const now = status?._tag === "started" ? status.again : status;
    if (now?._tag !== "no") return "start";
    switch (now.why) {
      case "access":
        return "payer";
      case "over":
        return "cut";
      case "payer":
      // Only a mention's turn has a post to lose.
      case "removed":
        return "start";
      case "ended":
        // Nobody is told: the room already shows the stop.
        return yield* later("the job was stopped");
      default:
        return now.why;
    }
  });
  /** What the agent's side says of the turn, as the host keeps it. Nothing while the turn has not ended. */
  const endingOf = Effect.fnUntraced(function* (asked: Asked, message: Schema.Json) {
    const ended = (why: Why) => ({ _tag: "ended", why }) as const;
    const said = yield* planners
      .said(asked.reference)
      .pipe(Effect.catchTag("NoSession", () => Effect.succeed({ how: "nobody" } as const)));
    if (!said) return undefined;
    if (said.how === "nobody") {
      // The agent was stopped, or the asker may not read its words any more. Only their own check tells which.
      const { _tag } = yield* desk.asker(asked.id);
      if (_tag === "Lost") return ended("asker");
      return _tag === "Live" ? ended("cut") : yield* later("the step ended");
    }
    if (said.how === "refused") return ended(yield* causeOf(asked, message));
    if (said.how !== "ended") return ended(said.how === "stuck" ? "cut" : "unreadable");
    if (said.reason !== "end_turn") return ended("stopped");
    if (!said.whole) return ended("unreadable");
    const answer = readAnswer(said.text, settings);
    if (answer._tag === "malformed") return ended("unreadable");
    if (answer._tag === "long") return ended("long");
    // A room shows the question, so it has to fit what the program can say.
    if (answer._tag === "question" && !Schema.is(work.Question)(answer)) return ended("unreadable");
    const files = yield* filesAt(CommitId.make(asked.reads.commit), answer.files);
    return { ...answer, files };
  });

  /** The ticket's plan as it is recorded now, for what these reads say. */
  const recorded = Effect.fnUntraced(function* (from: From, ticket: number, reads: Reads) {
    const today = yield* step((tx) => todayOf(tx, from, ticket));
    if (!today) return yield* end("denied");
    const found = yield* compare(from, today.brief, reads);
    if (found._tag === "ready")
      return { _tag: "ready", brief: found.brief, plan: found.plan } as const;
    if (found._tag === "unavailable") return yield* later("the plan check");
    return yield* end(
      found._tag === "stale" ? "changed" : found._tag === "wait" ? found.reason : "unverified",
    );
  });
  /** Saves the plan, with this asker's rights, for as long as the job holds the ticket. It is ready only once it is read back whole. */
  const publish = Effect.fnUntraced(function* (
    asked: Asked,
    from: From,
    { text, files }: { readonly text: string; readonly files: Files },
    choice?: Reads["answers"][number],
  ) {
    const { ticket, revision, request, reservation, job } = asked;
    const kept = asked.reads.answers.filter(({ question }) => question !== choice?.question);
    const reads = { ...asked.reads, answers: choice ? [...kept, choice] : asked.reads.answers };
    const turned: Turned = {
      ticket,
      revision,
      reads,
      request,
      files,
      inputs: choice ? yield* sha(JSON.stringify({ ticket, revision, reads })) : asked.inputs,
      turn: asked.reference,
      result: yield* sha(text),
    };
    let stopped: Ended | undefined;
    // `savePlan` writes in several steps. Each one looks again whether the job still holds the ticket, before it writes.
    const guarded = Ledger.of({
      ...ledger,
      transaction: (run) =>
        ledger.transaction((tx, prefix) => {
          const held = holds(tx, from, job, ticket, reservation.version);
          if (Result.isSuccess(held)) return run(tx, prefix);
          if (Schema.is(Ended)(held.failure)) stopped = held.failure;
          throw held.failure;
        }),
    });
    const { name: _name, ...bound } = from;
    const saved = yield* tracker.savePlan(bound, turned, text, settings.part).pipe(
      Effect.provideService(Ledger, guarded),
      Effect.provideService(SendDoor, SendDoor.bound(from.project, from.computer, from.senders)),
      Effect.mapError((error) => stopped ?? error),
    );
    if (saved._tag === "rejected") return yield* end(unsaved.get(saved.why) ?? "unverified");
    return yield* recorded(from, ticket, reads);
  });
  /** A refused write says only `denied`. Whoever lost access is told once they may hear it, and the plan is saved then. */
  const checked = <A, E, R>(id: Program.DeliveryId, use: Effect.Effect<A, E, R>) =>
    Effect.catch(use, (error: E) =>
      Effect.gen(function* () {
        if (!Schema.is(TicketFailure)(error) || error.reason === "unavailable")
          return yield* Effect.fail(error);
        if ((yield* desk.asker(id))._tag !== "Live") return yield* later("access");
        return yield* end(finalOf(error.reason));
      }),
    );

  /** Each request whose prompt this life of the host has sent, until its end is saved. The next life sends it again, as the same message. */
  const sent = new Map<string, Asked>();
  /** How a request ended, or nothing while that is not known. It goes on where an earlier try stopped. */
  const settle = Effect.fnUntraced(function* (input: Input, asker: Known) {
    const { from, message } = asker;
    const { id } = input;
    const { project } = from;
    const isLive = asker._tag === "Live";
    // A turn can run for hours. Then every look asks only for its end, and reads no rows.
    let asked = sent.get(id);
    let answered: Answered | undefined;
    if (!asked) {
      const rows = yield* step((tx) => turns.all(tx, project));
      asked = rows.asked.get(id);
      answered = rows.answered.get(id);
    }
    /** Kept before anyone is told, so that no repeat pays after a reason was given. */
    const keep = (outcome: Answered["outcome"], asked?: Asked) =>
      Effect.gen(function* () {
        const job = asked?.job ?? (yield* jobOf(id, message));
        const { ticket } = input.brief;
        const row = { _tag: "answered", id, ticket, job } as const;
        return yield* step((tx) =>
          Result.gen(function* () {
            const save = (outcome: Answered["outcome"]) =>
              turns.first<"answered">(tx, project, { ...row, outcome });
            if (!asked || outcome._tag === "ended") return yield* save(outcome);
            const now = same(tx, from, ticket, asked.revision);
            if (Result.isSuccess(now)) return yield* save(outcome);
            if (!Schema.is(Ended)(now.failure)) return yield* Result.fail(now.failure);
            return yield* save({ _tag: "ended", why: now.failure.why });
          }),
        );
      });
    if (!answered && !asked) {
      if (!isLive) return undefined;
      const bought = yield* checked(id, ask(input, from, message)).pipe(
        Effect.catchTags({
          NoPlanner: () => end("agent"),
          NoRoleBrief: ({ role }) => end(noBrief(role)),
        }),
        Effect.catchTag("Ended", ({ why }) => Effect.succeed({ _tag: "ended", why } as const)),
      );
      if (bought._tag === "asked") asked = bought;
      else answered = yield* keep(bought._tag === "ready" ? { _tag: "ready" } : bought);
    }
    if (!answered && asked) {
      const { reference, agent, session } = asked;
      if (!sent.has(id)) {
        if (!isLive) return undefined;
        const why = yield* desk.turns
          .ask(requestOf(id, message), {
            reference,
            agent,
            ...turnFor(asked, asked.reservation, asked.roleBrief),
          })
          .pipe(
            Effect.as(undefined),
            Effect.catchTag("TurnRefused", (error) =>
              error.reason === "unavailable" || error.reason === "ended"
                ? Effect.fail(error)
                : Effect.succeed("start" as const),
            ),
          );
        if (why) answered = yield* keep({ _tag: "ended", why }, asked);
        else {
          yield* planners.send(session, reference);
          sent.set(id, asked);
        }
      }
      if (!answered) {
        const outcome = yield* endingOf(asked, message);
        if (!outcome) return undefined;
        answered = yield* keep(outcome, asked);
        sent.delete(id);
      }
    }
    if (!answered) return undefined;
    const { outcome } = answered;
    if (outcome._tag === "ended") return { _tag: "blocked", why: outcome.why } as const;
    if (outcome._tag === "question") return shown(outcome);
    if (!isLive) return undefined;
    const { ticket, job } = answered;
    const plan =
      outcome._tag === "ready"
        ? Effect.flatMap(readsFor(from, job, ticket), ({ reads }) => recorded(from, ticket, reads))
        : asked
          ? publish(asked, from, outcome)
          : later("a plan without its turn");
    return yield* checked(id, plan).pipe(
      Effect.catchTags({
        NoRoleBrief: ({ role }) => Effect.succeed({ _tag: "blocked", why: noBrief(role) } as const),
        Ended: ({ why }) => Effect.succeed({ _tag: "blocked", why } as const),
      }),
    );
  });

  /** Whether the request is over. False means look again. */
  const run = Effect.fnUntraced(function* (input: Input) {
    const { id, token, brief } = input;
    const asker = yield* desk.asker(id);
    if (asker._tag === "Gone") {
      sent.delete(id);
      yield* Effect.logWarning("a planning request stops, its process has ended or changed");
      return true;
    }
    if (!isSent("prepare", asker.message, brief)) {
      yield* Effect.logWarning("a planning request stops, it is not the saved request");
      return true;
    }
    const outcome: Outcome | undefined = yield* settle(input, asker);
    // Whoever lost access hears it once they may use the room again.
    if (!outcome || asker._tag === "Lost") return false;
    const original = yield* desk.bind(...requestOf(id, asker.message));
    const reply = {
      _tag: "@prepared",
      data: yield* Schema.encodeEffect(Schema.toCodecJson(work.prepared.answer))(
        Tool.succeed(token, { request: id, outcome }),
      ),
    };
    return yield* original.answer(token.id, reply);
  });
  const waiting = new Set<string>();
  const call = Effect.fnUntraced(function* (input: Input) {
    const key = input.token.id;
    if (waiting.has(key)) return;
    waiting.add(key);
    yield* run(input).pipe(
      Effect.catch(({ _tag }) => Effect.as(Effect.logWarning("planning pending", _tag), false)),
      // A defect, such as a row that does not read, must not end the work without a word.
      Effect.catchDefect(() => Effect.as(Effect.logWarning("planning pending", "defect"), false)),
      Effect.repeat({ while: (done) => !done, schedule: Schedule.spaced(settings.poll) }),
      Effect.ensuring(
        Effect.sync(() => {
          waiting.delete(key);
        }),
      ),
      Effect.forkIn(scope),
    );
  });

  const again = { _tag: "unavailable" } as const;
  /** A read that did not answer is no answer. The program asks again, and nothing was paid. */
  const patient = <A, E extends { readonly _tag: string }, R>(use: Effect.Effect<A, E, R>) =>
    use.pipe(
      Effect.catch(({ _tag }) => Effect.as(Effect.logWarning("planning pending", _tag), again)),
      Effect.catchDefect(() => Effect.as(Effect.logWarning("planning pending", "defect"), again)),
    );
  const check: work.Check["Service"]["call"] = ({ id, args, brief }) =>
    Effect.gen(function* () {
      const denied = { _tag: "wait", reason: "denied" } as const;
      const asker = yield* desk.asker(id);
      if (asker._tag === "Gone") return again;
      if (
        asker._tag === "Lost" ||
        !isSent("check", asker.message, brief) ||
        args.ticket !== brief.ticket
      )
        return denied;
      const { from, message } = asker;
      // The job's starting commit is saved before the comparison, so both are about the same one.
      const { reads } = yield* readsFor(from, yield* jobOf(id, message), brief.ticket);
      return yield* compare(from, brief, reads);
    }).pipe(
      Effect.catchTags({
        NoRoleBrief: ({ role }) => Effect.succeed({ _tag: "wait", reason: noBrief(role) } as const),
        TicketFailure: (error) =>
          error.reason === "unavailable"
            ? Effect.fail(error)
            : Effect.succeed({ _tag: "wait", reason: finalOf(error.reason) } as const),
      }),
      patient,
    );

  const answer: work.Answer["Service"]["call"] = ({ id, args, question: named, choice }) =>
    Effect.gen(function* () {
      const asker = yield* desk.asker(id);
      if (asker._tag === "Gone") return again;
      const { from, message } = asker;
      if (!isAnswer(message) || message.data.choice !== choice) return yield* end("denied");
      const { project } = from;
      const job = yield* jobOf(id, message);
      const rows = yield* step((tx) => turns.all(tx, project));
      const original = rows.reasked.get(named)?.question ?? named;
      const asked = rows.asked.get(original);
      const outcome = rows.answered.get(original)?.outcome;
      // It is this job's own question, whatever was asked since.
      if (outcome?._tag !== "question" || asked?.job !== job || asked.ticket !== args.ticket)
        return yield* end("denied");
      const offered = outcome.choices.some((one) => one.name === choice);
      const saved = yield* step((tx) =>
        Result.gen(function* () {
          // A pick is kept only from someone who could publish it.
          yield* mayPublish(tx, from, asked.ticket);
          yield* same(tx, from, asked.ticket, asked.revision);
          yield* holds(tx, from, job, asked.ticket, asked.reservation.version);
          const first = (yield* turns.all(tx, project)).chosen.get(original);
          if (first) return first;
          if (!offered)
            return yield* turns.first<"reasked">(tx, project, {
              _tag: "reasked",
              id,
              question: asked.id,
            });
          return yield* turns.first<"chosen">(tx, project, {
            _tag: "chosen",
            id: asked.id,
            ticket: asked.ticket,
            question: outcome.question,
            choice,
          });
        }),
      );
      if (saved._tag === "reasked") return shown(outcome);
      const pick = outcome.choices.find((one) => one.name === saved.choice);
      if (!pick?.prepared) return { _tag: "blocked", why: "another" } as const;
      const text = `${outcome.text.trimEnd()}\n\n# Choice: ${pick.name}\n\n${pick.prepared}`;
      const ready = yield* checked(
        id,
        publish(
          asked,
          from,
          { text, files: outcome.files },
          { question: outcome.question, answer: pick.name },
        ),
      );
      return { ...ready, choice: pick.name };
    }).pipe(
      Effect.catchTag("Ended", ({ why }) => {
        const blocked = { _tag: "blocked", why };
        return Schema.is(work.answer.answer.cases.blocked)(blocked)
          ? Effect.succeed(blocked)
          : Effect.succeed({ _tag: "blocked", why: "unverified" } as const);
      }),
      patient,
    );

  return Context.make(work.Check, { contract: work.check, call: check }).pipe(
    Context.add(work.Prepare, { contract: work.prepare, call }),
    Context.add(work.Answer, { contract: work.answer, call: answer }),
  );
});
/** A question as a room may show it: without the text that a pick would publish. */
const shown = ({
  question,
  choices,
}: Extract<Answered["outcome"], { readonly _tag: "question" }>) =>
  ({
    _tag: "asks",
    question,
    choices: choices.map(({ name, means }) => ({ name, means })),
  }) as const;

const Stamped = Schema.Struct({
  identity: Schema.Struct({ senders: Schema.NonEmptyArray(Sender) }),
});
/** The runner's own rows behind a use, as the host above reads them. */
export const deskOf = (
  host: PayingHost,
  { name, version }: { readonly name: string; readonly version: string },
  { project, computer }: Pick<Checked, "project" | "computer">,
  turns: Desk["turns"],
): Desk => {
  const { ledger } = host;
  const standing = answering(ledger, { project, place: computer }, { name, version });
  const lost = (cause: unknown) =>
    new SendFailed({ reason: "unavailable", cause: Redacted.make(cause) });
  const asker = Effect.fnUntraced(function* (
    id: Program.DeliveryId,
  ): Effect.fn.Return<Asker, SendFailed> {
    // Life and access are read here, and the row's own senders are checked. The rest only says who and where.
    const found = yield* standing(id);
    const recipient = yield* ProcessLedger.Recipient;
    if (found._tag === "Gone" || !recipient) return { _tag: "Gone" };
    const { message, process } = found;
    const from = yield* Effect.gen(function* () {
      const row = Option.getOrThrow(
        yield* ledger.transaction((tx) => tx.get(InboxLedger.streamOf(process), EntryId.make(id))),
      );
      const { send, to } = yield* Schema.decodeUnknownEffect(ProcessLedger.Addressed)(row.body);
      const { identity } = yield* Schema.decodeUnknownEffect(Stamped)(row.metadata);
      return {
        project,
        computer,
        room: to.room,
        recipient,
        writer: ProgramVersion.make(version),
        sentAt: row.arrivedAt,
        request: { issuer: send.issuer, local: EntryId.make(send.local) },
        senders: identity.senders,
        name: process,
      };
    }).pipe(
      Effect.mapError(lost),
      Effect.catchDefect((cause) => Effect.fail(lost(cause))),
    );
    return { _tag: found._tag, message, from };
  });
  return { ledger, asker, jobOf: host.jobOf, turns, bind: host.bind };
};

/**
 * Answers `plan_work` for one project. It takes the project's branches and files itself, so a runner's other programs never see them.
 * `budget` is the project's `turns.budget`.
 */
export const installPlanning = Effect.fn("fabrikalfa.planning.install")(function* (
  pack: Effect.Success<ReturnType<typeof buildPacks>>,
  { budget, ...options }: Options & { readonly budget: number },
) {
  const selected = yield* pack.inspect("/packs/fabrika/work", "plan_work");
  const loaded = yield* pack.resolve(selected);
  if (!Pack.matches(loaded, work)) return yield* new PackRefused({ reason: "mismatch" });
  const { program, version, name } = loaded;
  const { project, computer } = selected.read;
  const own = Context.make(BranchHosts, yield* BranchHosts).pipe(
    Context.add(Repository, yield* Repository),
    Context.add(Digest.Digest, yield* Digest.Digest),
  );
  const services = (host: PayingHost) => {
    const turns = host.turns(turnHosts(options.tracker, budget));
    const desk = deskOf(host, { name, version }, { project, computer }, turns);
    return plannerHost(desk, { name, version }, options).pipe(Effect.provideContext(own));
  };
  return { program, version, name, services };
});
