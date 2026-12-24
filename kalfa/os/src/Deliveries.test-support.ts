// What the delivery laws share: changes to a CI file on the local host over memory Git, a plan of what the next look meets (a kill, a
// lost reply, a step between two reads), and readers that never go through `Deliveries`.
import { DatabaseSync } from "node:sqlite";

import { expect } from "@effect/vitest";
import {
  ChangeRequest,
  Check,
  CodeHost,
  Errors,
  HostAccount,
  type Read,
  type RefRule,
  Review,
  Settings,
  Write,
} from "@kalfa/codehost";
import * as Local from "@kalfa/codehost/local";
import * as Commit from "@kalfa/git/Commit";
import type { CommitId } from "@kalfa/git/CommitId";
import * as Git from "@kalfa/git/memory";
import * as Ref from "@kalfa/git/Ref";
import { Repository } from "@kalfa/git/Repository";
import * as GitSettings from "@kalfa/git/Settings";
import { Path } from "@kalfa/git/Tree";
import { EntryId, Ledger } from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { Process } from "@kalfa/program";
import { InboxLedger } from "@kalfa/program/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import {
  Context,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Redacted,
  Result,
  Schema,
} from "effect";
import { Digest } from "effect/crypto";
import { TestClock } from "effect/testing";

import { branch, cases, lab } from "./BranchWrites.test-support.ts";
import { controls } from "./Control.ts";
import { Deliveries, QueueHosts } from "./index.ts";
import { command, request as control } from "./Pause.test-support.ts";
import { asksOf, withMail } from "./Publications.test-support.ts";
import { read } from "./Send.test-support.ts";

export const depth = { arbitrary: { seed: 3840, runs: runsFor({ fast: 3, full: 6 }) } };
export const draws = cases;
export const stream = "os/deliveries";
const outcomes = "os/branch-outcomes";
type Draw = Parameters<typeof lab>[0];

export const gitSettings = Schema.decodeUnknownSync(GitSettings.Settings)({
  limits: {
    commits: 100_000,
    refs: 100_000,
    bytes: 1_000_000,
    files: 100_000,
    diff: 10_000_000,
    blob: 1_000_000,
    time: "1 minute",
    remote: "1 minute",
    kill: "5 seconds",
    stale: "1 day",
  },
  committer: { name: "local host", email: "host@local.invalid" },
});
const seeder = new Commit.Signature({
  name: "seed",
  email: "seed@local.invalid",
  at: { seconds: 1_700_000_000, offset: "+0000" },
});
export const account = (id: number, name: string, kind?: "person" | "bot") =>
  new HostAccount.HostAccount({
    id: HostAccount.AccountId.make(id),
    name,
    ...(kind ? { kind } : {}),
  });
export const [ada, robot, stranger] = [
  account(1, "ada", "person"),
  account(2, "robot", "bot"),
  account(3, "stranger", "person"),
];
export const ci = Check.CheckName.make("ci");
export const need: RefRule.Need = {
  paths: [".github/**"],
  approvals: 1,
  from: [ada.id, robot.id],
  person: true,
};
export const rule: RefRule.RefRule = { checks: [ci], needs: [need] };
export const review = { _tag: "review", paths: [".github/**"], person: true } as const;
export const proof = { _tag: "proof" } as const;
export const waiting = (...missing: readonly object[]) => ({ _tag: "waiting", missing, more: 0 });
export const queued = (commit: CommitId) => ({ _tag: "queued", commit, missing: [] });
export const landed = (commit: CommitId | undefined) => ({ _tag: "landed", commit });

type Files = Readonly<Record<string, string | undefined>>;
type Call =
  | "ledger"
  | "changes"
  | "change"
  | "sets"
  | "entry"
  | "merged"
  | "rule"
  | "reviews"
  | "checks"
  | "writer"
  | "send"
  | "withdrawn"
  | "begun"
  | "withdrawer"
  | "take out";
