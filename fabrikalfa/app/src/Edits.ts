/** Answers `edit` and `verify`: a builder's paid turn, the exact commits it left, and whether its worktree is still the same. */
import { matchesGlob } from "node:path";

import { NoSession } from "@kalfa/agents";
import { type AgentsRefused, type AgentsUnavailable } from "@kalfa/agents/ledger";
import type { make as makeMac } from "@kalfa/agents/mac";
import { Setting } from "@kalfa/config";
import * as edit from "@kalfa/fabrika/work/edit";
import * as verify from "@kalfa/fabrika/work/verify";
import { CommitId } from "@kalfa/git/CommitId";
import * as Ref from "@kalfa/git/Ref";
import * as Repository from "@kalfa/git/Repository";
import * as Worktree from "@kalfa/git/Worktree";
import { AgentId, type Sender } from "@kalfa/identity";
import { child, EntryId, EntryName, Ledger, type Transaction } from "@kalfa/ledger";
import { askers, BranchHosts, Pack, PackRefused, SendFailed, type TurnHosts } from "@kalfa/os";
import type { PayingHost } from "@kalfa/os/node";
import { Process, Program, Tool } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Array, Context, Duration, Effect, Option, Result, Schedule, Schema, Stream } from "effect";
import * as Digest from "effect/crypto/Digest";
import * as FileSystem from "effect/FileSystem";

import { turnFor } from "./AgentTurns.ts";
import type { buildPacks } from "./Packs.ts";
import { sameBrief } from "./Plans.ts";
import { isWithin } from "./Reservations.ts";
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
      "The files that count as tests. The first of a builder's two commits must change one. An empty list turns that check off.",
    ),
  ),
  read: Setting.make("edit.commits.read", Count).pipe(
    Setting.withDefault(100),
    Setting.withDescription(
      "The most commits of a builder's worktree that are read and counted. An edit with more is too large to read.",
    ),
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

/** Where a builder's session works: its folder, a folder for scratch files, and a way to run a program there. */
export interface Home<E> {
  readonly folder: string;
  readonly scratch: string;
  readonly read: Worktree.Read<E>;
}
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
  readonly rules: ReturnType<typeof rulesOf>;
  /** The values of `EditSettings`, but the tests, which are in the rules. */
  readonly limit: Worktree.Limit & { readonly commits: number };
  readonly tries: number;
  readonly pause: Duration.Duration;
  readonly poll: Duration.Duration;
}

const list = (words: readonly string[]) => words.map((word) => "`" + word + "`").join(" or ");
/**
 * What a builder must leave, as one value: the turn's text is printed from it, and the same value judges the commits. `tests` are patterns of
 * test files. With none, the first commit may change any file. While there are some, a ticket about words alone cannot pass.
 */
