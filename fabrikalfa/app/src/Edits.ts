/** Answers `edit` and `verify`: a builder's paid turn, the exact commits it left, and whether its worktree is still the same. */
import { matchesGlob } from "node:path";

import { NoSession } from "@kalfa/agents";
import { type AgentsRefused, type AgentsUnavailable } from "@kalfa/agents/ledger";
import type { make as makeMac } from "@kalfa/agents/mac";
import * as Agent from "@kalfa/agents/program";
import { Errors } from "@kalfa/codehost";
import { Setting } from "@kalfa/config";
import * as edit from "@kalfa/fabrika/work/edit";
import * as verify from "@kalfa/fabrika/work/verify";
import * as Bundle from "@kalfa/git/Bundle";
import { CommitId } from "@kalfa/git/CommitId";
import * as Ref from "@kalfa/git/Ref";
import * as Repository from "@kalfa/git/Repository";
import { TreeId } from "@kalfa/git/Tree";
import * as Worktree from "@kalfa/git/Worktree";
import { type AgentId, Sender } from "@kalfa/identity";
import { child, EntryId, EntryName, Ledger, type Transaction } from "@kalfa/ledger";
import {
  AcceptedEdits,
  acceptedOn,
  sentTo,
  askers,
  BranchHosts,
  Pack,
  PackRefused,
  SendFailed,
  type TurnHosts,
} from "@kalfa/os";
import type { PayingHost } from "@kalfa/os/node";
import { Process, Program, Tool } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import {
  Array,
  Context,
  Duration,
  Effect,
  Equal,
  Option,
  Redacted,
  Result,
  Schedule,
  Schema,
  Semaphore,
} from "effect";
import * as Digest from "effect/crypto/Digest";
import * as FileSystem from "effect/FileSystem";

import { turnFor } from "./AgentTurns.ts";
import type { buildPacks } from "./Packs.ts";
import { sameBrief } from "./Plans.ts";
import { isWithin } from "./Reservations.ts";
import { noBrief, type RoleBriefs, Version } from "./RoleBriefs.ts";
import type { Home } from "./SessionFill.ts";
import {
  type Checked,
  entriesOf,
  history,
  strict,
  unavailable,
  type View,
} from "./TicketHistory.ts";
import type { tracker } from "./Tracker.ts";

const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1));
export const EditSettings = {
  bytes: Setting.make("edit.bytes", Count).pipe(
    Setting.withDefault(64 * 1024 * 1024),
    Setting.withDescription(
      "The most bytes one read of a builder's worktree may take. An edit with more is too large to read.",
    ),
  ),
  time: Setting.make("edit.time", Setting.DurationText).pipe(
    Setting.withDefault(Setting.DurationText.make("2 minutes")),
    Setting.withDescription(
      "How long each step on a builder's worktree may take: to fill it, to read it and to check what was read.",
    ),
  ),
  tests: Setting.make("edit.tests", Schema.Array(Schema.NonEmptyString)).pipe(
    Setting.withDefault(["**/*.test.*", "**/*.test-support.*"]),
    Setting.withDescription(
      "The files that count as tests. The first of a builder's two commits must change one. A ticket about words alone cannot pass while this has patterns. An empty list turns that check off.",
    ),
  ),
  read: Setting.make("edit.commits.read", Count).pipe(
    Setting.withDefault(100),
    Setting.withDescription(
      "The most commits of a builder's worktree that are read and counted. An edit with more is too large to read.",
    ),
  ),
  fix: Setting.make("edit.commits.fix", Count).pipe(
    Setting.withDefault(4),
    Setting.withDescription("The most commits a builder may add to an accepted edit in one fix."),
  ),
  tries: Setting.make("edit.tries", Schema.Natural).pipe(
    Setting.withDefault(3),
    Setting.withDescription(
      "How often a builder's worktree that could not be read is looked at again. A look pays for no turn.",
    ),
  ),
  pause: Setting.make("edit.pause", Setting.DurationText).pipe(
    Setting.withDefault(Setting.DurationText.make("70 seconds")),
    Setting.withDescription("The time between two looks at a worktree that could not be read."),
  ),
  poll: Setting.make("edit.poll", Setting.DurationText).pipe(
    Setting.withDefault(Setting.DurationText.make("1 second")),
    Setting.withDescription("How often to look for the end of a builder's turn."),
  ),
};

type Mac = Effect.Success<ReturnType<typeof makeMac>>;
type Origin = Parameters<Mac["issue"]>[0];
type Outcome = Effect.Success<ReturnType<Mac["outcome"]>>;
/** The paying computer or the caller cannot say now. It is asked again. */
type Fault = AgentsUnavailable | AgentsRefused;
type Why = typeof edit.Why.Type;
type Write = typeof edit.write.input.Type;
type Check = typeof verify.check.input.Type;
type Request = Parameters<PayingHost["bind"]>;

/** This project has no builder of that name for the job. */
export class NoBuilder extends Schema.TaggedError<NoBuilder>()("NoBuilder", {}) {}

/** What the caller hands over: who builds, and the computer that pays. */
export interface Builders<E> {
  readonly find: (
    by: typeof Program.ActorName.Type,
    job: typeof Process.Id.Type,
  ) => Effect.Effect<
    { readonly agent: typeof Sender.cases.agent.Type; readonly origin: Origin },
    Fault | NoBuilder
  >;
  readonly issue: Mac["issue"];
  /** Sends the issued prompt, under the reference as its id. A repeat is the same message. */
  readonly send: (agent: AgentId, reference: string) => Effect.Effect<void, Fault>;
  readonly origin: Mac["origin"];
  readonly outcome: Mac["outcome"];
  /**
   * Whether the session of this turn takes another prompt. One whose connection is gone is opened again first. It pays for nothing. A no and no
   * such session both ask for a fresh one.
   */
  readonly resume: (reference: string) => Effect.Effect<boolean, Fault | NoSession>;
  /** The home stays after its session closed, and no reader is asked about. */
  readonly home: (origin: Origin) => Effect.Effect<Home<E | NoSession>, NoSession>;
}

