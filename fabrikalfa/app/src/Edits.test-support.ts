// What the laws of `edit` and `verify` share: tickets and jobs on a Ledger in memory, a repository in memory, and a scripted computer that pays,
// which keeps its own book. All of it outlives the installed service, which a law stops at a chosen call and starts again.
import { inspect } from "node:util";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { NoSession } from "@kalfa/agents";
import { AgentsUnavailable } from "@kalfa/agents/ledger";
import * as Agent from "@kalfa/agents/program";
import { Errors } from "@kalfa/codehost";
import * as edit from "@kalfa/fabrika/work/edit";
import * as verify from "@kalfa/fabrika/work/verify";
import * as Commit from "@kalfa/git/Commit";
import type { CommitId } from "@kalfa/git/CommitId";
import * as Git from "@kalfa/git/memory";
import * as Ref from "@kalfa/git/Ref";
import * as Repository from "@kalfa/git/Repository";
import * as Tree from "@kalfa/git/Tree";
import { AgentId, Sender } from "@kalfa/identity";
import { EntryId, Ledger, RemoteLedger, Revision, StorageFailed } from "@kalfa/ledger";
import { Asker, BranchHosts, TurnRefused } from "@kalfa/os";
import { Journal, Process, Program } from "@kalfa/program";
import { InboxLedger, JournalLedger, ProcessLedger } from "@kalfa/program/ledger";
import {
  Array,
  Context,
  Deferred,
  Duration,
  Effect,
  Equal,
  Layer,
  Logger,
  Option,
  Redacted,
  References,
  Result,
  Schema,
  Semaphore,
  Stream,
  Tracer,
} from "effect";
import * as FileSystem from "effect/FileSystem";

import { gitSettings } from "./Changes.test-support.ts";
import { type Builders, checksOn, editing, NoBuilder, rulesOf } from "./Edits.ts";
import { briefs } from "./RoleBriefs.test-support.ts";
import { target } from "./SessionFiles.test-support.ts";
import { agent, key, project, request } from "./Tracker.test-support.ts";
import type { tracker } from "./Tracker.ts";
import { fact, operations, setup, startJob } from "./Work.test-support.ts";

type Origin = Parameters<Builders<never>["issue"]>[0];
type Outcome = Effect.Success<ReturnType<Builders<never>["outcome"]>>;
type Changes = Readonly<Record<string, string | null>>;
export const TESTS = ["**/*.test.*", "**/*.test-support.*"];
export const args = { ticket: 1, by: { name: "worker" } };

/** What a builder leaves in its worktree. `on` puts a commit on another one than the last. */
export interface Left {
  readonly commits: readonly {
    readonly message: string;
    readonly changes: Changes;
    readonly on?: "parent" | "both";
  }[];
  /** Staged, and in no commit. */
  readonly index?: Changes;
  /** On disk beside what is staged. */
  readonly files?: Changes;
  /** Where the builder starts from: what the turn before left, or another commit its worktree knows. The commit it was filled with if none. */
  readonly from?: "here" | string;
}
/** The two commits an edit must be. */
export const good: Left = {
  commits: [
    { message: "laws\n", changes: { "src/tea.test.ts": "red" } },
    { message: "tea\n", changes: { "src/tea.ts": "green", "src/old.ts": null } },
  ],
};
/** How one read in the session's home goes, when it does not print what the worktree holds. */
export type Hitch =
  | "container"
  | "gone"
  | "worktree"
  | "size"
  | "late"
  | "ours"
  | "bundle"
  | "unknown"
  | keyof typeof UNCARRIED;
/** What our own Git says of a commit whose files no edit can carry. The files in memory are all plain text. */
const UNCARRIED = {
  mode: new Repository.NotAFile({
    path: Schema.decodeUnknownSync(Tree.Path)("src/tea.ts"),
    holds: "submodule",
  }),
  path: new Repository.NotAFile({
    path: Schema.decodeUnknownSync(Tree.Path)("src"),
    holds: "folder",
  }),
  text: new Repository.NotUtf8({ path: Schema.decodeUnknownSync(Tree.Path)("src/tea.ts") }),
};

/** A word that stands for all that is private. */
export const MARK = "private-7f3a";
const who = new Commit.Signature({
  name: "kalfa",
  email: "kalfa@localhost",
  at: { seconds: 1_700_000_000, offset: "+0000" },
});
const encoder = new TextEncoder();
const path = Schema.decodeUnknownSync(Tree.Path);
const WORK = Ref.RefName.make("refs/heads/work");
const toJson = {
  write: Schema.encodeSync(
    Schema.toCodecJson(Schema.TaggedStruct("write", { data: edit.declaration.inputs.write })),
  ),
  fix: Schema.encodeSync(
    Schema.toCodecJson(Schema.TaggedStruct("fix", { data: edit.declaration.inputs.fix })),
  ),
  check: Schema.encodeSync(
    Schema.toCodecJson(Schema.TaggedStruct("check", { data: verify.declaration.inputs.check })),
  ),
};
const tokenOf = {
  write: Schema.decodeUnknownSync(edit.edited.token),
  fix: Schema.decodeUnknownSync(edit.edited.token),
  check: Schema.decodeUnknownSync(verify.verified.token),
};
/** The answer as the program takes it in. */
const readAnswer = Schema.decodeUnknownSync(
  Schema.Struct({
    _tag: Schema.String,
    data: Schema.Struct({ result: Schema.Struct({ value: Schema.Json }) }),
  }),
);