export const rulesOf = (asks: { readonly commits: number; readonly tests: readonly string[] }) => ({
  text: [
    "Leave your work as commits on the branch you start on:",
    `- Make exactly ${asks.commits} commit${asks.commits === 1 ? "" : "s"}, one after the other. Each changes a file.`,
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
      if (commits.length !== asks.commits || !Array.isReadonlyArrayNonEmpty(commits))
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
    agent: AgentId,
    ticket: Program.PositiveInt,
    revision: Program.PositiveInt,
    /** Of the reservation. */
    version: Program.PositiveInt,
    /** Of the paid turn. */
    reference: Schema.NonEmptyString,
    parent: CommitId,
  },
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
const SentCheck = Schema.TaggedStruct("check", { data: verify.declaration.inputs.check });
const readWrite = Schema.decodeUnknownOption(Schema.toCodecJson(SentWrite));
const readCheck = Schema.decodeUnknownOption(Schema.toCodecJson(SentCheck));
const sameWrite = Schema.toEquivalence(SentWrite);
const sameCheck = Schema.toEquivalence(SentCheck);

const stream = (project: Checked["project"]) => "edits/" + project;
/** Every saved edit of a project. */
const saved = (tx: View, project: Checked["project"]) =>
  Result.gen(function* () {
    const asked: Asked[] = [];
    const ended = new Map<string, Ended>();
    const verified = new Set<string>();
    for (const { body } of yield* entriesOf(tx, stream(project))) {
      const row = yield* Result.mapError(decode(body), unavailable);
      if (Row.guards.asked(row)) asked.push(row);
      else if (Row.guards.verified(row)) verified.add(row.request);
      else ended.set(row.request, row);
    }
    return { asked, ended, verified };
  });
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

/** All the builder is told, in private: the work, and what it must leave. */
const promptOf = ({ brief, plan }: Write, rules: string) =>
  [
    "# " + brief.title,
    brief.body,
    "## What must be true",
    ...brief.criteria.filter(({ state }) => state === "open").map(({ words }) => "- " + words),
    "## The plan",
    ...[...plan.parts, ...plan.corrections].map(({ text }) => text),
    "## What to leave",
    rules,
  ].join("\n\n");

/** The project's side of an installed program: what it reads, pays with and answers through. */
interface Desk {
  readonly ledger: Ledger["Service"];
  readonly turns: Pick<ReturnType<PayingHost["turns"]>, "ask" | "status">;
  readonly asker: (name: string, version: string) => ReturnType<typeof askers>;
  readonly bind: PayingHost["bind"];
  readonly jobOf: PayingHost["jobOf"];
}
interface Installed {
  readonly name: string;
  readonly version: string;
}

/** The work behind both programs, on one desk. It goes on from the saved rows, so a crash costs a second look and no second turn. */
export const editing = Effect.fnUntraced(function* <E>(options: Options<E>) {
  const { project, computer, builders, tickets, target, rules, limit, tries, pause, poll } =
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
    const look = (reference: string, parent: CommitId) =>
      Effect.gen(function* () {
        const { folder, scratch, read } = yield* builders.home(yield* builders.origin(reference));
        const bundle = yield* Worktree.take(
          (...args) =>
            Effect.mapError(read(...args), (error) =>
              Schema.is(NoSession)(error) ? error : new Worktree.Refused({ reason: "worktree" }),
            ),
          { folder, scratch, parent, limit },
        );
        return yield* Worktree.check({ bundle, parent, limit });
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

    /** Keeps the commits in our repository, where the builder cannot write. A ref that a stopped try left is moved. */
    const keep = Effect.fnUntraced(function* (request: EntryId, to: CommitId) {
      const name = yield* digest.digestHex(Digest.sha256, new TextEncoder().encode(request));
      const ref = Ref.RefName.make("refs/kalfa/edits/" + name);
      const from = (yield* git.readRefs(ref)).find((found) => found.name === ref)?.commit;
      if (from !== to) yield* git.moveRef({ ref, from: Option.fromUndefinedOr(from), to });
    }, Effect.withTracerEnabled(false));

    const begin = Effect.fnUntraced(function* (
      input: Write,
      step: typeof Process.Id.Type,
      bound: Request,
    ) {
      const { args, brief } = input;
      const { ticket } = args;
      const held = yield* on((tx) =>
        Result.gen(function* () {
          const slot = yield* holder(tx, ticket);
          return slot && brief.ticket === ticket && (yield* isWithin(tx, slot.holder, step))
            ? slot
            : undefined;
        }),
      );
      if (!held) return yield* new NoBuilder();
      const { holder: job, version } = held;
      const { agent, origin } = yield* builders.find(args.by, job);
      const text = promptOf(input, rules.text);
      const { parent, reference } = yield* Effect.gen(function* () {
        // One commit for the outermost job, so every edit of it stands on the same one.
        const parent = yield* files.pin(yield* desk.jobOf(bound), target);
        const { reference } = yield* files.ask(
          bound,
          origin,
          { _tag: "prompt", text },
          { commit: parent, edits: true },
          builders.issue,
        );
        return { parent, reference };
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
          const row = Row.cases.asked.make({
            request: EntryId.make(input.id),
            job,
            step,
            agent: agent.id,
            ticket,
            revision: brief.revision,
            version,
            reference,
            parent,
          });
          yield* save(tx, project, row);
          return row;
        }),
      );
    });

    /** Asks to be paid for, sends the prompt and waits for the turn's end. All but the wait take a repeat as the same one. */
    const run = Effect.fnUntraced(function* (
      { args, brief }: Write,
      { reference, job, agent, version }: Asked,
      request: Request,
    ) {
      if ((yield* desk.turns.status(reference)) === undefined) {
        const found = yield* builders.find(args.by, job);
        if (found.agent.id !== agent) return yield* new NoBuilder();
        yield* desk.turns.ask(request, {
          reference,
          agent: found.agent,
          ...turnFor(brief, { work: "land", version }),
        });
      }
      // Before the prompt is sent: a builder that was stopped has an end, and nothing can be sent to it.
      let outcome = yield* builders.outcome(reference);
      if (!outcome) {
        yield* builders.send(agent, reference);
        outcome = yield* builders.outcome(reference);
      }
      while (!outcome) {
        yield* Effect.sleep(poll);
        outcome = yield* builders.outcome(reference);
      }
      return outcome;
    });

    /** The end of one write, saved. A request that has one already is not worked on again. */
    const write = Effect.fnUntraced(function* (
      input: Write,
      step: typeof Process.Id.Type,
      bound: Request,
    ) {
      const request = EntryId.make(input.id);
      const before = yield* on((tx) => saved(tx, project));
      const prior = before.ended.get(request);
      if (prior) return prior;
      const end = <R extends Ended>(row: R) => on((tx) => save(tx, project, row));
      const stuck = (why: Why) => end(Row.cases.stuck.make({ request, why }));
      return yield* Effect.gen(function* () {
        const asked =
          before.asked.find((row) => row.request === request) ?? (yield* begin(input, step, bound));
        const { job, reference, parent } = asked;
        const cut = cutBy(yield* run(input, asked, bound));
        if (cut) return yield* stuck(cut);
        const found = yield* look(reference, parent);
        if (Result.isFailure(found)) return yield* stuck(unfit[found.failure]);
        const judged = yield* rules.judge(found.success, parent).pipe(Effect.provideContext(hosts));
        if (Result.isFailure(judged)) return yield* stuck(judged.failure);
        const commits = Array.map(judged.success, ({ id, tree }) => ({ commit: id, tree }));
        const last = Array.lastNonEmpty(judged.success);
        // Before the row, so no accepted edit is ever one that git may clean away.
        yield* keep(request, last.id);
        const accepted = { job, turn: reference, request, parent, commits, tree: last.tree };
        return yield* end(Row.cases.accepted.make({ request, edit: accepted }));
      }).pipe(
        Effect.catchTags({
          NoBuilder: () => stuck("refused"),
          NoSession: () => stuck("worktree"),
          TurnRefused: (error) =>
            error.reason === "unavailable" ? Effect.fail(error) : stuck("refused"),
        }),
      );
    });

    /** Why the edit is not verified, or nothing once its check is saved. No row is written for a no: the next request looks again. */
    const check = Effect.fnUntraced(function* (
      { id, edit: claimed }: Check,
      step: typeof Process.Id.Type,
    ) {
      const request = EntryId.make(id);
      const found = yield* on((tx) =>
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
        }),
      );
      if (found === "verified") return undefined;
      if (found === "other" || found === "moved") return found;
      const now = yield* look(found.reference, found.parent);
      if (Result.isFailure(now)) return unread.has(now.failure) ? "worktree" : "changed";
      const { commits, index, files } = now.success;
      if (
        index !== claimed.tree ||
        files !== claimed.tree ||
        commits.length !== claimed.commits.length ||
        claimed.commits.some(({ commit }, at) => commits[at]?.id !== commit)
      )
        return "changed";
      yield* on((tx) =>
        save(tx, project, Row.cases.verified.make({ request, edit: found.request })),
      );
      return undefined;
    });

    /** Works one program's requests to their answers, each on a fiber of its own. */
    const serve = <I extends Write | Check, F extends { readonly _tag: string }>(
      { name, version }: Installed,
      isSent: (message: Schema.Json, input: I) => boolean,
      work: (input: I, step: typeof Process.Id.Type, bound: Request) => Effect.Effect<unknown, F>,
    ) =>
      Effect.gen(function* () {
        const scope = yield* Effect.scope;
        const waiting = new Set<string>();
        const read = desk.asker(name, version);
        return Effect.fnUntraced(function* (input: I) {
          const { id, token } = input;
          if (waiting.has(token.id)) return;
          waiting.add(token.id);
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
              work(input, step, bound),
              Schema.decodeUnknownEffect(Schema.Json),
            );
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
            Effect.ensuring(Effect.sync(() => waiting.delete(token.id))),
            Effect.forkIn(scope),
          );
        });
      });

    return Effect.fnUntraced(function* (programs: Record<"edit" | "verify", Installed>) {
      const writing = yield* serve<Write, Effect.Error<ReturnType<typeof write>>>(
        programs.edit,
        (message, { brief, plan }) =>
          Option.exists(readWrite(message), (sent) =>
            sameWrite(sent, { _tag: "write", data: { brief, plan } }),
          ),
        (input, step, bound) =>
          Effect.map(write(input, step, bound), (end) => ({
            _tag: "@edited",
            data: Tool.succeed(
              input.token,
              end._tag === "accepted"
                ? { _tag: "edited", edit: end.edit }
                : { _tag: "stuck", why: end.why },
            ),
          })),
      );
      const checking = yield* serve<Check, Effect.Error<ReturnType<typeof check>>>(
        programs.verify,
        (message, { edit }) =>
          Option.exists(readCheck(message), (sent) =>
            sameCheck(sent, { _tag: "check", data: { edit } }),
          ),
        (input, step) =>
          Effect.map(check(input, step), (why) => ({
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
        bind: host.bind,
        jobOf: host.jobOf,
      })({ edit: writing, verify: checking }),
  };
});

/** Who the builder's commits are by, the same for each. It names no person and no agent. */
const identity = new TextEncoder().encode("[user]\n\tname = kalfa\n\temail = kalfa@localhost\n");
const small = { bytes: 1000, time: Duration.seconds(10) };

/**
 * Fills a session's folder with the commit that session was asked for with, before any agent runs there, whatever its role. Each step can
 * run again on what a stopped one left. A fault of our own side is a defect, so the turn waits and its asker is not told.
 */
export const filling = Effect.fnUntraced(function* <O>(
  files: Pick<Files, "of">,
  /** Our repository, and a way to run a program beside it. */
  ours: { readonly store: string; readonly read: Worktree.Read<O> },
  limit: Worktree.Limit,
) {
  const context = yield* Effect.context<Ledger | Digest.Digest>();
  return <E>(origin: Origin, { folder, read }: Pick<Home<E>, "folder" | "read">) =>
    Effect.gen(function* () {
      const session = yield* files.of(origin).pipe(Effect.orDie, Effect.provideContext(context));
      if (Option.isNone(session)) return yield* new NoSession();
      const { commit } = session.value;
      const seed = yield* Worktree.seed(ours.read, { store: ours.store, commit, limit }).pipe(
        Effect.orDie,
      );
      // Written whole: a stopped `git config` leaves a lock that fails each later one.
      yield* read(["/bin/sh", "-c", 'cat >"$HOME/.gitconfig"'], small, Stream.make(identity));
      yield* read(["/bin/mkdir", "-p", `${folder}/.git/objects`], small);
      yield* Worktree.open(read, { folder, commit, seed, limit });
    });
});
