// What the queue process laws share: a build host's real file that the test tells builds to, a real local code host over memory Git, and
// one queue process at a time whose clock, calls and death the test holds. What the checks should say comes from `modelOf`, a list of what
// was told, never from the process.
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

import { Build, Errors as BuildErrors } from "@kalfa/ci";
import * as Builds from "@kalfa/ci/local";
import {
  ChangeRequest,
  ChangeRequests,
  Check,
  CodeHost,
  Errors,
  HostAccount,
  Read,
  RefRule,
  RepositoryPath,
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
import { fromNodeSqlite } from "@kalfa/ledger/sqlite";
import {
  Arbitrary,
  Clock,
  Context,
  Deferred,
  Duration,
  Effect,
  Fiber,
  Layer,
  Logger,
  Redacted,
  Result,
  Schema,
} from "effect";
import { Digest } from "effect/crypto";

import type { ProjectRows } from "./LocalSettings.ts";
import { serveQueue } from "./QueueProcess.ts";

export const between = (minimum: number, maximum: number): Arbitrary.Arbitrary<number> =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));
export const pick = <const A>(choices: ReadonlyArray<A>): Arbitrary.Arbitrary<A> =>
  between(0, choices.length - 1).pipe(Arbitrary.map((index) => choices[index]!));

export const repository = RepositoryPath.RepositoryPath.make("local/try");
export const main = Ref.BranchName.make("main");
const job = Build.JobName.make;
export const [lint, tests] = [job("lint"), job("tests")];
/** The jobs that count. `review` runs too and does not count: it is also the name of an agent's own check. */
const required = [lint, tests] as const;
const review = job("review");
/** What a build may be asked to run, and whether it covers what counts. */
export const LISTS = {
  equal: [lint, tests],
  wider: [review, tests, lint],
  narrower: [lint],
  other: [review],
} as const;