type Files = ReturnType<ReturnType<typeof tracker>["files"]>;
interface Options<E> {
  readonly project: Checked["project"];
  readonly computer: Checked["computer"];
  readonly builders: Builders<E>;
  readonly tickets: Pick<ReturnType<typeof tracker>, "current" | "files">;
  /** The branch each job starts from. */
  readonly target: Parameters<Files["pin"]>[1];
  /** The role briefs of this build. A job takes them at its first step. */
  readonly briefs: RoleBriefs;
  /** For a job's first edit, and for a fix on an accepted one. */
  readonly rules: Readonly<Record<"first" | "fix", ReturnType<typeof rulesOf>>>;
  /** The values of `EditSettings`, but the tests and the commits of a fix, which are in the rules. */
  readonly limit: Worktree.Limit & { readonly commits: number };
  readonly tries: number;
  readonly pause: Duration.Duration;
  readonly poll: Duration.Duration;
}

const list = (words: readonly string[]) => words.map((word) => "`" + word + "`").join(" or ");
const numberOf = ({ least, most }: { readonly least: number; readonly most: number }) =>
  (least === most ? `exactly ${most}` : `${least} to ${most}`) +
  (most === 1 ? " commit" : " commits");
/**
 * What a builder must leave, as one value: the turn's text is printed from it, and the same value judges the commits. `tests` are patterns of
 * test files. With none, the first commit may change any file.
 */
export const rulesOf = (asks: {
  readonly commits: Parameters<typeof numberOf>[0];
  readonly tests: readonly string[];
}) => ({
  text: (parent: CommitId) =>
    [
      `Leave your work as commits on the branch you start on, on top of commit \`${parent}\`:`,
      `- Make ${numberOf(asks.commits)}, one after the other. Each changes a file.`,
      "- Every commit after that one counts, also one that an earlier turn left. You may write those again, but not that one or any before it.",
      ...(asks.tests.length
        ? [`- The first commit changes a test file: one that matches ${list(asks.tests)}.`]
        : []),
      "- Give each commit a message.",
      "- Leave nothing over: every change is in a commit.",
      "- Add no executable file and no symlink, and do not change a file's mode.",
    ].join("\n"),
  /** The commits when they keep every rule, else the first rule they break. */
  judge: Effect.fnUntraced(
    function* ({ commits, index, files }: Worktree.Snapshot, parent: CommitId) {
      const git = yield* Repository.Repository;
      const { least, most } = asks.commits;
      if (
        commits.length < least ||
        commits.length > most ||
        !Array.isReadonlyArrayNonEmpty(commits)
      )
        return Result.fail("commits" as const);
      const changes = yield* Effect.forEach(commits, ({ id }, at) =>
        git.diff(commits[at - 1]?.id ?? parent, id),
      );
      if (changes.some((change) => change.length === 0)) return Result.fail("commits" as const);
      if (commits.some(({ message }) => message.trim() === ""))
        return Result.fail("message" as const);
      const isTest = ({ path }: { readonly path: string }) =>
        asks.tests.some((pattern) => matchesGlob(path, pattern));
      if (asks.tests.length > 0 && !changes[0]?.some(isTest)) return Result.fail("tests" as const);
      const { tree } = Array.lastNonEmpty(commits);
      if (index !== tree || files !== tree) return Result.fail("left" as const);
      return Result.succeed(commits);
    },
    // A span of a failed read would hold what git said.
    Effect.withTracerEnabled(false),
  ),
});

const Row = Schema.TaggedUnion({
  asked: {
    request: EntryId,
    job: Process.Id,
    /** The step that asked. */
    step: Process.Id,
    /** The whole sender, so the same turn can be asked for again whoever has its name by then. */
    agent: Sender.cases.agent,
    ticket: Program.PositiveInt,
    revision: Program.PositiveInt,
    /** Of the reservation. */
    version: Program.PositiveInt,
    /** Of the paid turn. */
    reference: Schema.NonEmptyString,
    /** The commit this turn's own commits stand on. */
    parent: CommitId,
    /** What the session was asked for with, so that a repeat after a restart asks to be paid for the same. */
    roleBrief: Version,
  },
  /**
   * The project took the ask to be paid for. No prompt is sent before this row: the project takes no report of a turn it does not know, so such a
   * prompt would never end, and the builder's next ones would wait behind it.
   */
  taken: { request: EntryId },
  accepted: { request: EntryId, edit: edit.Edit },
  stuck: { request: EntryId, why: edit.Why },
  verified: { request: EntryId, edit: EntryId },
});
type Row = typeof Row.Type;
type Asked = typeof Row.cases.asked.Type;
type Ended = typeof Row.cases.accepted.Type | typeof Row.cases.stuck.Type;
const decode = Schema.decodeUnknownResult(Row, strict);
const isSame = Schema.toEquivalence(edit.Edit);
/** The requests as they are saved, to hold against the ones this use carries. */
const SentWrite = Schema.TaggedStruct("write", { data: edit.declaration.inputs.write });
const SentFix = Schema.TaggedStruct("fix", { data: edit.declaration.inputs.fix });
const SentAsk = Schema.Union([SentWrite, SentFix]);
const SentCheck = Schema.TaggedStruct("check", { data: verify.declaration.inputs.check });
const readAsk = Schema.decodeUnknownOption(Schema.toCodecJson(SentAsk));
const readCheck = Schema.decodeUnknownOption(Schema.toCodecJson(SentCheck));
const sameAsk = Schema.toEquivalence(SentAsk);
const sentAs = edit.write.input.fields.ask.match({
  write: ({ brief, plan }) => SentWrite.make({ data: { brief, plan } }),
  fix: ({ notes }) => SentFix.make({ data: { notes } }),
});
const sameCheck = Schema.toEquivalence(SentCheck);
/** The answer to a check, as its own process is sent it. It names the use of the tool, and for a no it says nothing of which check that was. */
const readVerified = Schema.decodeUnknownOption(
  Schema.TaggedStruct("@verified", {
    data: Schema.Struct({ token: Schema.Struct({ id: Schema.String }) }),
  }),
);