/** The real program of a check, at the name and version that every stand-in process of it has. */
const verifying = "/packs/fabrika/work/verify";
const checking = {
  name: verifying,
  version: "v",
  program: Result.getOrThrow(
    Program.bind(
      { declaration: verify.declaration, implementation: verify.implementation },
      { name: verifying },
    ),
  ),
};

/**
 * Runs a read of the ledger again only once a stream that it looked at has a new row. Until then it can only say the same, so it says that. The
 * streams are the ones the read itself asked for, so none is left out.
 */
const unlessSame = <A, E>(
  ledger: Ledger["Service"],
  read: (ledger: Ledger["Service"]) => Effect.Effect<A, E>,
) => {
  let last: { readonly heads: ReadonlyMap<string, number>; readonly answer: A } | undefined;
  return Effect.gen(function* () {
    const before = last;
    if (
      before &&
      (yield* Effect.orDie(
        ledger.transaction((tx) =>
          [...before.heads].every(([stream, head]) => tx.head(stream).revision === head),
        ),
      ))
    )
      return before.answer;
    const heads = new Map<string, number>();
    const answer = yield* read({
      ...ledger,
      transaction: (step) =>
        ledger.transaction((tx, prefix) => {
          const seen = <R>(stream: string, found: R) => {
            if (!heads.has(stream)) heads.set(stream, tx.head(stream).revision);
            return found;
          };
          return step(
            {
              ...tx,
              get: (stream, id) => seen(stream, tx.get(stream, id)),
              read: (stream, from) => seen(stream, tx.read(stream, from)),
              head: (stream) => seen(stream, tx.head(stream)),
            },
            prefix,
          );
        }),
    });
    last = { heads, answer };
    return answer;
  });
};

/** The container's own no, which no law may tell from another fault there. */
export class Closed extends Schema.TaggedError<Closed>()("Closed", {}) {}

/** Runs this, and gives as text every span and every log line it made, at each level. */
export const overheard = Effect.fnUntraced(function* <A, E, R>(run: Effect.Effect<A, E, R>) {
  const spans: Tracer.NativeSpan[] = [];
  const lines: unknown[] = [];
  const tracer = Tracer.make({
    span: (options) => {
      const span = new Tracer.NativeSpan(options);
      spans.push(span);
      return span;
    },
  });
  const logger = Logger.make(({ message, cause }) => {
    lines.push([message, cause]);
  });
  const answer = yield* run.pipe(
    Effect.withTracer(tracer),
    Effect.provide(Logger.layer([logger])),
    Effect.provideService(References.MinimumLogLevel, "All"),
  );
  const heard = [
    ...spans.map(({ name, attributes, events, status }) => ({
      name,
      attributes: [...attributes],
      events,
      // An exporter sends the failure of a span, and never what it answered.
      failure: status._tag === "Ended" && status.exit._tag === "Failure" && status.exit.cause,
    })),
    ...lines,
  ].map((each) => inspect(each, { depth: Infinity }));
  return { answer, spans: spans.map(({ name }) => name), lines, heard };
});

/** Git and folders of a real computer, in the place of the ones in memory. */
export interface Real {
  readonly base: CommitId;
  /** Another commit of ours, which no job starts from. */
  readonly elsewhere: CommitId;
  readonly git: Repository.Repository["Service"];
  readonly disk: FileSystem.FileSystem;
  /** Opens a session before its first turn, each read of it through `port`. */
  readonly open: (
    origin: Origin,
    files: Pick<ReturnType<ReturnType<typeof tracker>["files"]>, "of">,
    ledger: Ledger["Service"],
    port: <A, E>(name: string, run: Effect.Effect<A, E>) => Effect.Effect<A, E>,
  ) => Effect.Effect<void>;
  /** What the turn does in the open session. */
  readonly work: (origin: Origin) => Effect.Effect<void>;
  readonly home: Builders<Closed>["home"];
}