type Local = QueueHosts["Service"];
/** Where a merge turn of the host stands: after nothing, after its look at the change, its saved merge, its second look, or its move of `main`. */
export const turnPlaces = ["nothing", "look", "save", "second look", "move"] as const;
/** What the host's row says of one entry. */
type Shown = "Queued" | "Merging" | "Merged" | "Withdrawn";
/** What the next look meets. A point is one call of the host or the Ledger, counted from 0. */
interface Plan {
  /** Dies just after this call. */
  readonly kill?: number;
  /** What becomes of the next send: it lands and its reply is lost, or it never arrives. */
  readonly lose?: "landed" | "never";
  /** The same for each withdrawal. */
  readonly loseOut?: "landed" | "never";
  /** The host answers the send with this and does nothing. */
  readonly say?: Errors.QueueError | undefined;
  readonly before?: (call: Call, nth: number) => Effect.Effect<void>;
  readonly after?: (call: Call, nth: number) => Effect.Effect<void>;
  readonly repeats?: Local["repeats"];
  /** The newest commit of a merged change: a push that the host recorded just before it merged. */
  readonly newest?: CommitId;
  /** Puts other answers in place of the host's own. */
  readonly over?: (hosts: Local) => Partial<Local>;
}

/** `real` is a repository whose `main` already holds a commit. Without it the changes live in memory. */
export const world = Effect.fnUntraced(function* (draw: Draw, real?: Repository["Service"]) {
  const f = yield* lab(draw);
  const { repository } = f;
  const main = branch("main");
  const entry = yield* f.resolve("", "deliver");
  const seeded = yield* Git.tree(
    Git.empty,
    new Map(
      ["README", ".github/workflows/check.yaml"].map((path) => [
        Path.make(path),
        { mode: "100644", content: new TextEncoder().encode(path + "\n") },
      ]),
    ),
  );
  const root = yield* Git.commit({
    tree: seeded.id,
    parents: [],
    author: seeder,
    committer: seeder,
    message: "seed",
  });
  const store = Result.getOrThrow(
    Git.point(Result.getOrThrow(Git.add(seeded.store, root)), Ref.toRef(main), root.id),
  );
  const memory = Layer.build(
    Git.layer(store, gitSettings).pipe(Layer.provide(Digest.layerWebCrypto)),
  );
  const git = real ?? Context.get(yield* memory, Repository);
  const db = yield* Effect.acquireRelease(
    Effect.sync(() => new DatabaseSync(":memory:")),
    (open) => Effect.sync(() => open.close()),
  );
  const local = yield* Layer.build(
    Local.layer({
      database: Sqlite.fromNodeSqlite(db),
      repositories: new Map([[repository, git]]),
      writer: account(7, "bot"),
      settings: { most: Settings.Most.make(1000), pollInterval: "1 second" },
    }),
  );
  const host = Context.get(local, CodeHost.CodeHost);
  const queue = Context.get(local, Local.Queue);
  const rules = Context.get(local, Local.RefRules);
  const reviews = Context.get(local, Local.Reviews);
  const patchSets = Context.get(local, Local.PatchSets);
  const withdrawWriter = Context.get(local, CodeHost.WithdrawWriter);
  const queueWriter = Context.get(local, CodeHost.QueueWriter);
  /** The same host as another account's process, or over another Git. */
  const hostOf = (writer: HostAccount.HostAccount, over = git) =>
    Layer.build(
      Local.layer({
        database: Sqlite.fromNodeSqlite(db),
        repositories: new Map([[repository, over]]),
        writer,
        settings: { most: Settings.Most.make(1000), pollInterval: "1 second" },
      }),
    ).pipe(Effect.orDie);

  let plan: Plan = {};
  let calls: Call[] = [];
  let sent: string[] = [];
  let outs = 0;
  /** Each request that was sent and never arrived. */
  const adrift: Write.Write<"queue">[] = [];
  const meet = (next: Plan) => {
    plan = next;
    calls = [];
    sent = [];
    outs = 0;
  };
  const around = <A, E, R>(call: Call, effect: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const at = calls.length;
      calls.push(call);
      const nth = calls.filter((each) => each === call).length;
      yield* plan.before?.(call, nth) ?? Effect.void;
      const answer = yield* effect;
      yield* plan.after?.(call, nth) ?? Effect.void;
      if (plan.kill === at) return yield* Effect.die("killed");
      return answer;
    });
  const lost = new Errors.WriteMayHaveApplied({ cause: Redacted.make("private") });
  const names: Partial<Record<Read.Name, Call>> = {
    changeRequest: "change",
    changeRequests: "changes",
    reviews: "reviews",
    checks: "checks",
  };
  const pushed = <A>(found: A): A => {
    if (plan.newest && Option.isOption(found) && Option.isSome(found)) {
      const { value } = found;
      if (Schema.is(ChangeRequest.Merged)(value))
        Object.assign(found, {
          value: new ChangeRequest.Merged({ ...value, newest: plan.newest }),
        });
    }
    return found;
  };
  /** A host as a process that just started makes it. */
  const hosts = () => {
    const made = QueueHosts.local(repository, git, {
      host: {
        ...host,
        get: (asked) => around(names[asked.name]!, Effect.map(host.get(asked), pushed)),
      },
      patchSets: { read: (id) => around("sets", patchSets.read(id)) },
      queue: {
        read: (id) => around("entry", queue.read(id)),
        merged: (id) => around("merged", queue.merged(id)),
        withdrawn: (id) => around("withdrawn", queue.withdrawn(id)),
        begun: (id, commit) => around("begun", queue.begun(id, commit)),
      },
      rules: { read: (path, target) => around("rule", rules.read(path, target)) },
      writer: around(
        "writer",
        Effect.succeed(
          CodeHost.QueueWriter.of({
            write: (write) =>
              around(
                "send",
                Effect.gen(function* () {
                  sent.push(write.name);
                  if (plan.say) return yield* Effect.fail(plan.say);
                  if (plan.lose === "never") {
                    adrift.push(write);
                    return yield* lost;
                  }
                  const answer = yield* queueWriter.write(write);
                  return plan.lose === "landed" ? yield* lost : answer;
                }),
              ),
          }),
        ),
      ),
      withdrawer: around(
        "withdrawer",
        Effect.succeed(
          CodeHost.WithdrawWriter.of({
            write: (write) =>
              around(
                "take out",
                Effect.gen(function* () {
                  outs++;
                  if (plan.loseOut === "never") return yield* lost;
                  const answer = yield* withdrawWriter.write(write);
                  return plan.loseOut === "landed" ? yield* lost : answer;
                }),
              ),
          }),
        ),
      ),
    });
    const told = { ...made, repeats: plan.repeats ?? made.repeats };
    return { ...told, ...plan.over?.(told) };
  };
  const log = Ledger.of({
    ...f.runner,
    transaction: (run) =>
      around(
        "ledger",
        f.runner.transaction((tx) => run(withMail(tx))),
      ),
  });

  const headOf = (name: Ref.BranchName) =>
    Effect.map(
      git.readRefs(Ref.toRef(name)).pipe(Effect.orDie),
      (refs) => refs.find((ref) => ref.name === Ref.toRef(name))?.commit,
    );
  /** Points a branch with plain Git, as a person's push does. */
  const push = Effect.fnUntraced(function* (name: Ref.BranchName, to: CommitId) {
    const from = Option.fromUndefinedOr(yield* headOf(name));
    yield* git.moveRef({ ref: Ref.toRef(name), from, to });
  }, Effect.orDie);
  let serial = 0;
  /** A commit on `parents`, with these files changed on the first of them. No two are the same commit. */
  const commit = Effect.fnUntraced(function* (
    parents: readonly [CommitId, ...CommitId[]],
    files: Files,
  ) {
    const tree = yield* git.editTree(
      parents[0],
      new Map(
        Object.entries(files).map(([path, text]) => [
          Path.make(path),
          text === undefined ? ("absent" as const) : new TextEncoder().encode(text),
        ]),
      ),
    );
    const message = "commit " + ++serial;
    return (yield* git.writeCommit({ tree, parents, author: seeder, message })).id;
  }, Effect.orDie);

  const submit = (yield* controls({ project: f.project, place: f.computer }, [f.host])).forRunner(
    f.runner,
    f.issuer,
  );
  type Job = Effect.Success<ReturnType<typeof f.start>>;
  const hold = (action: "pause" | "resume", { name, id }: Pick<Job, "name" | "id">) =>
    Effect.gen(function* () {
      const to = { name, id, room: f.room, computer: f.computer };
      const ask = control(to, action, "hold-" + ++serial);
      expect((yield* submit(command(ask), "exec", ask))._tag).toBe("accepted");
    }).pipe(Effect.orDie);

  const setRule = (next: RefRule.RefRule) => rules.set(repository, main, next).pipe(Effect.orDie);
  yield* setRule(rule);
  const check = (at: CommitId, state: Check.CheckState = "Passed") =>
    Check.postCheck(repository, at, { name: ci, state }).pipe(
      Effect.provideContext(local),
      Effect.orDie,
      Effect.asVoid,
    );
  type Id = ChangeRequest.ChangeRequestId;
  let reviewed = 0;
  const approve = (id: Id, at: CommitId, reviewer = ada) =>
    reviews
      .add(id, new Review.Approve({ reviewer, commit: at }), `review-${++reviewed}`)
      .pipe(Effect.orDie);
  const dismiss = (id: Id, reviewer = ada) => reviews.dismiss(id, reviewer.id).pipe(Effect.orDie);
  /** Opens a change of one commit to a CI file, its check passed and no review given, and starts the process that will deliver it. */
  const site = Effect.fnUntraced(function* (
    files: Files = { [`.github/s${++serial}.yaml`]: "on: push\n" },
    made?: CommitId,
  ) {
    const n = ++serial;
    const source = branch("work/s" + n);
    const c1 = made ?? (yield* commit([(yield* headOf(main))!], files));
    yield* push(source, c1);
    const opened = yield* Context.get(local, CodeHost.OpenWriter)
      .write(
        Write.Write.open(
          repository,
          new ChangeRequest.OpenAsk({
            source: { repository, name: source },
            target: main,
            title: "change " + n,
            description: "",
            draft: false,
          }),
        ),
      )
      .pipe(Effect.orDie);
    yield* check(c1);
    const job = yield* f.start(Process.Name.make("deliver" + n), entry);
    return { n, c1, change: opened.id, source, job };
  });
  type Site = Effect.Success<ReturnType<typeof site>>;
  type Binding = Parameters<typeof Deliveries.bind>[0];
  /** Which processes sit inside each job. */
  const inside = new Map<string, ReadonlySet<string>>();
  /** What a publish of one job leaves in the rows, written by hand: its request, the commit it made, and its answer unless that is still open. */
  const publish = Effect.fnUntraced(function* (
    { change, source, job }: Site,
    commit: CommitId,
    answer?: { readonly patchSet: number } | "moved",
  ) {
    const n = ++serial;
    const owner = f.issuer;
    inside.set(owner, new Set([owner, job.id]));
    const { name: writer, id } = yield* f.start(Process.Name.make("writer" + n));
    const request = "push" + n;
    const at = { project: f.project, repository, branch: source, name: writer, id, request };
    const append = (to: string, type: string, body: Schema.JsonObject) =>
      f.runner.append(to, EntryId.make(type + n), { type, body: { _tag: type, ...at, ...body } });
    yield* f.runner.append(asksOf(InboxLedger.streamOf(writer)), EntryId.make(request), {
      type: "addressed",
      body: {
        to: { name: writer, id, computer: f.computer, room: f.room },
        send: { issuer: owner, local: request },
        senders: [{ ...f.guest }],
        message: { _tag: "ask" },
      },
    });
    const asked = { content: "content", program: "changerequest", version: "v", job: owner };
    const rest = { target: "main", title: null, branchIs: "held", parent: root.id, edit: null };
    yield* append(outcomes, "asked", { ...asked, turn: "t", senders: [], ...rest, commits: [] });
    yield* append(outcomes, "settled", { step: 1, commit, recovered: false });
    const answering = (said: Exclude<typeof answer, undefined>) =>
      append(outcomes, "answered", {
        content: "content",
        answer:
          said === "moved"
            ? { _tag: said, expected: commit, found: null, head: null }
            : { _tag: "pushed", change: change.number, ...said, commit, account: "bot" },
        cause: null,
      });
    if (answer) yield* answering(answer);
    return { answer: (said: Exclude<typeof answer, undefined>) => Effect.orDie(answering(said)) };
  }, Effect.orDie);
  const row = {
    subject: "program:fabrika/deliver",
    relation: "queuer",
    object: `queue:${repository}`,
  } as const;
  const bindingOf = (
    { n, c1, job }: Site,
    kind: "ready" | "observe" = "ready",
    over: Partial<Binding> = {},
  ): Binding => ({
    project: f.project,
    computer: f.computer,
    room: f.room,
    senders: [f.guest],
    name: job.name,
    id: job.id,
    entry,
    repository,
    request: EntryId.make(kind + n),
    relationships: [row],
    message: { _tag: kind, data: { commit: c1 } },
    ci: [],
    within: (_view, job, process) => Result.succeed(inside.get(job)?.has(process) ?? false),
    ...over,
  });
  /** One look of a fresh binding over a fresh host, as a computer that just started makes it. */
  const look = (b: Binding, ask: unknown = b.message, kept?: Local) =>
    Effect.suspend(() => {
      const made = kept ?? hosts();
      return Deliveries.bind(b)
        .look(ask)
        .pipe(
          Effect.provideService(Ledger, log),
          Effect.provideService(QueueHosts, made),
          Effect.tap(() => TestClock.adjust("1 second")),
        );
    });
  const rows = read(f.runner, stream).pipe(Effect.orDie);
  const stateOf = (request: string) =>
    db
      .prepare("SELECT row ->> '$._tag' AS state FROM queue_entries WHERE request = ?")
      .get(request)?.["state"] as Shown | undefined;
  return {
    ...f,
    entry,
    row,
    main,
    root: root.id,
    git,
    host,
    log,
    hosts,
    meet,
    calls: () => calls,
    /** How many requests the last plan's looks sent. */
    sends: () => sent.length,
    /** How many withdrawals the last plan's looks sent. */
    outs: () => outs,
    publish,
    commit,
    push,
    headOf,
    hold,
    setRule,
    check,
    approve,
    dismiss,
    site,
    bindingOf,
    look,
    rows,
    /** How many tries are saved of every delivery together. */
    tries: Effect.map(rows, (all) => all.filter(({ type }) => type === "asked").length),
    /** The host's own merge of the next entry: the merge commit, or none. */
    merge: queue.merge(repository).pipe(
      Effect.orDie,
      Effect.map((made) => Option.getOrUndefined(made)?.mergedAs),
    ),
    /**
     * The host's merge of the next entry, whose process dies as it moves `main`: before the move, or just after it. The move itself may
     * land later.
     */
    mergeHalf: Effect.fnUntraced(function* (moves: boolean) {
      let late: Effect.Effect<unknown, unknown> = Effect.die("no merge began");
      const dying = {
        ...git,
        moveRef: (move: Parameters<typeof git.moveRef>[0]) => {
          if (move.ref !== Ref.toRef(main)) return git.moveRef(move);
          late = git.moveRef(move);
          return Effect.andThen(moves ? git.moveRef(move) : Effect.void, Effect.die("killed"));
        },
      };
      const half = Context.get(yield* hostOf(account(7, "bot"), dying), Local.Queue);
      expect(Exit.isFailure(yield* Effect.exit(half.merge(repository)))).toBe(true);
      return { late: Effect.suspend(() => Effect.exit(late)) };
    }),
    /**
     * The host's merge turn over one change's entry, stopped at a place. `go` lets it run on, to its end or until it dies, and answers once it did.
     * One that dies late runs on to its move, which `late` lands if `main` is still where the move saw it.
     */
    turn: Effect.fnUntraced(function* (
      { change }: Site,
      entry: string,
      place: (typeof turnPlaces)[number],
      how: "ends" | "dies" | "dies late",
    ) {
      const [stopped, gone] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()];
      let late: Effect.Effect<unknown, unknown> = Effect.void;
      let sets = 0;
      /** Whether the host's own row ever said that this merge had begun. */
      let began = false;
      const see = Effect.sync(() => {
        began ||= stateOf(entry) === "Merging";
      });
      const stop = (at: (typeof turnPlaces)[number]) =>
        Effect.suspend(() =>
          at !== place
            ? see
            : see.pipe(
                Effect.andThen(Deferred.succeed(stopped, undefined)),
                Effect.andThen(Deferred.await(gone)),
                Effect.andThen(how === "dies" ? Effect.die("killed") : Effect.void),
              ),
        );
      const own = `refs/changes/${change.number}`;
      const hooked: typeof git = {
        ...git,
        readRefs: (under) =>
          Effect.suspend(() => {
            if (under !== own) return git.readRefs(under);
            return Effect.andThen(++sets === 2 ? stop("save") : Effect.void, git.readRefs(under));
          }),
        writeCommit: (...asked) => Effect.andThen(stop("look"), git.writeCommit(...asked)),
        moveRef: (move) => {
          if (move.ref !== Ref.toRef(main)) return git.moveRef(move);
          late = git.moveRef(move);
          return stop("second look").pipe(
            Effect.andThen(
              how === "dies late" && place !== "move" ? Effect.die("killed") : git.moveRef(move),
            ),
            Effect.andThen(stop("move")),
            Effect.andThen(how === "dies late" ? Effect.die("killed") : Effect.void),
          );
        },
      };
      const turning = Context.get(yield* hostOf(account(7, "bot"), hooked), Local.Queue);
      const run = Effect.andThen(stop("nothing"), turning.merge(repository));
      const fiber = yield* Effect.forkScoped(run);
      yield* Deferred.await(stopped);
      let isDead = false;
      return {
        go: Effect.gen(function* () {
          yield* Deferred.succeed(gone, undefined);
          isDead = Exit.isFailure(yield* Fiber.await(fiber));
          yield* see;
        }),
        late: Effect.suspend(() => Effect.exit(late)),
        began: () => began,
        isDead: () => isDead,
      };
    }),
    /** What the host's row says of the entry that a request made. A delivery that takes out its own unused name leaves a row of that name too. */
    stateOf,
    /** Every request that was sent and never arrived reaches the host now. Answers what the host said to each. */
    arrive: Effect.suspend(() =>
      Effect.forEach(adrift.splice(0), (write) => Effect.exit(queueWriter.write(write))),
    ),
    /** Takes the entry of a request out past `Deliveries`, by this account. */
    takeOut: (change: Id, commit: CommitId, entry: string, by: HostAccount.HostAccount) =>
      hostOf(by).pipe(
        Effect.flatMap((made) =>
          Context.get(made, CodeHost.WithdrawWriter).write(
            Write.Write.withdraw({ request: "by hand " + ++serial, change, commit, entry }),
          ),
        ),
        Effect.orDie,
      ),
    /** From now on the host cannot say who took the entry of this request out. */
    forget: (request: string) => {
      const made = db
        .prepare(
          "UPDATE queue_entries SET row = json_set(row, '$.request', NULL, '$.account', NULL) WHERE row ->> '$.entry.request' = ?",
        )
        .run(request);
      expect(made.changes).toBe(1);
    },
    /** Queues a commit past `Deliveries`, as a person does on the host's own page. */
    enqueue: (change: Id, expected: CommitId, request = "by hand " + ++serial) =>
      queueWriter
        .write(
          Write.Write.queue({ request, change, expected, terms: { rule, ci: [".github/**"] } }),
        )
        .pipe(Effect.orDie),
    /** The request id of the entry that waits for a change. */
    requestOf: (change: Id) =>
      Effect.map(
        Effect.orDie(queue.read(change)),
        (found) => Option.getOrUndefined(found)?.request,
      ),
    /** Every entry the host keeps of a change, waiting or merged, as its file says. */
    entries: (change: Id) =>
      db.prepare("SELECT row FROM queue_entries WHERE number = ?").all(change.number).length,
    /** Whether an entry of this commit waits at the host, or its merge is under way. */
    waits: (change: Id, commit: CommitId) =>
      db
        .prepare(
          "SELECT row FROM queue_entries WHERE number = ? AND row ->> '$.entry.commit' = ? AND row ->> '$._tag' IN ('Queued', 'Merging')",
        )
        .all(change.number, commit).length > 0,
    lose: f.grant(f.room, "user", f.them, "Delete").pipe(Effect.orDie),
    regain: f.grant(f.room, "user").pipe(Effect.orDie),
  };
}, Effect.provide(Digest.layerWebCrypto));

/** The look ended with no answer: it waits, or the plan killed the process. */
export const pending = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.isFailure(exit) && /Pending|killed/u.test(String(exit.cause));
export const reasonOf = <A, R>(
  effect: Effect.Effect<A, { readonly _tag: string; readonly reason?: string }, R>,
) => Effect.map(Effect.flip(effect), (error) => error.reason ?? error._tag);