const WORK = Ref.RefName.make("refs/heads/work");
const stream = (project: Checked["project"]) => "edits/" + project;
/** Every saved edit of a project. */
const saved = (tx: View, project: Checked["project"]) =>
  Result.gen(function* () {
    const asked: Asked[] = [];
    const taken = new Set<string>();
    const ended = new Map<string, Ended>();
    const verified = new Set<string>();
    for (const { body } of yield* entriesOf(tx, stream(project))) {
      const row = yield* Result.mapError(decode(body), unavailable);
      if (Row.guards.asked(row)) asked.push(row);
      else if (Row.guards.taken(row)) taken.add(row.request);
      else if (Row.guards.verified(row)) verified.add(row.request);
      else ended.set(row.request, row);
    }
    return { asked, taken, ended, verified };
  });
/**
 * Every agent that was asked to build in a project, for which ticket, and the tree of each commit its turn made once that was accepted. The
 * commits before those are in the edits of the turns that made them.
 */
export const buildersOf = (tx: View, project: Checked["project"]) =>
  Result.gen(function* () {
    const { asked, ended } = yield* saved(tx, project);
    const requests = new Set<string>(asked.map(({ request }) => request));
    // A stuck one without its request was refused before anyone was asked, so it has no builder.
    if ([...ended.values()].some((end) => Row.guards.accepted(end) && !requests.has(end.request)))
      return yield* Result.fail(unavailable("an edit without its request"));
    return asked.map(({ request, agent, ticket, parent }) => {
      const end = ended.get(request);
      return {
        agent: agent.id,
        ticket,
        trees: end?._tag === "accepted" ? after(end.edit, parent).map(({ tree }) => tree) : [],
      };
    });
  });
/**
 * The turns of the same job that came after this one and may have run. The project took such a turn before its prompt was sent, so a turn with no
 * `taken` row has touched no worktree. Neither has a refused one.
 */
const newerThan = (
  { asked, taken, ended }: Result.Result.Success<ReturnType<typeof saved>>,
  { job, request }: Asked,
) =>
  asked.slice(asked.findIndex((row) => row.request === request) + 1).filter((row) => {
    const end = ended.get(row.request);
    return (
      row.job === job &&
      taken.has(row.request) &&
      !(end && Row.guards.stuck(end) && end.why === "refused")
    );
  });
/** What the rows say of one job. It has one builder at work, so its turns come one after the other. */
const jobIn = (
  { asked, taken, ended }: Result.Result.Success<ReturnType<typeof saved>>,
  job: typeof Process.Id.Type,
) => {
  const all = asked.filter((row) => row.job === job);
  const ends = all.flatMap((row) => {
    const end = ended.get(row.request);
    return end ? [{ ...row, end }] : [];
  });
  return {
    /** How many turns it asked for. */
    count: all.length,
    /** How many of them the project took. Any other one never touched the session it asked for, so that one is still unused. */
    taken: all.filter((row) => taken.has(row.request)).length,
    /** An earlier one that has no end. Nothing else may begin beside it. */
    open: all.find((row) => !ended.has(row.request)),
    /** The words on its ticket that it was last asked to work by. */
    revision: all.at(-1)?.revision,
    /** Its last turn that ran. A refused one was sent no prompt. */
    last: ends.findLast(({ end }) => Row.guards.accepted(end) || end.why !== "refused"),
    /** Its accepted edits, oldest first. */
    edits: ends.flatMap(({ end }) => (Row.guards.accepted(end) ? [end.edit] : [])),
  };
};
type Job = ReturnType<typeof jobIn>;
const lastOf = ({ commits }: edit.Edit) => CommitId.make(Array.lastNonEmpty(commits).commit);
/** The commits of an edit that come after this one: all of them, when it stands before the first. */
const after = ({ commits }: edit.Edit, parent: string | undefined) =>
  commits.slice(commits.findIndex(({ commit }) => commit === parent) + 1);
/** A request has one row of each kind here, so accepted and stuck share theirs. */
const save = <R extends Row>(tx: Transaction, project: Checked["project"], row: R) =>
  Result.map(
    tx.append(
      stream(project),
      child(
        EntryName.make(Row.isAnyOf(["accepted", "stuck"])(row) ? "ended" : row._tag),
        row.request,
      ),
      { type: row._tag, body: Schema.encodeSync(Row)(row) },
    ),
    () => row,
  );

/** What a publish hears of an accepted edit. The program's own words for it say how a commit is written, and leave the tree open. */
const Named = Schema.Struct({
  request: EntryId,
  parent: CommitId,
  commits: Schema.NonEmptyArray(Schema.Struct({ commit: CommitId, tree: TreeId })),
});
/** Says, from the rows here, which accepted edit a sender may publish. A row that does not read is a failure and not a no, since a no is final. */
export const acceptedEdits = AcceptedEdits.of({
  find: (tx, { project, issuer, job, turn, commits }) =>
    Result.gen(function* () {
      const accepted: edit.Edit[] = [];
      const verified = new Set<string>();
      for (const { body } of yield* entriesOf(tx, stream(project))) {
        const row = yield* decode(body);
        if (Row.guards.accepted(row)) accepted.push(row.edit);
        else if (Row.guards.verified(row)) verified.add(row.edit);
      }
      // By its turn, since two turns of a job can leave the very same commits.
      const named = accepted.find((each) => each.job === job && each.turn === turn);
      if (!named || !verified.has(named.request) || !Schema.is(Process.Id)(job))
        return Option.none();
      const { request, ...found } = yield* Schema.decodeUnknownResult(Named)(named);
      const holds = commits.every((id) => found.commits.some(({ commit }) => commit === id));
      // The job in the message is only the sender's word. Where the sender runs is what the project saved.
      return holds && (yield* isWithin(tx, job, issuer))
        ? Option.some({ ...found, edit: request })
        : Option.none();
    }).pipe(Result.mapError((error) => new Errors.HostUnreadable({ cause: Redacted.make(error) }))),
});