const gitSettings = Schema.decodeUnknownSync(GitSettings.Settings)({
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
const account = new HostAccount.HostAccount({
  id: HostAccount.AccountId.make(7),
  name: "bot",
});

// Every step of a law ends before the next one starts, so no hash may wait on another thread.
const hash = (algorithm: { readonly name: string }, data: Uint8Array) =>
  createHash(algorithm.name.replace("-", "")).update(data);
const digest = Layer.succeed(Digest.Digest, {
  digest: (algorithm, data) => Effect.sync(() => new Uint8Array(hash(algorithm, data).digest())),
  digestHex: (algorithm, data) => Effect.sync(() => hash(algorithm, data).digest("hex")),
});

export const commands = new Map([
  [lint, ["pnpm", "lint"] as const],
  [tests, ["pnpm", "test"] as const],
]);
export const rule: RefRule.RefRule = {
  checks: required.map((name) => Check.CheckName.make(name)),
  needs: [],
};
export const rows: ProjectRows = {
  required,
  commands,
  rules: new Map([[main, rule]]),
  accounts: { project: account, people: new Map() },
  budget: 0,
};

/** How a build stands, as the test tells it. */
type Ending = "running" | "passed" | "lint red" | "tests red" | "review red" | "canceled";
export interface Told {
  readonly build: number;
  readonly commit: number;
  readonly list: keyof typeof LISTS;
  readonly state: Ending;
}

const verdictOf = (name: string, state: Ending) => (state === name + " red" ? "failed" : "passed");
/** What each check of a commit must say after these rows: by the newest build, by its first row, that was asked for every job that counts. */
const modelOf = (told: ReadonlyArray<Told>, commit: number): Record<string, string> => {
  const builds = [...new Set(told.map(({ build }) => build))];
  const covering = builds.filter((build) => {
    const row = told.find((each) => each.build === build)!;
    return row.commit === commit && (row.list === "equal" || row.list === "wider");
  });
  const newest = covering.at(-1);
  if (newest === undefined) return {};
  const { state } = told.findLast((each) => each.build === newest)!;
  const word = (name: string) =>
    state === "running"
      ? "Pending"
      : state === "canceled"
        ? "None"
        : verdictOf(name, state) === "passed"
          ? "Passed"
          : "Failed";
  return { lint: word("lint"), tests: word("tests") };
};

export const build = (id: number) => Build.buildFor(Build.RequestId.make("build" + id));

/** A history: builds of three commits, each one's end some builds after its start or never, cut into the pieces the test tells at once. */
export const histories = Arbitrary.array(
  Arbitrary.all({
    commit: between(0, 2),
    list: pick(["equal", "wider", "equal", "narrower", "other"]),
    state: pick(["running", "passed", "passed", "lint red", "tests red", "review red", "canceled"]),
    late: between(0, 3),
    size: between(1, 4),
  }),
  { minLength: 1, maxLength: 8 },
).pipe(
  Arbitrary.map((drawn) => {
    const timed = drawn.flatMap(
      ({ commit, list, state, late }, build): (Told & { at: number })[] => [
        { build, commit, list, state: "running", at: 2 * build },
        ...(state === "running"
          ? []
          : [{ build, commit, list, state, at: 2 * (build + late) + 1 }]),
      ],
    );
    const told = timed
      .toSorted((a, b) => a.at - b.at)
      .map(({ build, commit, list, state }): Told => ({ build, commit, list, state }));
    const pieces: Told[][] = [];
    for (const { size } of drawn) if (told.length > 0) pieces.push(told.splice(0, size));
    if (told.length > 0) pieces.push(told);
    return pieces;
  }),
);

/** One call of the process to a file: its name, and for a check what it wrote. */
type Call = "commands" | "history" | "rule" | "set rule" | "checks" | "post" | "merge";
/** What the process meets until told otherwise. A point is a call, counted from 0 since `meet`. */
interface Plan {
  /** Dies at this call: before it reaches the file, or once it has landed. */
  readonly kill?: { readonly at: number; readonly when: "before" | "after" };
  /** This call lands and its reply is lost. */
  readonly lose?: number;
  /** Every such call fails, and nothing lands. */
  readonly down?: Call;
  /** What other processes do just after each call. */
  readonly alongside?: (nth: number) => void;
}

const secret = { cause: Redacted.make("private") };

export const world = Effect.gen(function* () {
  const open = Effect.acquireRelease(
    Effect.sync(() => new DatabaseSync(":memory:")),
    (db) => Effect.sync(() => db.close()),
  );
  const file = (path: string, text: string): [Path, Git.File] => [
    Path.make(path),
    { mode: "100644", content: new TextEncoder().encode(text) },
  ];
  let store = Git.empty;
  const add = Effect.fnUntraced(function* (
    message: string,
    parents: readonly CommitId[],
    ...files: (readonly [Path, Git.File])[]
  ) {
    const tree = yield* Git.tree(store, new Map([file("README", "tea\n"), ...files]));
    const made = yield* Git.commit({
      tree: tree.id,
      parents,
      author: seeder,
      committer: seeder,
      message,
    });
    store = Result.getOrThrow(Git.add(tree.store, made));
    return made.id;
  });
  const base = yield* add("base", []);
  // The first two hold the same files.
  const commits = [
    yield* add("c0", [base], file("notes.md", "one\n")),
    yield* add("c1", [base], file("notes.md", "one\n")),
    yield* add("c2", [base], file("notes.md", "two\n")),
  ] as const;
  const branches = commits.map((id, at) => [Ref.BranchName.make("work/" + at), id] as const);
  for (const [name, id] of [[main, base] as const, ...branches])
    store = Result.getOrThrow(Git.point(store, Ref.toRef(name), id));
  const git = Context.get(yield* Layer.build(Git.layer(store, gitSettings)), Repository);
  const buildFile = yield* open;
  const builds = fromNodeSqlite(buildFile);
  const history = yield* Builds.history({ database: builds });
  const changeFile = yield* open;
  const local = yield* Layer.build(
    Local.layer({
      database: fromNodeSqlite(changeFile),
      repositories: new Map([[repository, git]]),
      writer: account,
      settings: { most: Settings.Most.make(1000), pollInterval: "1 second" },
    }),
  );
  const host = Context.get(local, CodeHost.CodeHost);
  const writer = Context.get(local, CodeHost.PostCheckWriter);
  const queue = Context.get(local, Local.Queue);
  const rules = Context.get(local, Local.RefRules);

  const told: Told[] = [];
  const at = "2026-12-22T00:00:00.000Z";
  /** Saves a build's state as the build host does. */
  const tell = (row: Told) => {
    const id = build(row.build);
    const commit = commits[row.commit]!;
    const jobs = LISTS[row.list];
    const ended = row.state !== "running" && row.state !== "canceled";
    const verdicts = Object.fromEntries(jobs.map((name) => [name, verdictOf(name, row.state)]));
    const evidence = {
      request: { build: id, commit, jobs },
      ...(ended ? { actual: commit } : {}),
      outcomes: ended
        ? Object.fromEntries(
            jobs.map((name) => [
              name,
              { _tag: "Exited", code: verdicts[name] === "passed" ? 0 : 3 },
            ]),
          )
        : {},
      state: {
        _tag: ended ? "HostEnded" : row.state === "canceled" ? "HostCanceled" : "HostRunning",
        build: id,
        at,
        ...(ended ? { jobs: verdicts } : {}),
      },
    };
    told.push(row);
    buildFile
      .prepare("INSERT INTO changes(id,evidence) VALUES(?,?)")
      .run(id, JSON.stringify(evidence));
    return evidence;
  };
  const serves = (runs: ReadonlyMap<string, ReadonlyArray<string>>) =>
    buildFile
      .prepare("INSERT OR REPLACE INTO host VALUES(1,?)")
      .run(JSON.stringify(Object.fromEntries(runs)));

  let plan: Plan = {};
  let count = 0;
  let calls: Call[] = [];
  /** Each check write that landed: what it changed, by commit, or nothing at all. */
  let landed: { commit: number; name: string; state: string }[][] = [];
  let logs: string[] = [];
  /** How many calls came before each time it said that it is ready. */
  let readies: number[] = [];
  let go = yield* Deferred.make<void>();
  let event = yield* Deferred.make<"waits" | "dies">();
  const meet = (next: Plan) => {
    plan = next;
    count = 0;
  };
  const around = <A, E, R, F>(call: Call, effect: Effect.Effect<A, E, R>, lost: F) =>
    Effect.gen(function* () {
      const nth = count++;
      calls.push(call);
      const dies = Effect.andThen(Deferred.succeed(event, "dies"), Effect.never);
      if (plan.down === call) return yield* Effect.fail(lost);
      if (plan.kill?.at === nth && plan.kill.when === "before") return yield* dies;
      const answer = yield* effect;
      plan.alongside?.(nth);
      if (plan.kill?.at === nth) return yield* dies;
      if (plan.lose === nth) return yield* Effect.fail(lost);
      return answer;
    });
  const noRead = new Errors.HostUnavailable(secret);
  const noWrite = new Errors.WriteMayHaveApplied(secret);
  const checksOf = (commit: CommitId) =>
    host
      .get(Read.Read.checks(repository, commit))
      .pipe(
        Effect.map(({ checks }) =>
          Object.fromEntries(checks.map(({ name, state }): [string, string] => [name, state])),
        ),
      );
  /** Every commit's checks, as the host itself holds them. */
  const all = Effect.forEach(commits, checksOf);
  const services = Context.make(CodeHost.CodeHost, {
    ...host,
    get: (read) => around("checks", host.get(read), noRead),
  }).pipe(
    Context.add(CodeHost.PostCheckWriter, {
      write: (ask) =>
        around(
          "post",
          Effect.gen(function* () {
            const before = yield* Effect.orDie(all);
            const made = yield* writer.write(ask);
            const after = yield* Effect.orDie(all);
            landed.push(
              after.flatMap((checks, commit) =>
                Object.entries(checks)
                  .filter(([name, state]) => before[commit]![name] !== state)
                  .map(([name, state]) => ({ commit, name, state })),
              ),
            );
            return made;
          }),
          noWrite,
        ),
    }),
    Context.add(Local.Queue, {
      ...queue,
      merge: (path) => around("merge", queue.merge(path), noWrite),
    }),
    Context.add(Local.RefRules, {
      read: (...args) => around("rule", rules.read(...args), noRead),
      set: (...args) => around("set rule", rules.set(...args), noWrite),
    }),
  );
  const hostError = new BuildErrors.HostError();
  const logger = Logger.make(({ message }) => {
    logs.push(
      [message]
        .flat()
        .map((part) => (typeof part === "string" ? part : JSON.stringify(part)))
        .join(" "),
    );
  });

  /** Starts a queue process of its own on the same files, and waits until it waits, dies or ends. */
  const start = Effect.fnUntraced(function* (project: ProjectRows = rows) {
    const clock = yield* Clock.Clock;
    event = yield* Deferred.make<"waits" | "dies">();
    go = yield* Deferred.make<void>();
    const fiber = yield* serveQueue({
      repository,
      rows: project,
      history: {
        after: (position) => around("history", history.after(position), hostError),
        commands: around("commands", history.commands, hostError),
      },
      poll: Duration.seconds(1),
      ready: Effect.sync(() => void readies.push(calls.length)),
    }).pipe(
      Effect.provideContext(services),
      Effect.provideService(Clock.Clock, {
        ...clock,
        sleep: () =>
          Effect.suspend(() =>
            Effect.andThen(Deferred.succeed(event, "waits"), Deferred.await(go)),
          ),
      }),
      Effect.provide(Logger.layer([logger])),
      Effect.forkScoped,
    );
    const next = Effect.suspend(() =>
      Effect.raceFirst(
        Deferred.await(event),
        Fiber.await(fiber).pipe(Effect.map((exit) => ({ ended: exit }))),
      ),
    );
    return {
      first: yield* next,
      /** Ends its wait, and waits until it waits again, dies or ends. */
      step: Effect.gen(function* () {
        const wake = go;
        event = yield* Deferred.make<"waits" | "dies">();
        go = yield* Deferred.make<void>();
        yield* Deferred.succeed(wake, undefined);
        return yield* next;
      }),
      stop: Fiber.interrupt(fiber),
    };
  });

  /** Opens a change of this commit, and asks the host to queue it under the rule it holds. */
  const enqueue = Effect.fnUntraced(function* (commit: number) {
    const { id } = yield* ChangeRequests.open(
      repository,
      new ChangeRequest.OpenAsk({
        source: { repository, name: branches[commit]![0] },
        target: main,
        title: "tea",
        description: "",
        draft: false,
      }),
    );
    yield* CodeHost.QueueWriter.use((ask) =>
      ask.write(
        Write.Write.queue({
          request: "ask" + commit,
          change: id,
          expected: commits[commit]!,
          terms: { rule, ci: [".github/**"] },
        }),
      ),
    );
    return id;
  }, Effect.provideContext(local));
  const headOf = (name: Ref.BranchName) =>
    git
      .readRefs(Ref.toRef(name))
      .pipe(Effect.map((refs) => refs.find((each) => each.name === Ref.toRef(name))!.commit));

  return {
    base,
    commits,
    git,
    /** The build host's file. */
    builds,
    rules,
    told,
    tell,
    serves,
    meet,
    start,
    enqueue,
    head: headOf(main),
    /** What the project looks at when it starts. */
    hosts: { repository, commands: history.commands, rules },
    all,
    /** What every commit's checks must be now. */
    expected: () => commits.map((_id, commit) => modelOf(told, commit)),
    /** What happened since the last ask. */
    take: () => {
      const taken = { calls, landed, logs, readies };
      calls = [];
      landed = [];
      logs = [];
      readies = [];
      return taken;
    },
    /** One row of the build host's file no longer reads. */
    damage: () => buildFile.exec("UPDATE changes SET evidence='{}' WHERE position=1"),
  };
}).pipe(Effect.provide(digest));