/** One world, and as many lives of the service in it as a law starts. */
export const buildingOn = Effect.fnUntraced(function* (real?: Real, step = "Warm the pot first.") {
  const env = yield* setup(true);
  const { db, origin } = env;
  // What the planner left, as the ticket has it from then on.
  yield* env.api.record(request("plan"), 1, 1, {
    source: "planner",
    version: "v1",
    inputs: "inputs-1",
    result: "result-1",
    parts: [{ text: step }],
    corrections: [{ text: "Use the small pot." }],
  });
  const before = yield* env.read();
  const { plan } = before;
  if (!plan) return yield* Effect.die("no plan");
  const op = operations(env, db);
  const digest = yield* Layer.build(NodeCrypto.layer);

  const start = yield* Git.tree(
    Git.empty,
    new Map(
      [
        ["src/old.ts", "old"],
        ["src/tea.ts", "cold"],
      ].map(([name, text]) => [
        path(name),
        { mode: "100644" as const, content: encoder.encode(text) },
      ]),
    ) as Parameters<typeof Git.tree>[1],
  ).pipe(Effect.provideContext(digest));
  const base = yield* Git.commit({
    tree: start.id,
    parents: [],
    author: who,
    committer: who,
    message: "base\n",
  }).pipe(Effect.provideContext(digest));
  const store = yield* Effect.fromResult(Git.add(start.store, base));
  const git =
    real?.git ??
    Context.get(
      yield* Layer.build(Git.layer(store, gitSettings)).pipe(Effect.provideContext(digest)),
      Repository.Repository,
    );

  // ---- where a life stops
  /** Every call that leaves the service, in order. */
  const calls: string[] = [];
  let stop:
    | {
        /** A call by its place, or by its place among the calls of one name. */
        readonly at: number | { readonly name: string; readonly nth: number };
        readonly when: "before" | "after";
        readonly hit: Deferred.Deferred<void>;
      }
    | undefined;
  /** Runs one call of the service. At the chosen one the life ends: before it, or when it is done and nobody heard of it. */
  const port = <A, E, R>(name: string, run: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.suspend(() => {
      calls.push(name);
      const isAt =
        stop &&
        (typeof stop.at === "number"
          ? calls.length === stop.at
          : name === stop.at.name && calls.filter((call) => call === name).length === stop.at.nth);
      const here = isAt ? stop : undefined;
      if (!here) return run;
      const over = Effect.andThen(Deferred.succeed(here.hit, undefined), Effect.never);
      return here.when === "before" ? over : Effect.andThen(Effect.exit(run), over);
    });

  // ---- the computer that pays
  interface Turn {
    readonly origin: Origin;
    readonly text: string;
    asked?: unknown;
    /** Set when the prompt arrived, and paid for once. */
    sent?: true;
    outcome?: Outcome;
  }
  const turns = new Map<string, Turn>();
  /** What each request was answered, once it is. */
  const told = new Map<string, Deferred.Deferred<Schema.Json>>();
  const paid: string[] = [];
  /** Whether the builder's worker holds a prompt that can neither start nor end. */
  let jammed = false;
  /** How many turns were sent while another one of the same job had no end. The two would work in one worktree. */
  let together = 0;
  /** Each private request, with the session and the commit that were saved for it by then. */
  const issued: { readonly kind: string; readonly job?: string; readonly commit?: string }[] = [];
  /** The outermost job, which the project alone knows. The job that holds the ticket is a part of it. */
  const outer = Process.Id.make("00000000-0000-4000-8000-0000000000bb");
  const files = db.host.files({ project, jobOf: () => Effect.succeed(outer) });
  /**
   * Each session's worktree, by the whole name of its session: the commit it was filled with, the one its branch is at, all that it ever knew, and the
   * last one with what its index and files hold on top.
   */
  const worktrees = new Map<
    string,
    {
      readonly start: CommitId;
      readonly at: CommitId;
      readonly last: CommitId;
      readonly knows: ReadonlySet<string>;
    }
  >();
  /** The sessions whose connection is gone, by their whole names. A prompt of one is refused until it is opened again. */
  const closed = new Set<string>();
  /** The turns whose session was asked to go on, and the sessions whose worktree was looked at. */
  const resumed: string[] = [];
  const looked: string[] = [];
  /** How the next reads go, one each. Nothing in a place is a read that goes well. */
  const hitches: (Hitch | undefined)[] = [];
  const script = {
    /** The role briefs in the build that the next life runs. */
    briefs,
    left: good as Left,
    /** How the next turns end. `running` never ends. */
    outcome: { how: "ended", reason: "end_turn" } as Outcome | "running",
    refusal: undefined as TurnRefused["reason"] | undefined,
    /** Whom the builder's name finds: the builder, nobody, or an agent that has the name since. */
    builder: "here" as "here" | "gone" | "another",
    /** Ends the builder for good once its next turn is asked for. Its computer knows, and nothing can be sent to it. */
    stops: false,
    /** What the project's branch host says next, when it is not where the branch is. */
    head: undefined as "down" | "gone" | CommitId | undefined,
    asker: "Live" as "Live" | "Lost" | "Held",
    /** What the next questions whether a session goes on are answered. After the last one each is a yes. */
    resume: [] as ("yes" | "no" | "gone" | "away")[],
    /** The start of the agent the builder's name finds. A new summon has another. */
    start: "00000000-0000-4000-8000-0000000000aa",
    /** The requests whose own process has ended for good. */
    ended: new Set<string>(),
    /** The requests whose own process is down and may come back. */
    held: new Set<string>(),
    /** The requests whose ask to be paid for is on its way until its gate opens. */
    late: new Map<string, Deferred.Deferred<void>>(),
    /** While it is there, no private request is saved before it opens. */
    issuing: undefined as Deferred.Deferred<void> | undefined,
  };
  const write = Effect.fnUntraced(function* (
    parents: readonly CommitId[],
    message: string,
    changes: Changes,
  ) {
    const [on] = parents;
    const files = new Map(
      Object.entries(changes).map(([name, text]) => [
        path(name),
        text === null ? ("absent" as const) : encoder.encode(text),
      ]),
    );
    const tree = yield* git.editTree(on!, files);
    return (yield* git.writeCommit({ tree, parents: [...parents], author: who, message })).id;
  });
  /** What the builder's turn leaves in the worktree of its session. */
  const leave = Effect.fnUntraced(function* (
    origin: Origin,
    { commits, index = {}, files = {}, from }: Left,
  ) {
    const { commit } = Option.getOrThrow(yield* sessionOf(origin));
    const name = Agent.key(origin);
    const before = worktrees.get(name) ?? { start: commit, at: commit, knows: new Set([commit]) };
    const base = from === "here" ? before.at : ((from ?? before.start) as CommitId);
    if (!before.knows.has(base)) return yield* Effect.die("the worktree does not know " + base);
    const knows = new Set<string>(before.knows);
    let at = base;
    for (const { message, changes, on } of commits) {
      at = yield* write(
        on === "parent" ? [base] : on === "both" ? [at, base] : [at],
        message,
        changes,
      );
      knows.add(at);
    }
    const staged = yield* write([at], "index", index);
    const last = yield* write([staged], "files", files);
    worktrees.set(name, { start: before.start, at, last, knows });
  }, Effect.withTracerEnabled(false));

  /** A defect in a session ends the law with its words. The service itself would only look again. */
  const loud = <A>(run: Effect.Effect<A>) =>
    Effect.tapDefect(run, (defect) =>
      Effect.forEach(told.values(), (each) => Deferred.die(each, defect)),
    );
  /** What is saved of a session, read beside the service. */
  const sessionOf = (origin: Pick<Origin, "start" | "work">) =>
    files
      .of(origin)
      .pipe(
        Effect.map(Option.filter((session) => session._tag === "session")),
        Effect.provideService(Ledger, db.ledger),
        Effect.provideContext(digest),
      );
  const originOf = (job: string, by = agent): Origin => ({
    start: Process.Id.make(script.start),
    caller: MARK,
    work: { starter: by.actsFor, room: "shared", agent: by.id, role: "builder", job },
  });
  const builders: Builders<Closed> = {
    find: (_, job) =>
      port(
        "find",
        Effect.suspend(() => {
          if (script.builder === "gone") return Effect.fail(new NoBuilder());
          const found =
            script.builder === "here"
              ? agent
              : Sender.cases.agent.make({ ...agent, id: AgentId.make("another") });
          return Effect.succeed({ agent: found, origin: originOf(job, found) });
        }),
      ),
    issue: (origin, request) =>
      port(
        "issue",
        Effect.gen(function* () {
          if (script.issuing) yield* Deferred.await(script.issuing);
          const reference = `00000000-0000-4000-8000-${String(turns.size + 1).padStart(12, "0")}`;
          const session = yield* sessionOf(origin).pipe(Effect.orDie);
          issued.push({
            kind: request._tag,
            ...Option.getOrUndefined(Option.map(session, ({ job, commit }) => ({ job, commit }))),
          });
          if (request._tag === "prompt") turns.set(reference, { origin, text: request.text });
          return { reference };
        }),
      ),
    send: (_, reference) =>
      port(
        "send",
        Effect.gen(function* () {
          const turn = turns.get(reference)!;
          if (turn.sent) return;
          if (script.stops) {
            turn.outcome = { how: "refused" };
            return yield* new AgentsUnavailable({
              reason: new StorageFailed({ cause: Redacted.make(MARK) }),
            });
          }
          const asked = turn.asked as { readonly request: readonly string[] } | undefined;
          // The project knows no such turn and takes no report of it, so it never ends, and the builder's next prompts wait behind it.
          jammed ||= !asked;
          if (!asked || jammed) {
            turn.sent = true;
            return;
          }
          // The project says no to a turn whose asker has ended, and no prompt goes into a session whose connection is gone.
          if (script.ended.has(asked.request[2]!) || closed.has(Agent.key(turn.origin))) {
            turn.sent = true;
            turn.outcome = { how: "refused" };
            return;
          }
          if (real) yield* loud(real.open(turn.origin, files, db.ledger, port));
          // After the session is filled: a stop in the middle of that is taken up again.
          turn.sent = true;
          paid.push(reference);
          for (const other of turns.values())
            if (
              other !== turn &&
              other.sent &&
              !other.outcome &&
              // Each session of a job has the job's name in front.
              other.origin.work.job.split("/")[0] === turn.origin.work.job.split("/")[0]
            )
              together++;
          yield* loud(
            real ? real.work(turn.origin) : Effect.orDie(leave(turn.origin, script.left)),
          );
          if (script.outcome === "running") return;
          turn.outcome = script.outcome;
          // An answer that nobody can read, and the end of the agent, take the connection with them.
          if (turn.outcome?.how === "malformed" || turn.outcome?.how === "stuck")
            closed.add(Agent.key(turn.origin));
        }),
      ),
    origin: (reference) =>
      port(
        "origin",
        Effect.suspend(() => {
          const turn = turns.get(reference);
          return turn ? Effect.succeed(turn.origin) : Effect.fail(new NoSession());
        }),
      ),
    outcome: (reference) =>
      port(
        "outcome",
        Effect.sync(() => turns.get(reference)?.outcome),
      ),
    resume: (reference) =>
      port(
        "resume",
        Effect.suspend((): ReturnType<Builders<never>["resume"]> => {
          resumed.push(reference);
          const answer = script.resume.shift() ?? "yes";
          if (answer === "gone") return Effect.fail(new NoSession());
          if (answer === "away")
            return Effect.fail(
              new AgentsUnavailable({ reason: new StorageFailed({ cause: Redacted.make(MARK) }) }),
            );
          if (answer === "yes") closed.delete(Agent.key(turns.get(reference)!.origin));
          return Effect.succeed(answer === "yes");
        }),
      ),
    home: (origin) =>
      port(
        "home",
        Effect.suspend(() => {
          looked.push(origin.work.job);
          return real
            ? real.home(origin)
            : Effect.succeed({
                folder: "/session/" + MARK,
                scratch: "/session/scratch",
                read: (args) =>
                  port(
                    "read",
                    // The commit to look from is the last argument but one of a take.
                    printed(origin, args.at(-2) as CommitId),
                  ),
              });
        }),
      ),
  };
  const printed = Effect.fnUntraced(function* (
    origin: Origin,
    parent: CommitId,
  ): Effect.fn.Return<Uint8Array, Closed | NoSession> {
    const hitch = hitches.shift();
    const { start, last, knows } = worktrees.get(Agent.key(origin))!;
    switch (hitch) {
      case "container":
        return yield* new Closed();
      case "gone":
        return yield* new NoSession();
      case "worktree":
      case "size":
        return encoder.encode(`kalfa: ${hitch}\n`);
      case "bundle":
        return encoder.encode("no bundle\n");
      // It ends in a commit that our repository never had, on another one that it never had.
      case "unknown":
        return encoder.encode(`# v2 git bundle\n-${"e".repeat(40)}\n${"f".repeat(40)} ${WORK}\n\n`);
      case "late":
      case "ours":
        fetching = hitch;
        break;
      case "mode":
      case "path":
      case "text":
        uncarried = UNCARRIED[hitch];
    }
    // As git does: it cannot count from a commit that is not there, and what does not stand on it needs another one.
    if (!knows.has(parent)) return encoder.encode("kalfa: worktree\n");
    const stands = yield* git
      .isAncestor(parent, last)
      .pipe(Effect.orDie, Effect.withTracerEnabled(false));
    return encoder.encode(
      `# v2 git bundle\n-${parentShown ?? (stands ? parent : start)}\n${last} ${WORK}\n\n`,
    );
  });
  /** The parent the bundle says it stands on. A law names another to see it refused. */
  let parentShown: string | undefined;
  let fetching: "late" | "ours" | undefined;
  let uncarried: (typeof UNCARRIED)[keyof typeof UNCARRIED] | undefined;
  /** The calls of our own Git that fail once, in a span as real ones do. A diff fails only when its commits were read before. */
  const broken = new Set<"diff" | "moveRef" | "check">();
  const compared = new Set<string>();
  const said = new Repository.GitUnavailable({
    reason: new Repository.Exited({ code: 1, stderr: MARK }),
  });
  let fetched: CommitId | undefined;
  const repository = Repository.Repository.of({
    ...git,
    fetch: (from) =>
      Effect.suspend((): ReturnType<typeof git.fetch> => {
        if (real) return git.fetch(from);
        const hitch = fetching;
        fetching = undefined;
        if (hitch === "late")
          return Effect.fail(new Repository.TimedOut({ after: Duration.minutes(2) }));
        if (hitch === "ours") return Effect.fail(said);
        return Effect.succeed([new Ref.Ref({ name: WORK, commit: fetched! })]);
      }),
    diff: (from, to) =>
      Effect.suspend((): ReturnType<typeof git.diff> => {
        const no = uncarried;
        uncarried = undefined;
        if (no) return Effect.fail(no);
        const again = compared.has(from + to);
        compared.add(from + to);
        return again && broken.delete("diff")
          ? Effect.withSpan(Effect.fail(said), "git.diff")
          : git.diff(from, to);
      }),
    moveRef: (move) =>
      port(
        "ref",
        Effect.suspend((): ReturnType<typeof git.moveRef> =>
          broken.delete("moveRef")
            ? Effect.withSpan(Effect.fail(said), "git.moveRef")
            : git.moveRef(move),
        ),
      ),
  });
  const branches = BranchHosts.local(target.repository, git, Effect.never);
  /** The branch each job starts from. Anyone may move it at any time. */
  const move = (to: CommitId) =>
    Effect.gen(function* () {
      const ref = Ref.toRef(target.branch);
      const [now] = yield* git.readRefs(ref);
      yield* git.moveRef({ ref, from: Option.fromUndefinedOr(now?.commit), to });
    });
  if (!real) yield* move(base.id);
  /** Another commit of ours, which no job starts from. */
  const elsewhere = real
    ? real.elsewhere
    : yield* write([base.id], "elsewhere", { "else.ts": "" }).pipe(Effect.withTracerEnabled(false));
  /** A session that some step asked for before, on this commit. */
  const saveSession = (origin: Origin, commit: CommitId) =>
    files
      .ask(
        ["other", "v", Program.DeliveryId.make("other"), {}],
        origin,
        { _tag: "prompt", text: "work" },
        { commit, edits: true, roleBrief: null },
        () => Effect.void,
      )
      .pipe(
        Effect.provideService(Ledger, db.ledger),
        Effect.provideService(Repository.Repository, git),
        Effect.provideContext(digest),
      );
  const hosted = BranchHosts.of({
    ...branches,
    head: (...args) =>
      port(
        "head",
        Effect.suspend((): ReturnType<typeof branches.head> => {
          const { head } = script;
          if (head === undefined) return branches.head(...args);
          if (head === "gone") return Effect.succeed(Option.none());
          if (head !== "down") return Effect.succeed(Option.some(head));
          script.head = undefined;
          return Effect.fail(new Errors.HostUnavailable({ cause: Redacted.make(MARK) }));
        }),
      ),
  });
  const disk =
    real?.disk ??
    FileSystem.makeNoop({
      makeTempDirectoryScoped: () => Effect.succeed("/private/bundle"),
      writeFile: (_, bytes) =>
        Effect.sync(() => {
          fetched = new TextDecoder().decode(bytes).split("\n")[2]!.slice(0, 40) as CommitId;
        }),
    });

  // ---- the service
  /** The checks whose end is saved, a yes or a no, in the order they were saved. */
  const verdicts: string[] = [];
  const ledger: Ledger["Service"] = {
    ...db.ledger,
    transaction: (step) =>
      port(
        "ledger",
        Effect.suspend(() => {
          let made: string[] = [];
          return db.ledger
            .transaction((tx, prefix) => {
              made = [];
              return step(
                {
                  ...tx,
                  append: (stream, id, entry) => {
                    if (entry.type !== "verified" && entry.type !== "failed")
                      return tx.append(stream, id, entry);
                    if (broken.delete("check"))
                      return Result.fail(
                        new StorageFailed({ cause: Redacted.make(MARK) }) as never,
                      );
                    made.push((entry.body as { readonly request: string }).request);
                    return tx.append(stream, id, entry);
                  },
                },
                prefix,
              );
            })
            .pipe(Effect.tap(() => Effect.sync(() => verdicts.push(...made))));
        }),
      ),
  };
  const messages = new Map<string, Schema.Json>();
  /** The step that took each message in. */
  const steps = new Map<string, typeof Process.Id.Type>();
  const actors = new Map<string, Actor>();
  const answers: { readonly id: string; readonly answer: Schema.Json }[] = [];
  /** The checks that were answered before the project saved how they ended. */
  const unsaved: string[] = [];
  const uses: string[] = [];
  /** The use of the check tool that the real program made for each check. */
  const checks = new Map<string, string>();
  const alone = yield* Semaphore.make(1);
  /** The answers that a process was sent and did not take in yet. */
  const mail = new Map<Actor, (readonly [string, Schema.Json])[]>();
  /**
   * Runs the real `verify` on its own journal, as one life of its process, with its mail and with one more message if there is one. It hands
   * each open check to its host. The answers wait for the next one of these, since a life costs far more than a message.
   */
  const verifies = (by: Actor, ...more: readonly (readonly [string, Schema.Json])[]) =>
    Stream.suspend(() => {
      const all = [...(mail.get(by) ?? []), ...more];
      mail.delete(by);
      return Stream.fromIterable(
        all.map(([id, message]) =>
          Program.deliver(message as never, { id: Program.DeliveryId.make(id), metadata: {} }),
        ),
      );
    }).pipe(
      checking.program(),
      Stream.runDrain,
      Effect.provideService(verify.Check, {
        contract: verify.check,
        call: ({ id, token }) => Effect.sync(() => void checks.set(id, token.id)),
      }),
      Effect.provide(
        Layer.effect(
          Journal,
          Effect.map(Journal, (journal) =>
            Journal.of({ open: () => journal.open(by.name + "#" + by.id) }),
          ),
        ).pipe(
          Layer.provide(JournalLedger.layer()),
          Layer.provide(Layer.succeed(RemoteLedger, db.ledger)),
        ),
      ),
      Effect.orDie,
      alone.withPermit,
      Effect.uninterruptible,
    );
  /** Saves a check as the project saves one that a process was sent, and has the process take it in. */
  const sends = Effect.fnUntraced(function* (by: Actor, id: string, message: Schema.Json) {
    const [{ actsFor }] = origin.senders;
    const reader = { _tag: "human", id: actsFor };
    const send = { issuer: origin.recipient, local: id };
    const to = { name: by.name, id: by.id, computer: origin.computer, room: origin.room };
    const stream = InboxLedger.streamOf(by.name);
    const entry = EntryId.make(id);
    const { revision, position } = yield* db.ledger.append(stream, entry, {
      type: "addressed",
      body: { send, to, senders: [reader], message },
    });
    yield* db.ledger.append("os/sends", sentAs(id), {
      type: "decision",
      body: {
        send,
        to,
        project,
        home: origin.computer,
        requester: reader,
        senders: [reader],
        fingerprint: "0".repeat(64),
        decision: { _tag: "accepted", stream, entry, revision, position },
      },
    });
    yield* verifies(by, [id, message]);
  }, Effect.orDie);
  /** The process turns a message away, and its project saves that. */
  const refuse = (id: string) =>
    Effect.suspend(() => {
      script.ended.add(id);
      return db.ledger.append("os/refusals", sentAs(id), { type: "refused", body: {} });
    }).pipe(Effect.orDie);
  const sentAs = (id: string) => key({ issuer: origin.recipient, local: EntryId.make(id) });
  /** The id of a request's one use of its tool. A new life is handed the same one. */
  const useOf = (id: string) => {
    const real = checks.get(id);
    if (real) return real;
    if (!uses.includes(id)) uses.push(id);
    return "00000000-0000-4000-8000-" + String(uses.indexOf(id)).padStart(12, "0");
  };
  const live = Effect.fnUntraced(function* (
    tests: readonly string[],
    commits: number,
    fix: number,
  ) {
    const install = yield* editing({
      project,
      computer: origin.computer,
      builders,
      tickets: db.host,
      target,
      briefs: script.briefs,
      rules: {
        first: rulesOf({ commits: { least: commits, most: commits }, tests }),
        fix: rulesOf({ commits: { least: 1, most: fix }, tests: [] }),
      },
      // Longer than any wait here, so that no law ends by it.
      limit: { bytes: 1_000_000, time: Duration.days(1000), commits: 10 },
      tries: 3,
      // A law on real programs waits in real time.
      pause: real ? Duration.millis(20) : Duration.seconds(70),
      poll: Duration.seconds(1),
    }).pipe(
      Effect.provideService(Repository.Repository, repository),
      Effect.provideService(FileSystem.FileSystem, disk),
      Effect.provideService(BranchHosts, hosted),
      Effect.provideContext(digest),
    );
    const kept = unlessSame(db.ledger, (ledger) => checksOn(ledger, checking));
    return yield* install({
      ledger,
      turns: {
        ask: (request, input) =>
          port(
            "ask",
            Effect.gen(function* () {
              const gate = script.late.get(request[2]);
              if (gate) yield* Deferred.await(gate);
              if (script.refusal)
                return yield* Effect.fail(new TurnRefused({ reason: script.refusal }));
              const { reference } = input as { readonly reference: string };
              const turn = turns.get(reference)!;
              const asked = { request: request.slice(0, 3), message: request[3], input };
              if (turn.asked && !Equal.equals(turn.asked, asked))
                return yield* Effect.fail(new TurnRefused({ reason: "changed" }));
              // The project takes no ask of a process that has ended.
              if (script.ended.has(request[2]))
                return yield* Effect.fail(new TurnRefused({ reason: "ended" }));
              turn.asked = asked;
            }),
          ),
      },
      jobOf: () => Effect.succeed(outer),
      asker: () => (id) =>
        Effect.gen(function* () {
          const message = messages.get(id);
          // A process is only told of the messages it took itself.
          const by = yield* ProcessLedger.Recipient;
          if (!message || by !== steps.get(id) || script.ended.has(id)) return Asker.Gone();
          return script.asker === "Held" || script.held.has(id)
            ? Asker.Held()
            : Asker[script.asker]({ message });
        }),
      // The app's own read, over the rows and journals that the project itself keeps.
      waiting: Effect.gen(function* () {
        // The process never took in a message that is gone.
        for (const id of checks.keys()) if (script.ended.has(id)) yield* refuse(id);
        for (const by of mail.keys()) yield* verifies(by);
        return yield* kept;
      }),
      bind: (_name, _version, id) =>
        Effect.succeed({
          recipient: origin.recipient,
          senders: origin.senders,
          answer: (_token: string, message: Schema.Json) =>
            port(
              "answer",
              Effect.gen(function* () {
                // The program takes the answer of one use once.
                if (!answers.some((other) => other.id === id)) {
                  const { data } = readAnswer(message);
                  const by = actors.get(id);
                  if (by && checks.has(id)) {
                    if (!verdicts.includes(id)) unsaved.push(id);
                    mail.set(by, [...(mail.get(by) ?? []), ["answer:" + id, message]]);
                  }
                  answers.push({ id, answer: data.result.value });
                  yield* Deferred.succeed(told.get(id)!, data.result.value);
                }
                return true;
              }),
            ),
        }),
    })({
      edit: { name: "/packs/fabrika/work/edit", version: "v" },
      verify: checking,
    });
  });
  type Kind = "write" | "fix" | "check";
  interface Ask {
    readonly kind: Kind;
    readonly id: string;
    readonly by: Actor;
    readonly data: Record<string, unknown>;
    readonly args?: typeof args;
    /** What the saved message holds, when that is not what the program is given. */
    readonly saved?: Record<string, unknown>;
  }
  /** One life of the service, which takes each use it is given, until the law's scope closes. */
  const open = Effect.fnUntraced(function* (
    tests: readonly string[] = TESTS,
    commits = 2,
    fix = 4,
  ) {
    const services = yield* live(tests, commits, fix);
    return Effect.fnUntraced(function* ({
      kind,
      id,
      by,
      data,
      args: given = args,
      saved = data,
    }: Ask) {
      const delivery = Program.DeliveryId.make(id);
      const message = (toJson[kind] as (input: unknown) => Schema.Json)({
        _tag: kind,
        data: saved,
      });
      actors.set(id, by);
      if (kind === "check" && !checks.has(id)) yield* sends(by, id, message);
      const token = { tool: kind === "check" ? "verify.check" : "edit.write", id: useOf(id) };
      messages.set(id, message);
      steps.set(id, by.id);
      if (!told.has(id)) told.set(id, yield* Deferred.make<Schema.Json>());
      yield* (
        kind !== "check"
          ? Context.get(services, edit.Write).call({
              args: given,
              ask: { _tag: kind, ...data } as (typeof edit.write.input.Type)["ask"],
              id: delivery,
              token: tokenOf[kind](token),
            })
          : Context.get(services, verify.Check).call({
              ...(data as typeof verify.declaration.inputs.check.Type),
              id: delivery,
              token: tokenOf.check(token),
            })
      ).pipe(Effect.provideService(ProcessLedger.Recipient, by.id));
      return Deferred.await(told.get(id)!);
    });
  });
  type Actor = Effect.Success<ReturnType<typeof startJob>>["owner"];
  /** A job that holds the ticket, and the step of it that asks. */
  const job = Effect.fnUntraced(function* (n: number, brief = before, takes = true) {
    const made = yield* startJob(db, origin, n);
    if (takes) yield* op.take("take-" + n, made, brief);
    const step: Actor = {
      name: Process.Name.make("flow/" + made.owner.id + "/1"),
      id: Process.Id.make("00000000-0000-4000-8000-" + String(n + 5).padStart(12, "0")),
      pid: Process.Pid.make("pid-" + (n + 5)),
    };
    const common = {
      process: step.name,
      id: step.id,
      place: origin.computer,
      program: verifying,
      journal: step.name + "#" + step.id,
      parent: { id: made.owner.id, pid: made.owner.pid, process: made.owner.name },
    };
    yield* fact(db.ledger, step, {
      ...common,
      _tag: "starting",
      version: checking.version,
      room: origin.room,
      shutdown: 1,
      request: JSON.stringify([made.owner.id, "start"]),
    });
    yield* fact(db.ledger, step, { ...common, _tag: "started", pid: step.pid });
    return { ...made, step, made };
  });
  const send = request("reword");
  const api = env.connect(db);
  /** Changes what one criterion of the ticket says. */
  const reword = db.host
    .editCriterion(api.binding(send), {
      _tag: "reword",
      ticket: 1,
      criterion: 1,
      opening: 1,
      version: 1,
      words: "Mouse access",
    })
    .pipe(Effect.provide(api.live));
  /** The job's own process ends, which frees its ticket. */
  const end = ({ owner }: Effect.Success<ReturnType<typeof startJob>>) =>
    fact(db.ledger, owner, { _tag: "exited", pid: owner.pid, reason: { _tag: "killed" } });
  /** The job ends, another takes its ticket and ends too, and the first starts again and takes it back: a new reservation of the same holder. */
  const retake = Effect.fnUntraced(function* ({ made }: Effect.Success<ReturnType<typeof job>>) {
    const between = yield* startJob(db, origin, 60);
    yield* end(made);
    yield* op.take("between", between, before);
    yield* end(between);
    yield* made.restart(Process.Pid.make("again"));
    yield* op.take("retake", made, before);
    const slot = yield* op.current(1);
    if (slot?.holder !== made.owner.id || slot.version !== 3) return yield* Effect.die("not taken");
  });
  const kinds = (stream: string) =>
    Stream.runCollect(db.ledger.read(stream + "/" + project, Revision.make(0))).pipe(
      Effect.map(Array.map(({ body }) => body as { readonly _tag: string })),
    );
  const rows = kinds("edits");
  return {
    env,
    op,
    git,
    base: real?.base ?? base.id,
    outer,
    files,
    ledger: db.ledger,
    /** Every row about the files and the role briefs of its sessions. */
    held: Stream.runCollect(db.ledger.read("session-files/" + project, Revision.make(0))),
    /** The starting commits that jobs took. */
    pins: Stream.runCollect(db.ledger.read("session-files/" + project, Revision.make(0))).pipe(
      Effect.map((all) => all.filter(({ type }) => type === "pinned").map(({ body }) => body)),
    ),
    originOf,
    sessionOf,
    saveSession,
    elsewhere,
    move,
    before,
    data: { brief: before, plan },
    job,
    end,
    retake,
    /** Adds a criterion to the ticket. */
    add: (id: string, words: string) =>
      Effect.gen(function* () {
        const { revision } = yield* env.read();
        return yield* db.host.editCriterion(api.binding(request(id)), {
          _tag: "add",
          ticket: 1,
          expected: revision,
          words,
        });
      }).pipe(Effect.provide(api.live)),
    /** Puts other work in a session of the job, its first one if none is named, as a command there can after the edit was taken. */
    rework: ({ owner }: { readonly owner: Actor }, left: Left, session: string = owner.id) =>
      leave(originOf(session), left),
    /** The agents process starts again, and every session loses its connection. One whose only prompts were refused has none to lose. */
    disconnect: () => {
      closed.clear();
      for (const { origin, sent, outcome } of turns.values())
        if (sent && outcome?.how !== "refused") closed.add(Agent.key(origin));
    },
    /** Every session loses its connection while the agents process lives. It keeps such a session closed. */
    hangUp: () => {
      for (const { origin, sent } of turns.values()) if (sent) closed.add(Agent.key(origin));
    },
    resumed,
    looked,
    reword,
    open,
    script,
    hitches,
    refuse,
    broken,
    paid,
    issued,
    turns,
    answers,
    unsaved,
    calls,
    rows,
    /** The checks that said no. */
    failures: kinds("checks"),
    verdicts,
    together: () => together,
    /** How many prompts arrived, paid for or not. */
    sent: () => [...turns.values()].filter(({ sent }) => sent).length,
    refs: git.readRefs(Ref.RefName.make("refs/kalfa")),
    showParent: (to: string) => void (parentShown = to),
    /** Ends the next life at its `at`th call. */
    stopAt: Effect.fnUntraced(function* (
      at: number | { name: string; nth: number },
      when: "before" | "after",
    ) {
      const hit = yield* Deferred.make<void>();
      calls.length = 0;
      stop = { at, when, hit };
      return Deferred.await(hit);
    }),
    goOn: () => {
      stop = undefined;
      calls.length = 0;
    },
  };
});
export const building = buildingOn();