type Unfit = Worktree.Refused["reason"] | "late";
/** What each way a worktree is not fit means for an edit. */
const unfit: Record<Unfit, Why> = {
  worktree: "worktree",
  bundle: "worktree",
  parent: "line",
  order: "line",
  mode: "mode",
  path: "path",
  text: "text",
  size: "size",
  late: "size",
};
/** An accepted edit was fit, so any other reason says it changed. */
const unread: ReadonlySet<Unfit> = new Set(["worktree", "bundle", "late"]);

/** Nothing when the turn ended by itself. Then git says how it went, and never the agent. */
const cutBy = (outcome: NonNullable<Outcome>): Why | undefined => {
  if (outcome.how === "stuck") return "cut";
  if (outcome.how === "refused") return "refused";
  return outcome.how === "ended" && outcome.reason === "end_turn" ? undefined : "stopped";
};

/** All the builder is told, in private: the work, what it must leave, and for a fix what to put right. */
const promptOf = (
  { brief, plan }: typeof edit.declaration.inputs.write.Type,
  rules: string,
  { notes, why }: { readonly notes?: string; readonly why?: Why },
) =>
  [
    "# " + brief.title,
    brief.body,
    "## What must be true",
    ...brief.criteria.filter(({ state }) => state === "open").map(({ words }) => "- " + words),
    "## The plan",
    ...[...plan.parts, ...plan.corrections].map(({ text }) => text),
    "## What to leave",
    rules,
    ...(notes === undefined ? [] : ["## What to fix", notes]),
    ...(why ? [`Your last turn was not accepted: ${edit.reasons[why]}.`] : []),
  ].join("\n\n");

/** The project's side of an installed program: what it reads, pays with and answers through. */
interface Desk {
  readonly ledger: Ledger["Service"];
  readonly turns: Pick<ReturnType<PayingHost["turns"]>, "ask">;
  readonly asker: (name: string, version: string) => ReturnType<typeof askers>;
  /** Every check of a process that is there, in the order they were asked, also one that was answered long ago. */
  readonly waiting: Effect.Effect<
    readonly {
      readonly recipient: typeof Process.Id.Type;
      readonly id: typeof Program.DeliveryId.Type;
    }[],
    Effect.Error<ReturnType<ReturnType<typeof acceptedOn>>>
  >;
  /** The uses of the check tool whose answer this step has taken in, in any life. */
  readonly answered: (
    step: typeof Process.Id.Type,
  ) => Effect.Effect<readonly string[], Effect.Error<ReturnType<Ledger["Service"]["transaction"]>>>;
  readonly bind: PayingHost["bind"];
  readonly jobOf: PayingHost["jobOf"];
}
/** What one life of the project knows of the requests to one program. */
interface Life {
  /** The requests with an outcome, told or not, and those that need none. */
  readonly worked: ReadonlySet<string>;
  /** Each request that this life was handed, by its use of the tool. */
  readonly handed: ReadonlyMap<string, string>;
}
interface Installed {
  readonly name: string;
  readonly version: string;
}

/** The work behind both programs, on one desk. It goes on from the saved rows, so a crash costs a second look and no second turn. */
export const editing = Effect.fnUntraced(function* <E>(options: Options<E>) {
  const { project, computer, builders, tickets, target, briefs, rules, limit, tries, pause, poll } =
    options;
  const hosts = yield* Effect.context<
    Repository.Repository | FileSystem.FileSystem | Digest.Digest | BranchHosts
  >();
  const git = Context.get(hosts, Repository.Repository);
  const digest = Context.get(hosts, Digest.Digest);

  return (desk: Desk) => {
    const files = tickets.files({ project, jobOf: desk.jobOf });
    const on = <A, F>(step: (tx: Transaction) => Result.Result<A, F>) =>
      desk.ledger
        .transaction((tx) => ({ found: step(tx) }))
        .pipe(Effect.flatMap(({ found }) => Effect.fromResult(found)));
    const holder = (tx: Transaction, ticket: number) =>
      Result.map(tickets.current(tx, { project, ticket, work: "land" }), Option.getOrUndefined);

    /** What the worktree of a turn holds now, or why it cannot be said. Only a worktree that cannot be read is looked at again. */
    const look = <A>(
      reference: string,
      parent: CommitId,
      judge: (
        bundle: Uint8Array,
      ) => Effect.Effect<
        A,
        Effect.Error<ReturnType<typeof Worktree.check>>,
        Effect.Services<ReturnType<typeof Worktree.check>>
      >,
    ) =>
      Effect.gen(function* () {
        const { folder, scratch, read } = yield* builders.home(yield* builders.origin(reference));
        const bundle = yield* Worktree.take(
          (...args) =>
            Effect.mapError(read(...args), (error) =>
              Schema.is(NoSession)(error) ? error : new Worktree.Refused({ reason: "worktree" }),
            ),
          { folder, scratch, parent, limit },
        );
        return yield* judge(bundle);
      }).pipe(
        Effect.provideContext(hosts),
        Effect.retry({
          times: tries,
          schedule: Schedule.spaced(pause),
          while: (error) =>
            error._tag === "TimedOut" ||
            (error._tag === "WorktreeRefused" && error.reason === "worktree"),
        }),
        Effect.map(Result.succeed),
        Effect.catchTags({
          NoSession: () => Effect.succeed(Result.fail<Unfit>("worktree")),
          TimedOut: () => Effect.succeed(Result.fail<Unfit>("late")),
          WorktreeRefused: ({ reason }) => Effect.succeed(Result.fail<Unfit>(reason)),
        }),
      );

    /** All that the worktree of a turn holds. */
    const contents = (reference: string, parent: CommitId) =>
      look(reference, parent, (bundle) => Worktree.check({ bundle, parent, limit }));
    /** Whether the worktree of a turn still has this commit in its line, whatever stands on it. */
    const stands = (reference: string, parent: CommitId, commit: CommitId) =>
      look(
        reference,
        parent,
        Effect.fnUntraced(function* (bundle) {
          // Our repository has the commits after this, also when one of them is not fit.
          yield* Worktree.check({ bundle, parent, limit }).pipe(
            Effect.catchIf(
              (error) => error._tag === "WorktreeRefused" && !unread.has(error.reason),
              () => Effect.void,
            ),
          );
          const tip = Result.getOrUndefined(Bundle.header(bundle, WORK))?.commit;
          return (
            Schema.is(CommitId)(tip) &&
            (yield* git
              .isAncestor(commit, tip)
              .pipe(Effect.catchTag("NoSuchCommit", () => Effect.succeed(false))))
          );
        }, Effect.withTracerEnabled(false)),
      );

    /** Whether one of these turns had the same worktree as the turn of this reference. */
    const isIn = Effect.fnUntraced(
      function* (reference: string, turns: readonly Asked[]) {
        const homeOf = (turn: string) => Effect.map(builders.origin(turn), Agent.key);
        const home = yield* homeOf(reference);
        for (const turn of turns) if ((yield* homeOf(turn.reference)) === home) return true;
        return false;
      },
      Effect.catchTag("NoSession", () => Effect.succeed(false)),
    );

    /** Keeps the commits in our repository, where the builder cannot write. A ref that a stopped try left is moved. */
    const keep = Effect.fnUntraced(function* (request: EntryId, to: CommitId) {
      const name = yield* digest.digestHex(Digest.sha256, new TextEncoder().encode(request));
      const ref = Ref.RefName.make("refs/kalfa/edits/" + name);
      const from = (yield* git.readRefs(ref)).find((found) => found.name === ref)?.commit;
      if (from !== to) yield* git.moveRef({ ref, from: Option.fromUndefinedOr(from), to });
    }, Effect.withTracerEnabled(false));

    /**
     * The session of the job's last turn, when this one can go on in it: that turn was not cut off, it was this same start of this agent, its
     * home has the commit to stand on, and its connection is there or was opened again.
     */
    const sessionOf = Effect.fnUntraced(
      function* (now: Origin, { last, edits }: Job, parent: CommitId) {
        if (!last || (Row.guards.stuck(last.end) && last.end.why === "cut")) return undefined;
        const before = yield* builders.origin(last.reference);
        const origin = { ...now, work: { ...now.work, job: before.work.job } };
        /** Two builders of one job can each have a session with the same job in its name, so a home goes by its whole name. */
        const isHere = (other: Origin) => Agent.key(other) === Agent.key(origin);
        if (!isHere(before)) return undefined;
        const session = Option.getOrUndefined(yield* files.of(origin));
        if (!session) return undefined;
        const edit = edits.at(-1);
        const hasIt =
          session.commit === parent ||
          (edit && lastOf(edit) === parent && isHere(yield* builders.origin(edit.turn)));
        return hasIt && (yield* builders.resume(last.reference))
          ? { origin, commit: session.commit }
          : undefined;
      },
      Effect.catchTag("NoSession", () => Effect.succeed(undefined)),
    );

    /** Saves what a request asked for. Else it gives the job's open turn, which has to end first, or nothing when it must begin again. */
    const begin = Effect.fnUntraced(function* (
      { id, args, ask }: Write,
      step: typeof Process.Id.Type,
      bound: Request,
    ) {
      const { ticket } = args;
      const held = yield* on((tx) =>
        Result.gen(function* () {
          const slot = yield* holder(tx, ticket);
          if (!slot || !(yield* isWithin(tx, slot.holder, step))) return undefined;
          const { revisions } = yield* history(tx, { project, computer });
          const before = jobIn(yield* saved(tx, project), slot.holder);
          const revision = ask._tag === "write" ? ask.brief.revision : before.revision;
          const brief = revision === undefined ? undefined : revisions.get(ticket)?.get(revision);
          if (!brief?.plan) return undefined;
          // A turn is paid for the words that are on the ticket, and for the plan that was accepted with them.
          const { plan } = brief;
          return ask._tag === "fix" ||
            (Equal.equals(ask.brief, brief) && Equal.equals(ask.plan, plan))
            ? { ...slot, brief, plan, before }
            : undefined;
        }),
      );
      if (!held) return yield* new NoBuilder();
      const { holder: job, version, brief, plan, before } = held;
      // Before the prompt is made. Each one is saved whole, and a request that waits comes here at every look.
      if (before.open) return before.open;
      const { agent, origin } = yield* builders.find(args.by, job);
      const { parent, roleBrief, reference } = yield* Effect.gen(function* () {
        const outermost = yield* desk.jobOf(bound);
        // The one that the job took at its first step, for each turn of it, whatever is built later.
        const { version: roleBrief } = yield* files.brief(outermost, "builder", briefs);
        const edit = ask._tag === "fix" ? before.edits.at(-1) : undefined;
        // One commit for the outermost job, so each edit of it stands on the same one.
        const parent = edit ? lastOf(edit) : yield* files.pin(outermost, target);
        // One that the project took may have left its session closed, so its place is not given again. The name holds the
        // commit too: a write and a fix that start together ask for the same place with other files.
        const { work } = origin;
        const name = before.taken === 0 ? work.job : [work.job, before.taken + 1, parent].join("/");
        const session = (yield* sessionOf(origin, before, parent)) ?? {
          origin: { ...origin, work: { ...work, job: name } },
          commit: parent,
        };
        const text = promptOf(
          { brief, plan },
          (edit ? rules.fix : rules.first).text(parent),
          ask._tag === "fix"
            ? {
                notes: ask.notes,
                ...(before.last && Row.guards.stuck(before.last.end)
                  ? { why: before.last.end.why }
                  : {}),
              }
            : {},
        );
        const { reference } = yield* files.ask(
          bound,
          session.origin,
          { _tag: "prompt", text },
          { commit: session.commit, edits: true, roleBrief },
          builders.issue,
        );
        return { parent, roleBrief, reference };
      }).pipe(
        Effect.provideContext(hosts),
        Effect.provideService(Ledger, desk.ledger),
        Effect.catchTags({
          // The builder may not work here, so no turn of it is asked for.
          NoSession: () => Effect.fail(new NoBuilder()),
          // There is no such commit or branch, or the session stands on another commit. No later look can change that.
          TicketFailure: (error) =>
            error.reason === "unavailable"
              ? Effect.fail(error)
              : // The room hears only that it was not allowed. This may be a fault of the setup, so its kind is told here.
                Effect.andThen(
                  Effect.logWarning("an edit cannot start", error.reason),
                  Effect.fail(new NoBuilder()),
                ),
        }),
      );
      return yield* on((tx) =>
        Result.gen(function* () {
          // Again here, for two that started together. The prompt of this one has no row then, and is never sent.
          const now = jobIn(yield* saved(tx, project), job);
          if (now.open) return now.open;
          // Another one began and ended meanwhile, so the commit to stand on may be an old one.
          if (now.count !== before.count) return undefined;
          return yield* save(
            tx,
            project,
            Row.cases.asked.make({
              request: EntryId.make(id),
              job,
              step,
              agent,
              ticket,
              revision: brief.revision,
              version,
              reference,
              parent,
              roleBrief,
            }),
          );
        }),
      );
    });

    /** Saves how a write ended. The first end stays. */
    const end = (row: Ended) =>
      on((tx) =>
        Result.gen(function* () {
          const prior = (yield* saved(tx, project)).ended.get(row.request);
          return prior ?? (yield* save(tx, project, row));
        }),
      );

    /** Sends the prompt, which a repeat does not do twice, and waits for the turn's end. */
    const run = Effect.fnUntraced(function* ({ reference, agent }: Asked) {
      // Before the prompt is sent: a builder that was stopped has an end, and nothing can be sent to it.
      let outcome = yield* builders.outcome(reference);
      if (!outcome) {
        yield* builders.send(agent.id, reference);
        outcome = yield* builders.outcome(reference);
      }
      while (!outcome) {
        yield* Effect.sleep(poll);
        outcome = yield* builders.outcome(reference);
      }
      return outcome;
    });

    /** Whoever ends a write of a job, one at a time, so two never read its worktree or keep its commits at once. */
    const ending = new Map<string, Semaphore.Semaphore>();
    /** Takes an asked write to its end, from its row alone, for whoever asks. Its prompt is sent only when the project took its ask. */
    const finish = Effect.fnUntraced(
      function* (asked: Asked) {
        const { job, reference, parent, request } = asked;
        const { over, before } = yield* on((tx) =>
          Result.gen(function* () {
            const rows = yield* saved(tx, project);
            // Its process has ended for good, so it never asks again. If the project took the ask after all, that turn has no yes and holds no money.
            const over =
              rows.ended.get(request) ??
              (rows.taken.has(request)
                ? undefined
                : yield* save(tx, project, Row.cases.stuck.make({ request, why: "refused" })));
            // The accepted edit this turn stands on, if it stands on one.
            const before = jobIn(rows, job).edits.find((edit) => lastOf(edit) === parent);
            return { over, before };
          }),
        );
        if (over) return over;
        const stuck = (why: Why) => end(Row.cases.stuck.make({ request, why }));
        return yield* Effect.gen(function* () {
          const cut = cutBy(yield* run(asked));
          if (cut) return yield* stuck(cut);
          const found = yield* contents(reference, parent);
          if (Result.isFailure(found)) return yield* stuck(unfit[found.failure]);
          const judged = yield* (before ? rules.fix : rules.first)
            .judge(found.success, parent)
            .pipe(Effect.provideContext(hosts));
          if (Result.isFailure(judged)) return yield* stuck(judged.failure);
          const commits = Array.map(judged.success, ({ id, tree }) => ({ commit: id, tree }));
          const last = Array.lastNonEmpty(judged.success);
          // Before the row, so no accepted edit is ever one that git may clean away.
          yield* keep(request, last.id);
          const accepted = {
            job,
            turn: reference,
            request,
            // The job's whole line, from its starting commit on.
            parent: before?.parent ?? parent,
            commits: before ? Array.appendAll(before.commits, commits) : commits,
            tree: last.tree,
          };
          return yield* end(Row.cases.accepted.make({ request, edit: accepted }));
        }).pipe(Effect.catchTag("NoSession", () => stuck("worktree")));
      },
      (work, { job }) => {
        const one = ending.get(job) ?? Semaphore.makeUnsafe(1);
        ending.set(job, one);
        return one.withPermit(work);
      },
    );

    /** Lets the job's earlier write come to its end. While its process may still hear of it that is its own work, and after that ours. */
    const wait = Effect.fnUntraced(function* (earlier: Asked, [name, version]: Request) {
      const asker = yield* desk
        .asker(
          name,
          version,
        )(Program.DeliveryId.make(earlier.request))
        .pipe(Effect.provideService(ProcessLedger.Recipient, earlier.step));
      yield* asker._tag === "Gone" ? finish(earlier) : Effect.sleep(poll);
    });

    /** What one request is answered: how its turn ended, as it is saved. A request that has an end already is not worked on again. */
    const write = Effect.fnUntraced(function* (
      input: Write,
      step: typeof Process.Id.Type,
      bound: Request,
    ) {
      const request = EntryId.make(input.id);
      const before = yield* on((tx) => saved(tx, project));
      let asked = before.asked.find((row) => row.request === request);
      const stuck = (why: Why) => end(Row.cases.stuck.make({ request, why }));
      const over =
        before.ended.get(request) ??
        (yield* Effect.gen(function* () {
          while (!asked) {
            const row = yield* begin(input, step, bound);
            if (row?.request === request) asked = row;
            else if (row) yield* wait(row, bound);
          }
          // The same ask again changes nothing and is never refused. Nobody looks the builder up here: its turn may be paid for already.
          yield* desk.turns.ask(bound, {
            reference: asked.reference,
            agent: asked.agent,
            ...turnFor(asked, { work: "land", version: asked.version }, asked.roleBrief),
          });
          yield* on((tx) => save(tx, project, Row.cases.taken.make({ request })));
          return yield* finish(asked);
        }).pipe(
          Effect.catchTags({
            NoBuilder: () => stuck("refused"),
            NoRoleBrief: ({ role }) => stuck(noBrief(role)),
            TurnRefused: (error) =>
              error.reason === "unavailable" ? Effect.fail(error) : stuck("refused"),
          }),
        ));
      return Row.guards.accepted(over)
        ? ({
            _tag: "edited",
            edit: over.edit,
            made: after(over.edit, asked?.parent).length,
          } as const)
        : ({ _tag: "stuck", why: over.why } as const);
    });

    /** Why the edit is not verified, or nothing once its check is saved. No row is written for a no: the next request looks again. */
    const check = Effect.fnUntraced(function* (
      { id, edit: claimed }: Check,
      step: typeof Process.Id.Type,
    ) {
      const request = EntryId.make(id);
      /** The saved row of this edit while its ticket stands as it was, else what is wrong with it. */
      const standing = (tx: Transaction) =>
        Result.gen(function* () {
          const { asked, ended, verified } = yield* saved(tx, project);
          if (verified.has(request)) return "verified" as const;
          const row = asked.find((other) => other.request === claimed.request);
          const end = ended.get(claimed.request);
          if (
            !row ||
            end?._tag !== "accepted" ||
            !isSame(end.edit, claimed) ||
            !(yield* isWithin(tx, row.job, step))
          )
            return "other" as const;
          const slot = yield* holder(tx, row.ticket);
          const { tickets: briefs, revisions } = yield* history(tx, { project, computer });
          const today = briefs.get(row.ticket)?.brief;
          const then = revisions.get(row.ticket)?.get(row.revision);
          return slot?.holder === row.job &&
            slot.version === row.version &&
            today &&
            then &&
            sameBrief(then, today)
            ? row
            : ("moved" as const);
        });
      const found = yield* on(standing);
      if (found === "verified") return undefined;
      if (found === "other" || found === "moved") return found;
      const { reference, parent } = found;
      const now = yield* contents(reference, parent);
      if (Result.isFailure(now) && unread.has(now.failure)) return "worktree";
      // The worktree is looked at from the commit its turn stood on. The ones before that are held by the row.
      const own = after(claimed, parent);
      const isInLine =
        Result.isSuccess(now) &&
        own.every(({ commit }, at) => now.success.commits[at]?.id === commit);
      const isSameStill =
        isInLine &&
        now.success.index === claimed.tree &&
        now.success.files === claimed.tree &&
        now.success.commits.length === own.length;
      if (!isSameStill) {
        // The rows are read after the look, so a turn whose work it saw is there. What such a turn left is judged at its own end and its own
        // check. Here only the commits of this edit must still start the line.
        const newer = newerThan(yield* on((tx) => saved(tx, project)), found);
        if (!(yield* isIn(reference, newer))) return "changed";
        if (Result.isSuccess(now)) {
          if (!isInLine) return "changed";
        } else {
          const line = yield* stands(reference, parent, lastOf(claimed));
          if (Result.isFailure(line)) return unread.has(line.failure) ? "worktree" : "changed";
          if (!line.success) return "changed";
        }
      }
      // The look takes time, and the ticket can change meanwhile. So the row is saved only with the ticket as it is then.
      return yield* on((tx) =>
        Result.gen(function* () {
          const still = yield* standing(tx);
          if (still === "verified") return undefined;
          if (still === "other" || still === "moved") return still;
          yield* save(tx, project, Row.cases.verified.make({ request, edit: still.request }));
          return undefined;
        }),
      );
    });

    /**
     * Waits until each earlier check of the same step is worked out: verified late, an edit would have been pushed with the next one already. The
     * order is the one the project saved, since a new life can hand the checks over in another.
     *
     * This life is handed each open check, and never one that was answered in an earlier life. No row names those, but their answers are there. So
     * once there is an answer from an earlier life for each check that this life was not handed, none of them is still to come.
     */
    const inOrder = Effect.fnUntraced(function* (
      id: Check["id"],
      step: typeof Process.Id.Type,
      { worked, handed }: Life,
    ) {
      const isHere = (other: string) => [...handed.values()].includes(other);
      for (;;) {
        const own = (yield* desk.waiting).filter(({ recipient }) => recipient === step);
        const at = own.findIndex((other) => other.id === id);
        const before = own.slice(0, Math.max(0, at));
        const isOpen = () => before.some((other) => isHere(other.id) && !worked.has(other.id));
        // The rows say nothing new while this life still works on an earlier one, so they are not read again until it is done.
        if (isOpen()) {
          while (isOpen()) yield* Effect.sleep(poll);
          continue;
        }
        if (before.every((other) => isHere(other.id))) return;
        const missing = own.filter((other) => !isHere(other.id));
        const answers = (yield* desk.answered(step)).filter((use) => !handed.has(use));
        if (missing.length <= answers.length) return;
        yield* Effect.sleep(poll);
      }
    });

    /** Works one program's requests to their answers, each on a fiber of its own. */
    const serve = <I extends Write | Check, F extends { readonly _tag: string }>(
      { name, version }: Installed,
      isSent: (message: Schema.Json, input: I) => boolean,
      work: (
        input: I,
        step: typeof Process.Id.Type,
        bound: Request,
        life: Life,
      ) => Effect.Effect<unknown, F>,
    ) =>
      Effect.gen(function* () {
        const scope = yield* Effect.scope;
        const waiting = new Set<string>();
        const worked = new Set<string>();
        const handed = new Map<string, string>();
        const read = desk.asker(name, version);
        return Effect.fnUntraced(function* (input: I) {
          const { id, token } = input;
          if (waiting.has(token.id)) return;
          waiting.add(token.id);
          handed.set(token.id, id);
          let reply: Schema.Json | undefined;
          /** Whether the request is over. False means look again. */
          const once = Effect.gen(function* () {
            const asker = yield* read(id);
            const step = yield* ProcessLedger.Recipient;
            if (asker._tag === "Gone" || !step) {
              yield* Effect.logWarning("an edit stops, its process has ended or changed");
              return true;
            }
            if (asker._tag === "Held") return false;
            if (!isSent(asker.message, input)) {
              yield* Effect.logWarning("an edit stops, it is not the saved request");
              return true;
            }
            const bound: Request = [name, version, id, asker.message];
            // The work goes to its end, whoever may hear of it.
            reply ??= yield* Effect.flatMap(
              work(input, step, bound, { worked, handed }),
              Schema.decodeUnknownEffect(Schema.Json),
            );
            worked.add(id);
            if (asker._tag === "Lost") return false;
            const original = yield* desk.bind(...bound);
            return yield* original.answer(token.id, reply);
          });
          yield* once.pipe(
            Effect.catch((error) =>
              Effect.logWarning("edit pending", error._tag).pipe(
                // The saved request holds other content than this one. No later look can change that.
                Effect.as(Schema.is(SendFailed)(error) && error.reason === "invalid"),
                Effect.tap((over) => (over ? Effect.void : Effect.sleep(pause))),
              ),
            ),
            // A defect, such as a row that does not read, must not end the work without a word.
            Effect.catchDefect(() =>
              Effect.logWarning("edit pending", "defect").pipe(
                Effect.andThen(Effect.sleep(pause)),
                Effect.as(false),
              ),
            ),
            Effect.repeat({ while: (over) => !over, schedule: Schedule.spaced(poll) }),
            Effect.ensuring(
              Effect.sync(() => {
                waiting.delete(token.id);
                worked.add(id);
              }),
            ),
            Effect.forkIn(scope),
          );
        });
      });

    return Effect.fnUntraced(function* (programs: Record<"edit" | "verify", Installed>) {
      const writing = yield* serve<Write, Effect.Error<ReturnType<typeof write>>>(
        programs.edit,
        (message, { ask }) => Option.exists(readAsk(message), (sent) => sameAsk(sent, sentAs(ask))),
        (input, step, bound) =>
          Effect.map(write(input, step, bound), (outcome) => ({
            _tag: "@edited",
            data: Tool.succeed(input.token, outcome),
          })),
      );
      const checking = yield* serve<Check, Effect.Error<ReturnType<typeof check | typeof inOrder>>>(
        programs.verify,
        (message, { edit }) =>
          Option.exists(readCheck(message), (sent) =>
            sameCheck(sent, { _tag: "check", data: { edit } }),
          ),
        (input, step, _, life) =>
          Effect.map(Effect.andThen(inOrder(input.id, step, life), check(input, step)), (why) => ({
            _tag: "@verified",
            data: Tool.succeed(
              input.token,
              why
                ? { _tag: "failed", why }
                : { _tag: "verified", edit: input.edit, check: input.id },
            ),
          })),
      );
      return Context.make(edit.Write, { contract: edit.write, call: writing }).pipe(
        Context.add(verify.Check, { contract: verify.check, call: checking }),
      );
    });
  };
});

/** What the project saved of the checks that its `verify` processes got, and of the answers that they took in. */
export const checksOn = (
  ledger: Ledger["Service"],
  checking: Parameters<typeof acceptedOn>[1],
): Pick<Desk, "waiting" | "answered"> => ({
  waiting: acceptedOn(ledger, checking)((message) => Option.isSome(readCheck(message))),
  answered: (step) =>
    ledger
      .transaction((tx) => ({
        // What a transaction gives may not be an Effect itself.
        journal: sentTo(tx, checking).sent.find(({ to }) => to.id === step)?.to.journal,
      }))
      .pipe(
        Effect.flatMap(({ journal }) => journal ?? Effect.succeedNone),
        Effect.map(
          Option.match({
            onNone: () => [],
            // The journal lists an answer as the step that took it in, and not among the inputs.
            onSome: ({ turns }) =>
              turns.flatMap(({ answer }) =>
                Option.toArray(
                  Option.map(readVerified(answer.cmd.message), ({ data }) => data.token.id),
                ),
              ),
          }),
        ),
      ),
});

/** Runs both programs on this app's builders and its own Git. */
export const installEdits = Effect.fn("fabrikalfa.edits.install")(function* <E>(
  pack: Effect.Success<ReturnType<typeof buildPacks>>,
  { hosts, ...options }: Omit<Options<E>, "project" | "computer"> & { readonly hosts: TurnHosts },
) {
  const load = Effect.fnUntraced(function* (name: string) {
    const selected = yield* pack.inspect("/packs/fabrika/work", name);
    return { place: selected.read, loaded: yield* pack.resolve(selected) };
  });
  const { place, loaded: writing } = yield* load("edit");
  const { loaded: checking } = yield* load("verify");
  if (!Pack.matches(writing, edit) || !Pack.matches(checking, verify))
    return yield* new PackRefused({ reason: "mismatch" });
  const { project, computer } = place;
  const work = yield* editing({ ...options, project, computer });
  return {
    programs: [writing, checking] as const,
    services: (host: PayingHost) =>
      work({
        ledger: host.ledger,
        turns: host.turns(hosts),
        asker: (name, version) =>
          askers(host.ledger, { project, place: computer }, { name, version }),
        ...checksOn(host.ledger, checking),
        bind: host.bind,
        jobOf: host.jobOf,
      })({ edit: writing, verify: checking }),
  };
});
