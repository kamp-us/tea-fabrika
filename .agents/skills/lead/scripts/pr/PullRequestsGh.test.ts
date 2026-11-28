import { describe, expect, it } from "@effect/vitest";
import { Recorder, runsFor } from "@kampus/vitest";
import { Effect, Layer, Result, Schema, Sink, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { PullRequests } from "./PullRequests.ts";
import * as Recorded from "./PullRequestsGh.fixture.ts";
import * as PullRequestsGh from "./PullRequestsGh.ts";

const text = { title: 'T1131: exact "title"', body: "First line.\n\nSecond line." };

const handle = (code: number, out = "https://github.com/owner/repo/pull/71\n") =>
  ChildProcessSpawner.makeHandle({
    pid: ChildProcessSpawner.ProcessId(1),
    exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(code)),
    isRunning: Effect.succeed(false),
    kill: () => Effect.die("fixture never signals a process"),
    stdin: Sink.drain,
    stdout: Stream.make(new TextEncoder().encode(out)),
    stderr: Stream.empty,
    all: Stream.empty,
    getInputFd: () => Sink.drain,
    getOutputFd: () => Stream.empty,
    unref: Effect.succeed(Effect.void),
  });

const layers = (code: number) => {
  const spawner = Recorder.layer(ChildProcessSpawner.ChildProcessSpawner, {
    spawn: () => Effect.succeed(handle(code)),
  });

  return Layer.merge(spawner, PullRequestsGh.layer("owner/repo", ".").pipe(Layer.provide(spawner)));
};

const commandArgs = (command: ChildProcess.StandardCommand) => command.args.map(String);

describe("PullRequestsGh draft actor selection", () => {
  it.effect.prop(
    "property: agent branches use the bot route; other branches keep the CLI actor and exact text",
    { branch: Schema.Literals(["fabrikalfa/task", "person/task", "fabrikalfa-wrong/task"]) },
    ({ branch }) =>
      Effect.gen(function* () {
        const prs = yield* PullRequests;
        expect(yield* prs.draft(branch, text, "a".repeat(40))).toBe(71);
        const calls = yield* Recorder.calls(ChildProcessSpawner.ChildProcessSpawner, "spawn");
        expect(calls).toHaveLength(1);
        const command = calls[0]?.[0];

        if (command === undefined || !ChildProcess.isStandardCommand(command)) {
          return yield* Effect.die("expected one command");
        }

        if (branch.startsWith("fabrikalfa/")) {
          expect(command.command).toBe("node");
          expect(commandArgs(command)).toEqual([
            expect.stringMatching(/\/botpush\.mjs$/),
            "--draft",
            "owner/repo",
            branch,
            "a".repeat(40),
          ]);
          const input = command.options.stdin;

          if (!Stream.isStream(input)) {
            return yield* Effect.die("bot text must travel on stdin");
          }

          expect(yield* Stream.mkString(Stream.decodeText(input))).toBe(JSON.stringify(text));
        } else {
          expect(command.command).toBe("gh");
          expect(commandArgs(command)).toEqual([
            "pr",
            "create",
            "-R",
            "owner/repo",
            "--draft",
            "--base",
            "main",
            "--head",
            branch,
            "--title",
            text.title,
            "--body",
            text.body,
          ]);
        }
      }).pipe(Effect.provide(layers(0))),
  );

  // scenario: auth/HTTP refusal stays one failed bot call; no personal-actor recovery follows.
  it.effect("scenario: a refused bot draft fails without a CLI fallback", () =>
    Effect.gen(function* () {
      const prs = yield* PullRequests;
      const error = yield* Effect.flip(prs.draft("fabrikalfa/task", text, "a".repeat(40)));
      expect(error.reason).toContain("bot draft exited 1");
      const calls = yield* Recorder.calls(ChildProcessSpawner.ChildProcessSpawner, "spawn");
      expect(calls).toHaveLength(1);
      expect(calls[0]?.[0]).toMatchObject({ command: "node" });
    }).pipe(Effect.provide(layers(1))),
  );
});

describe("PullRequestsGh merge queue read", () => {
  const queueLayers = (out: string) => {
    const spawner = Recorder.layer(ChildProcessSpawner.ChildProcessSpawner, {
      spawn: () => Effect.succeed(handle(0, out)),
    });

    return Layer.merge(spawner, PullRequestsGh.layer("owner/repo", ".").pipe(Layer.provide(spawner)));
  };

  const entries = JSON.stringify({
    data: {
      repository: {
        mergeQueue: {
          entries: {
            nodes: [
              { state: "AWAITING_CHECKS", pullRequest: { number: 1922 } },
              { state: "QUEUED", pullRequest: { number: 1930 } },
            ],
          },
        },
      },
    },
  });

  // Plants: read another branch than main; read a repo with no queue (`mergeQueue` null) as a failure, so an admin merge could never run there.
  it.effect("scenario: the queue for main reads as its entries, first in line first, and no queue reads as none", () =>
    Effect.gen(function* () {
      const prs = yield* PullRequests;

      expect(yield* prs.queue).toEqual([
        { number: 1922, state: "AWAITING_CHECKS" },
        { number: 1930, state: "QUEUED" },
      ]);

      const calls = yield* Recorder.calls(ChildProcessSpawner.ChildProcessSpawner, "spawn");
      const command = calls[0]?.[0];

      if (command === undefined || !ChildProcess.isStandardCommand(command)) {
        return yield* Effect.die("expected one command");
      }

      expect(commandArgs(command)).toEqual([
        "api",
        "graphql",
        "-f",
        expect.stringMatching(/^query=.*mergeQueue\(branch: "main"\)/s),
        "-F",
        "owner=owner",
        "-F",
        "name=repo",
      ]);
    }).pipe(Effect.provide(queueLayers(entries))),
  );

  it.effect("scenario: a repo whose main has no merge queue reads as an empty one", () =>
    Effect.gen(function* () {
      expect(yield* (yield* PullRequests).queue).toEqual([]);
    }).pipe(Effect.provide(queueLayers(JSON.stringify({ data: { repository: { mergeQueue: null } } })))),
  );

  it.effect("scenario: an answer in a shape we do not read fails, never reads as an empty queue", () =>
    Effect.gen(function* () {
      expect((yield* Effect.flip((yield* PullRequests).queue))._tag).toBe("PullRequestsError");
    }).pipe(Effect.provide(queueLayers('{"errors":[{"message":"nope"}]}'))),
  );
});

describe("PullRequestsGh merged read", () => {
  const listLayers = (out: string) => {
    const spawner = Recorder.layer(ChildProcessSpawner.ChildProcessSpawner, {
      spawn: () => Effect.succeed(handle(0, out)),
    });

    return Layer.merge(spawner, PullRequestsGh.layer("owner/repo", ".").pipe(Layer.provide(spawner)));
  };

  const listed = JSON.stringify([
    {
      number: 2317,
      body: "Done.\nfabrika close ticket 1307",
      mergeCommit: { oid: "a".repeat(40) },
      mergedAt: "2026-11-26T00:00:00Z",
    },
    { number: 2318, body: "", mergeCommit: null, mergedAt: "2026-11-26T01:00:00Z" },
  ]);

  /** The arguments `gh pr list` gets for a merged read of `scan` pull requests. */
  const mergedArgs = (scan: number): ReadonlyArray<string> => [
    "pr",
    "list",
    "-R",
    "owner/repo",
    "--state",
    "merged",
    "--base",
    "main",
    "--search",
    "sort:updated-desc",
    "--limit",
    String(scan),
    "--json",
    "number,body,mergeCommit,mergedAt",
  ];

  // Plant: read open pull requests, count a row with no merge commit, or read a shape it does not know as none.
  it.effect(
    "scenario: merged asks for the newest merges into main with their descriptions and merge commits, and drops a row with no merge commit",
    () =>
      Effect.gen(function* () {
        expect(yield* (yield* PullRequests).merged(1000)).toEqual([
          {
            number: 2317,
            body: "Done.\nfabrika close ticket 1307",
            mergeCommit: "a".repeat(40),
            mergedAt: "2026-11-26T00:00:00Z",
          },
        ]);

        const calls = yield* Recorder.calls(ChildProcessSpawner.ChildProcessSpawner, "spawn");
        const command = calls[0]?.[0];

        if (command === undefined || !ChildProcess.isStandardCommand(command)) {
          return yield* Effect.die("expected one command");
        }

        expect(commandArgs(command)).toEqual(mergedArgs(1000));
      }).pipe(Effect.provide(listLayers(listed))),
  );

  // Plant: ask for one fixed count whatever the caller gives, so a scan other than the one given is read.
  it.effect.prop(
    "property: merged asks GitHub for exactly the scan it is given, for each scan from 1 to 1000",
    { scan: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1000 })) },
    ({ scan }) =>
      Effect.gen(function* () {
        yield* (yield* PullRequests).merged(scan);

        const calls = yield* Recorder.calls(ChildProcessSpawner.ChildProcessSpawner, "spawn");
        const command = calls[0]?.[0];

        if (command === undefined || !ChildProcess.isStandardCommand(command)) {
          return yield* Effect.die("expected one command");
        }

        expect(commandArgs(command)).toEqual(mergedArgs(scan));
      }).pipe(Effect.provide(listLayers(listed))),
  );

  it.effect("scenario: an answer in a shape we do not read fails", () =>
    Effect.gen(function* () {
      expect((yield* Effect.flip((yield* PullRequests).merged(200)))._tag).toBe("PullRequestsError");
    }).pipe(Effect.provide(listLayers('{"number":1}'))),
  );
});

// ---------------------------------------------------------------------------------------------------------
// The cloud route (.kalfa/quests/land-from-cloud-PLAN.md, laws P1 to P7): `view` reads the pull request by REST, and `ready` and
// `enqueue` fall back to the cloud session's routes when GitHub's GraphQL is refused. `gh` is a stand-in that answers each call as
// told and keeps every call in order: nothing here asks GitHub. H1, the real route, is the lead's own landing and is not here.
// ---------------------------------------------------------------------------------------------------------

type Said = { readonly code: number; readonly out?: string; readonly err?: string };

const saidHandle = ({ code, out = "", err = "" }: Said) =>
  ChildProcessSpawner.makeHandle({
    pid: ChildProcessSpawner.ProcessId(1),
    exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(code)),
    isRunning: Effect.succeed(false),
    kill: () => Effect.die("fixture never signals a process"),
    stdin: Sink.drain,
    stdout: Stream.make(new TextEncoder().encode(out)),
    stderr: Stream.make(new TextEncoder().encode(err)),
    all: Stream.empty,
    getInputFd: () => Sink.drain,
    getOutputFd: () => Stream.empty,
    unref: Effect.succeed(Effect.void),
  });

/** `gh`, as a stand-in: each call is answered from its own arguments, and kept in order. */
const standIn = (answer: (args: ReadonlyArray<string>) => Said) => {
  const spawner = Recorder.layer(ChildProcessSpawner.ChildProcessSpawner, {
    spawn: (command) =>
      Effect.succeed(saidHandle(answer(ChildProcess.isStandardCommand(command) ? command.args.map(String) : []))),
  });

  return Layer.merge(spawner, PullRequestsGh.layer("owner/repo", ".").pipe(Layer.provide(spawner)));
};

/** Every call `gh` was asked, as the program and its arguments. */
const asked = Effect.map(Recorder.calls(ChildProcessSpawner.ChildProcessSpawner, "spawn"), (calls) =>
  calls.map(([command]) =>
    ChildProcess.isStandardCommand(command) ? [command.command, ...command.args.map(String)] : ["not a command"],
  ),
);

/** The cases a property drew: the mutation box caps a property's count to `MUTATE_RUNS`, so a tally is read only after all of them. */
const capped = (runs: number) => Math.min(runs, Number(process.env.MUTATE_RUNS) || runs);

const tally = {
  P1: new Map<string, number>(),
  P3: new Map<string, number>(),
  P4: new Map<string, number>(),
  P5: new Map<string, number>(),
  P6: new Map<string, number>(),
  P2: new Map<string, number>(),
  P7: new Map<string, number>(),
};

const counted = (law: keyof typeof tally, kind: string): void => {
  tally[law].set(kind, (tally[law].get(kind) ?? 0) + 1);
};

const Num = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 99999 }));

const Sha = Schema.String.check(Schema.isPattern(/^[0-9a-f]{40}$/));

/** The REST pull request, as the keys we read of it. GitHub sends many more, which the recorded answers hold. */
const Rest = Schema.Struct({
  number: Num,
  state: Schema.Literals(["open", "closed"]),
  merged: Schema.Boolean,
  draft: Schema.Boolean,
  title: Schema.String,
  body: Schema.NullOr(Schema.String),
  merge_commit_sha: Schema.NullOr(Sha),
  mergeable: Schema.NullOr(Schema.Boolean),
  head: Schema.Struct({ ref: Schema.String, sha: Sha }),
  base: Schema.Struct({ ref: Schema.String }),
});

/** A REST answer for pull request `n` at head `sha`: open, or closed and merged, or closed and not merged. */
const restSaid = (n: number, sha: string, ending: "open" | "merged" | "closed" = "open"): Said => ({
  code: 0,
  out: JSON.stringify({
    number: n,
    state: ending === "open" ? "open" : "closed",
    merged: ending === "merged",
    draft: false,
    title: "T",
    body: "B",
    merge_commit_sha: ending === "merged" ? sha : null,
    mergeable: ending === "open" ? true : null,
    head: { ref: "fabrikalfa/x", sha },
    base: { ref: "main" },
  } satisfies typeof Rest.Encoded),
});

/** The one call `ready` or `enqueue` makes before any route, the arguments `gh` gets. */
const FIRST = {
  ready: (n: number) => ["gh", "pr", "ready", String(n), "-R", "owner/repo"],
  enqueue: (n: number, oid: string) => [
    "gh",
    "pr",
    "merge",
    String(n),
    "-R",
    "owner/repo",
    "--squash",
    "--match-head-commit",
    oid,
  ],
};

/**
 * The cloud routes as the proxy names them in its refusal (`Recorded.REFUSED`) and as the plan writes their calls: ready for
 * review, auto-merge on (squash, the queue's method) and off, and the one REST read of the pull request.
 */
const ROUTE = {
  ready: (n: number) => ["gh", "api", "-X", "POST", `repos/owner/repo/pulls/${n}/ccr/ready_for_review`],
  on: (n: number) => [
    "gh",
    "api",
    "-X",
    "PUT",
    `repos/owner/repo/pulls/${n}/ccr/auto_merge`,
    "-f",
    "merge_method=squash",
  ],
  off: (n: number) => ["gh", "api", "-X", "DELETE", `repos/owner/repo/pulls/${n}/ccr/auto_merge`],
  view: (n: number) => ["gh", "api", `repos/owner/repo/pulls/${n}`],
};

const isRoute = (call: ReadonlyArray<string>) => call.some((arg) => arg.includes("/ccr/"));

// What a failed first call prints. `refused` is the one line the cloud's proxy prints (Recorded.REFUSED); each other kind is a failure
// that is not it: an HTTP 403 from a REST URL, an HTTP 403 with no URL, a GraphQL error that is not a 403, no line at all, and a line
// that ends with the GraphQL URL but holds another status.
const KINDS = ["ok", "refused", "rest-403", "bare-403", "graphql-other", "silent", "wrong-status"] as const;

const NOISE = ["", "gh: a newer release is available", "Warning: something earlier", "  an indented line"] as const;

const GRAPHQL_OTHER = [
  "GraphQL: Pull request is in clean status (mergePullRequest)",
  "GraphQL: Pull request Auto merge is not allowed for this repository (enablePullRequestAutoMerge)",
  "GraphQL: Could not resolve to a PullRequest with the number of 7. (repository.pullRequest)",
] as const;

const First = Schema.Struct({
  kind: Schema.Literals(KINDS),
  code: Schema.Literals([1, 2, 4]),
  status: Schema.Literals([400, 401, 404, 422, 500, 502]),
  gql: Schema.Literals(GRAPHQL_OTHER),
  n: Num,
  before: Schema.Array(Schema.Literals(NOISE)).check(Schema.isMaxLength(3)),
  after: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2 })),
});

type FirstDraw = typeof First.Type;

/** The last line the first call printed that is not empty, and what the stand-in answers. */
const firstLine = (f: FirstDraw): string => {
  switch (f.kind) {
    case "refused":
      return Recorded.REFUSED;
    case "rest-403":
      return `HTTP 403: Resource not accessible by integration (https://api.github.com/repos/owner/repo/pulls/${f.n})`;
    case "bare-403":
      return "HTTP 403: Forbidden";
    case "graphql-other":
      return f.gql;
    case "wrong-status":
      return `HTTP ${f.status}: Not Found (https://api.github.com/graphql)`;
    case "silent":
    case "ok":
      return "";
  }
};

const firstSaid = (f: FirstDraw): Said =>
  f.kind === "ok"
    ? { code: 0, out: "done\n" }
    : {
        code: f.kind === "refused" ? 1 : f.code,
        err:
          f.kind === "silent"
            ? "\n".repeat(f.after)
            : [...f.before, firstLine(f), ...Array.from({ length: f.after }, () => "")].join("\n"),
      };

type Play = {
  readonly which: "ready" | "enqueue";
  readonly n: number;
  readonly oid: string;
  readonly first: Said;
  readonly route?: Said;
  readonly back?: Said;
  readonly del?: Said;
};

/** One `ready` or `enqueue` against the stand-in, and every call it made. */
const play = (p: Play) =>
  Effect.gen(function* () {
    const prs = yield* PullRequests;
    const result = yield* Effect.result(p.which === "ready" ? prs.ready(p.n) : prs.enqueue(p.n, p.oid));

    return { calls: yield* asked, result };
  }).pipe(
    Effect.provide(
      standIn((args) => {
        if (args[0] === "pr") {
          return p.first;
        }

        if (args[0] === "api" && isRoute(args)) {
          return args.includes("DELETE") ? (p.del ?? { code: 0 }) : (p.route ?? { code: 0, out: "{}" });
        }

        if (args[0] === "api" && args[1] === `repos/owner/repo/pulls/${p.n}`) {
          return p.back ?? restSaid(p.n, p.oid);
        }

        return { code: 0 };
      }),
    ),
  );

const failureReason = (result: Result.Result<unknown, { readonly reason: string }>): string | null =>
  Result.isFailure(result) ? result.failure.reason : null;

/** Today's words for a failed `gh pr` call: its program, first two arguments, exit code and last line. */
const worded = (which: "ready" | "enqueue", code: number, line: string) =>
  `gh pr ${which === "ready" ? "ready" : "merge"} exited ${code}: ${line}`;

// ---------------------------------------------------------------------------------------------------------
// P1: the REST view
// ---------------------------------------------------------------------------------------------------------

const P1_RUNS = runsFor({ fast: 200, full: 400 });

/** The `Detail` the plan's table gives a REST pull request, written from the table and not from the code. */
const expectedDetail = (p: typeof Rest.Type) => ({
  number: p.number,
  head: p.head.ref,
  oid: p.head.sha,
  base: p.base.ref,
  state: p.merged ? "MERGED" : p.state === "open" ? "OPEN" : "CLOSED",
  draft: p.draft,
  title: p.title,
  body: p.body ?? "",
  mergeCommit: p.merged ? p.merge_commit_sha : null,
  mergeable: p.mergeable === null ? "UNKNOWN" : p.mergeable ? "MERGEABLE" : "CONFLICTING",
});

describe("P1: the REST view", () => {
  // Plants, each run on a reference build in a scratch copy and undone: take the state from `.state` alone, so a merged pull request reads
  // CLOSED (a); give `mergeCommit` the `merge_commit_sha` always, so an open pull request's test merge reads as a merge (b); read every
  // closed pull request as MERGED (c); read a null `mergeable` as CONFLICTING (d); read `false` as UNKNOWN (e); keep a null body as null (f);
  // take `oid` from the branch name.
  it.effect.prop(
    "P1 property: for any REST pull request, `view` gives MERGED exactly when `merged`, the merge commit only then, CLOSED for a closed one that did not merge, UNKNOWN, CONFLICTING and MERGEABLE for a `mergeable` of null, false and true, and an empty body for a null one; every other key is copied",
    { pull: Rest },
    ({ pull }) =>
      Effect.gen(function* () {
        const seen = yield* (yield* PullRequests).view(pull.number);

        expect(seen).toEqual(expectedDetail(pull));

        counted("P1", "case");
        counted("P1", pull.merged ? (pull.state === "closed" ? "merged" : "merged-open") : `unmerged-${pull.state}`);

        if (!pull.merged && pull.state === "open" && pull.merge_commit_sha !== null) {
          counted("P1", "test-merge");
        }

        counted("P1", `mergeable-${pull.mergeable}`);
        counted("P1", pull.body === null ? "body-null" : "body-text");
      }).pipe(Effect.provide(standIn(() => ({ code: 0, out: JSON.stringify(pull) })))),
    { arbitrary: { seed: 241301, runs: P1_RUNS } },
  );
});

// ---------------------------------------------------------------------------------------------------------
// P2: the view's call, and a real answer
// ---------------------------------------------------------------------------------------------------------

const P2_RUNS = runsFor({ fast: 100, full: 200 });

/** Each key `view` needs, as a path into the answer, and whether leaving it out is itself a shape we do not read. */
const READ_KEYS = [
  ["number", true],
  ["state", true],
  ["merged", true],
  ["draft", true],
  ["title", true],
  ["head", true],
  ["head.ref", true],
  ["head.sha", true],
  ["base", true],
  ["base.ref", true],
  // These three may hold a null, and GitHub always sends the key: a value of another type is the shape we do not read.
  ["body", false],
  ["merge_commit_sha", false],
  ["mergeable", false],
] as const;

const JsonObject = Schema.Record(Schema.String, Schema.Json);

/** The recorded answer with the key at `path` left out, or set to an object, which no key we read takes. */
const spoiled = (text: string, path: string, damage: "leave out" | "bend"): string => {
  const change = (value: Schema.Json, keys: ReadonlyArray<string>): Schema.Json => {
    const [key, ...rest] = keys;

    if (key === undefined || !Schema.is(JsonObject)(value)) {
      return value;
    }

    return Object.fromEntries(
      Object.entries(value).flatMap(([name, inner]): ReadonlyArray<readonly [string, Schema.Json]> => {
        if (name !== key) {
          return [[name, inner]];
        }

        return rest.length > 0 ? [[name, change(inner, rest)]] : damage === "bend" ? [[name, {}]] : [];
      }),
    );
  };

  return JSON.stringify(change(Schema.decodeSync(Schema.fromJsonString(JsonObject))(text), path.split(".")));
};

describe("P2: the view's call and a real answer", () => {
  // Plants, each run on a reference build in a scratch copy and undone: read `head.label` for the branch (the vector's head is
  // `kamp-us:<branch>` then); read an answer we cannot decode as an open pull request; and, one at a time for each of the 13 keys read, leave
  // that key's check out of the decode, so a key left out or bent reads.
  it.effect(
    "P2 vector: `view` runs exactly `gh api repos/<repo>/pulls/<n>` and reads a real open and a real merged answer to the Detail written here",
    () =>
      Effect.gen(function* () {
        const open = yield* (yield* PullRequests).view(2413);
        const body: unknown = JSON.parse(Recorded.OPEN).body;

        expect(open).toEqual({
          number: 2413,
          head: "fabrikalfa/land-from-cloud",
          oid: "42675fa79a05b30efb9f237ae585cbe435b99118",
          base: "main",
          state: "OPEN",
          draft: true,
          title: "Plan: the cloud lead puts a reviewed pull request into the merge queue",
          body,
          mergeCommit: null,
          mergeable: "MERGEABLE",
        });
        expect(body).toEqual(expect.stringMatching(/^Draft plan, unsigned/));
        expect(yield* asked).toEqual([["gh", "api", "repos/owner/repo/pulls/2413"]]);
      }).pipe(Effect.provide(standIn(() => ({ code: 0, out: Recorded.OPEN })))),
  );

  it.effect(
    "P2 vector: a real merged answer reads as MERGED with its squash commit, and its null `mergeable` as UNKNOWN",
    () =>
      Effect.gen(function* () {
        const merged = yield* (yield* PullRequests).view(2409);

        expect(merged).toMatchObject({
          number: 2409,
          head: "fabrikalfa/kalfa-git-f21-flake",
          oid: "570ddeeb6b0ec2c80ed1cc054c033c35223a5bcb",
          base: "main",
          state: "MERGED",
          draft: false,
          title: "T1336 tests: F21 waits for a cut call to end instead of guessing after 50 yields",
          mergeCommit: "cb097b5d270f6262d5fcff72f8bf54c62b16849f",
          mergeable: "UNKNOWN",
        });
        expect(merged.body).toEqual(expect.stringMatching(/^## Summary/));
        expect(yield* asked).toEqual([["gh", "api", "repos/owner/repo/pulls/2409"]]);
      }).pipe(Effect.provide(standIn(() => ({ code: 0, out: Recorded.MERGED })))),
  );

  it.effect.prop(
    "P2 property: a real answer with any key we read left out, or bent to a type that key never takes, fails and never reads as a default",
    {
      real: Schema.Literals(["open", "merged"]),
      pick: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: READ_KEYS.length - 1 })),
      damage: Schema.Literals(["leave out", "bend"]),
    },
    ({ real, pick, damage }) => {
      const [path = "", droppable = false] = READ_KEYS[pick] ?? [];
      const spoilt = droppable ? damage : "bend";
      const text = spoiled(real === "open" ? Recorded.OPEN : Recorded.MERGED, path, spoilt);

      return Effect.gen(function* () {
        const failed = yield* Effect.flip((yield* PullRequests).view(7));

        expect(failed._tag).toBe("PullRequestsError");
        expect(yield* asked).toEqual([["gh", "api", "repos/owner/repo/pulls/7"]]);
        counted("P2", "case");
        counted("P2", real);
        counted("P2", `${path}:${spoilt}`);
      }).pipe(Effect.provide(standIn(() => ({ code: 0, out: text }))));
    },
    { arbitrary: { seed: 241302, runs: P2_RUNS } },
  );

  it.effect.prop(
    "P2 property: text that is no pull request, whatever `gh` exited with, fails",
    {
      text: Schema.Literals([
        "",
        "not json",
        "{}",
        "[]",
        "null",
        '"open"',
        "7",
        '{"number":7}',
        '{"state":"open","merged":false}',
      ]),
      code: Schema.Literals([0, 1]),
    },
    ({ text, code }) =>
      Effect.gen(function* () {
        const failed = yield* Effect.flip((yield* PullRequests).view(7));

        expect(failed._tag).toBe("PullRequestsError");
        expect(yield* asked).toEqual([["gh", "api", "repos/owner/repo/pulls/7"]]);
        counted("P2", "junk");
      }).pipe(Effect.provide(standIn(() => ({ code, out: text })))),
    { arbitrary: { seed: 241303, runs: P2_RUNS } },
  );
});

// ---------------------------------------------------------------------------------------------------------
// P3: the fallback
// ---------------------------------------------------------------------------------------------------------

const P3_RUNS = runsFor({ fast: 200, full: 400 });

describe("P3: the fallback", () => {
  // Plants, each run on a reference build in a scratch copy and undone: never fall back, on both commands or on one (g); fall back on any exit
  // but 0, on both or on one (h); send the route call for another pull request; run the route call twice; word a refusal that is not the
  // GraphQL one in other words than today's.
  it.effect.prop(
    "P3 property: `ready` and `enqueue` run their `gh pr` call first; on the GraphQL refusal they run exactly one route call for the same pull request; on any other failure they run nothing more and fail with gh's own line in today's words",
    { which: Schema.Literals(["ready", "enqueue"]), oid: Sha, ...First.fields },
    ({ which, oid, ...draw }) =>
      Effect.gen(function* () {
        const { calls, result } = yield* play({ which, n: draw.n, oid, first: firstSaid(draw) });
        const first = which === "ready" ? FIRST.ready(draw.n) : FIRST.enqueue(draw.n, oid);

        expect(calls[0]).toEqual(first);

        if (draw.kind === "ok") {
          expect(calls).toEqual([first]);
          expect(Result.isSuccess(result)).toBe(true);
        } else if (draw.kind === "refused") {
          expect(Result.isSuccess(result)).toBe(true);
          expect(calls[1]).toEqual(which === "ready" ? ROUTE.ready(draw.n) : ROUTE.on(draw.n));
          expect(calls.filter(isRoute)).toHaveLength(1);

          // The only call after the route is `enqueue`'s one read of the pull request (P4).
          expect(calls.slice(2)).toEqual(which === "ready" ? [] : [ROUTE.view(draw.n)]);
        } else {
          expect(calls).toEqual([first]);
          expect(failureReason(result)).toBe(worded(which, draw.code, firstLine(draw)));
        }

        counted("P3", "case");
        counted("P3", `${which}/${draw.kind}`);
      }),
    { arbitrary: { seed: 241304, runs: P3_RUNS } },
  );

  // Format: the routes' calls are text the proxy reads, and the proxy's own refusal names them. Plants, each run on a reference build in a
  // scratch copy and undone: the auto-merge call carries `--admin`; it asks `merge_method=merge`.
  it("P3 format: the route calls are the ones the proxy's refusal names, for the pull request and repository asked about, and the auto-merge call is a squash", () => {
    for (const [repo, n] of [
      ["owner/repo", 7],
      ["kamp-us/tea-fabrika", 2413],
    ] as const) {
      expect(PullRequestsGh.readyArgs(repo, n)).toEqual([
        "api",
        "-X",
        "POST",
        `repos/${repo}/pulls/${n}/ccr/ready_for_review`,
      ]);
      expect(PullRequestsGh.autoMergeArgs(repo, n)).toEqual([
        "api",
        "-X",
        "PUT",
        `repos/${repo}/pulls/${n}/ccr/auto_merge`,
        "-f",
        "merge_method=squash",
      ]);
    }

    // The proxy's refusal, recorded, names both routes in this form.
    expect(Recorded.REFUSED).toContain("PUT or DELETE /repos/{owner}/{repo}/pulls/{n}/ccr/auto_merge");
    expect(Recorded.REFUSED).toContain("POST /repos/{owner}/{repo}/pulls/{n}/ccr/ready_for_review");
  });
});

// ---------------------------------------------------------------------------------------------------------
// P4: the pin after the call
// ---------------------------------------------------------------------------------------------------------

const P4_RUNS = runsFor({ fast: 200, full: 400 });

const Back = Schema.Struct({
  n: Num,
  oid: Sha,
  other: Sha,
  head: Schema.Literals(["same", "moved"]),
  ending: Schema.Literals(["open", "merged", "closed"]),
});

/** The head the read-back finds: the one checked, or another that differs from it. */
const found = (oid: string, other: string, head: "same" | "moved") =>
  head === "same" ? oid : other === oid ? `${oid.slice(0, 39)}${oid.endsWith("0") ? "1" : "0"}` : other;

describe("P4: the pin after the call", () => {
  // Plants, each run on a reference build in a scratch copy and undone: skip the read-back, or read and ignore its head (i); run the DELETE on
  // every read-back, for a merged pull request too, or for any pull request that is not open (j); read the pull request twice; succeed
  // after a moved head; name only one of the two heads; send the DELETE for another pull request or with another method.
  it.effect.prop(
    "P4 property: after the auto-merge route, `enqueue` reads the pull request once; a moved head runs the DELETE and fails naming both heads; an unchanged head, or a merged pull request, runs no DELETE and succeeds",
    Back.fields,
    ({ n, oid, other, head, ending }) =>
      Effect.gen(function* () {
        const now = found(oid, other, head);

        const { calls, result } = yield* play({
          which: "enqueue",
          n,
          oid,
          first: { code: 1, err: `${Recorded.REFUSED}\n` },
          back: restSaid(n, now, ending),
        });

        const moved = head === "moved" && ending !== "merged";

        expect(calls.slice(0, 3)).toEqual([FIRST.enqueue(n, oid), ROUTE.on(n), ROUTE.view(n)]);
        expect(calls.filter((call) => call.join(" ") === ROUTE.view(n).join(" "))).toHaveLength(1);

        if (moved) {
          expect(calls).toEqual([FIRST.enqueue(n, oid), ROUTE.on(n), ROUTE.view(n), ROUTE.off(n)]);

          const reason = failureReason(result) ?? "";

          expect(Result.isFailure(result)).toBe(true);
          expect(reason).toContain(oid.slice(0, 7));
          expect(reason).toContain(now.slice(0, 7));
          expect(reason).not.toContain("may still be on");
        } else {
          expect(calls).toEqual([FIRST.enqueue(n, oid), ROUTE.on(n), ROUTE.view(n)]);
          expect(Result.isSuccess(result)).toBe(true);
        }

        counted("P4", "case");
        counted("P4", moved ? `moved-${ending}` : `kept-${ending}-${head}`);
      }),
    { arbitrary: { seed: 241305, runs: P4_RUNS } },
  );
});

// ---------------------------------------------------------------------------------------------------------
// P5: failures stay loud
// ---------------------------------------------------------------------------------------------------------

const P5_RUNS = runsFor({ fast: 100, full: 200 });

// What a route call prints when it fails: each is a failure with its own line, and the proxy's refusal itself is one of them, so a route
// that answers "GraphQL is refused" does not start another route call.
const ROUTE_LINES = [
  "HTTP 404: Not Found (https://api.github.com/repos/owner/repo/pulls/7/ccr/auto_merge)",
  "HTTP 422: Validation Failed (https://api.github.com/repos/owner/repo/pulls/7/ccr/auto_merge)",
  "HTTP 403: Forbidden",
  "",
  Recorded.REFUSED,
] as const;

describe("P5: failures stay loud", () => {
  // Plants, each run on a reference build in a scratch copy and undone: swallow the route's exit code, or ignore its failure and go on to the
  // read (k); report a failed route without its own line (k); report a failed DELETE as "auto-merge turned off again", swallow it, or drop its
  // line (l).
  it.effect.prop(
    "P5 property: a failed route call fails `ready` or `enqueue` with the route's own line and reads nothing after; a failed DELETE fails with \"auto-merge may still be on\" and the DELETE's line",
    {
      phase: Schema.Literals(["route on ready", "route on enqueue", "delete"]),
      n: Num,
      oid: Sha,
      other: Sha,
      code: Schema.Literals([1, 2, 4]),
      line: Schema.Literals(ROUTE_LINES),
    },
    ({ phase, n, oid, other, code, line }) =>
      Effect.gen(function* () {
        const failed: Said = { code, err: line === "" ? "" : `${line}\n` };
        const refused = { code: 1, err: `${Recorded.REFUSED}\n` };

        const deleting = phase === "delete";
        const which = phase === "route on ready" ? "ready" : "enqueue";
        const first = which === "ready" ? FIRST.ready(n) : FIRST.enqueue(n, oid);

        const { calls, result } = yield* play(
          deleting
            ? { which, n, oid, first: refused, back: restSaid(n, found(oid, other, "moved")), del: failed }
            : { which, n, oid, first: refused, route: failed },
        );

        // A failed route stops the call at once: no read, no DELETE. A failed DELETE comes after the read of a moved head.
        expect(calls).toEqual(
          deleting
            ? [first, ROUTE.on(n), ROUTE.view(n), ROUTE.off(n)]
            : [first, which === "ready" ? ROUTE.ready(n) : ROUTE.on(n)],
        );
        expect(Result.isFailure(result)).toBe(true);
        expect(failureReason(result)).toContain(line);
        expect((failureReason(result) ?? "").includes("auto-merge may still be on")).toBe(deleting);

        counted("P5", "case");
        counted("P5", phase);
        counted("P5", `line ${line === Recorded.REFUSED ? "refusal" : line.slice(0, 8)}`);
      }),
    { arbitrary: { seed: 241306, runs: P5_RUNS } },
  );
});

// ---------------------------------------------------------------------------------------------------------
// P6: never past the queue
// ---------------------------------------------------------------------------------------------------------

const P6_RUNS = runsFor({ fast: 200, full: 400 });

/** Every call of a whole `ready` or `enqueue`: the first call, the route, the read-back and the DELETE, each drawn. */
const Whole = Schema.Struct({
  ...First.fields,
  which: Schema.Literals(["ready", "enqueue"]),
  oid: Sha,
  other: Sha,
  route: Schema.Literals(["done", "fails"]),
  head: Schema.Literals(["same", "moved"]),
  ending: Schema.Literals(["open", "merged", "closed"]),
  del: Schema.Literals(["done", "fails"]),
});

/** What a call that merges may name: no REST merge, no `--admin`, no `--auto`, no merge method but squash. */
const pastTheQueue = (call: ReadonlyArray<string>): ReadonlyArray<string> => [
  ...(call.some((arg) => /\/pulls\/\d+\/merge$/.test(arg)) ? ["a REST merge"] : []),
  ...call.filter((arg) => ["--admin", "--auto", "--merge", "--rebase"].includes(arg)),
  ...call.filter((arg) => /^merge_method=/.test(arg) && arg !== "merge_method=squash"),
  ...(call[1] === "pr" && call[2] === "merge" && !call.includes("--squash") ? ["a merge with no --squash"] : []),
];

describe("P6: never past the queue", () => {
  // Plants, each run on a reference build in a scratch copy and undone: the fallback also calls `PUT repos/<repo>/pulls/<n>/merge`, the REST
  // merge that skips the queue; the route call carries `--admin`; the auto-merge route asks `merge_method=merge`; the queue call gains
  // `--auto` or swaps `--squash` for `--rebase`.
  it.effect.prop(
    "P6 property: over every run of the fallback, no call names the REST merge, `--admin` or `--auto`, and every call that names a merge method names squash",
    Whole.fields,
    ({ which, oid, other, route, head, ending, del, ...draw }) =>
      Effect.gen(function* () {
        const { calls } = yield* play({
          which,
          n: draw.n,
          oid,
          first: firstSaid(draw),
          route: route === "done" ? undefined : { code: draw.code, err: "HTTP 404: Not Found\n" },
          back: restSaid(draw.n, found(oid, other, head), ending),
          del: del === "done" ? undefined : { code: draw.code, err: "HTTP 404: Not Found\n" },
        });

        expect(calls.flatMap(pastTheQueue)).toEqual([]);
        expect(calls.every((call) => call[0] === "gh")).toBe(true);

        // The check has calls to read: a refused first call is followed by the route.
        if (draw.kind === "refused") {
          expect(calls.filter(isRoute), "the refusal's route call").not.toEqual([]);
        }

        counted("P6", "case");
        counted("P6", `${which}/${draw.kind}`);
        counted("P6", calls.some(isRoute) ? "route" : "no route");
        counted("P6", calls.some((call) => call.includes("DELETE")) ? "delete" : "no delete");
      }),
    { arbitrary: { seed: 241307, runs: P6_RUNS } },
  );

  // The check's own plants, so P6 cannot pass on a check that reads nothing: each call below is one the fallback must never make.
  it("P6 scenario: the check names each way past the queue and passes the calls the fallback makes", () => {
    const never = [
      ["gh", "api", "-X", "PUT", "repos/owner/repo/pulls/7/merge"],
      ["gh", "pr", "merge", "7", "-R", "owner/repo", "--squash", "--admin"],
      ["gh", "pr", "merge", "7", "-R", "owner/repo", "--squash", "--auto"],
      ["gh", "pr", "merge", "7", "-R", "owner/repo", "--merge"],
      ["gh", "pr", "merge", "7", "-R", "owner/repo", "--rebase"],
      ["gh", "pr", "merge", "7", "-R", "owner/repo"],
      ["gh", "api", "-X", "PUT", "repos/owner/repo/pulls/7/ccr/auto_merge", "-f", "merge_method=merge"],
    ];

    for (const call of never) {
      expect(pastTheQueue(call), call.join(" ")).not.toEqual([]);
    }

    for (const call of [
      ROUTE.on(7),
      ROUTE.off(7),
      ROUTE.ready(7),
      ROUTE.view(7),
      FIRST.ready(7),
      FIRST.enqueue(7, "a".repeat(40)),
    ]) {
      expect(pastTheQueue(call), call.join(" ")).toEqual([]);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------
// P7: the refusal line
// ---------------------------------------------------------------------------------------------------------

const P7_RUNS = runsFor({ fast: 100, full: 200 });

describe("P7: the refusal line", () => {
  // Plants, each run on a reference build in a scratch copy and undone: match any line that holds `graphql`; any line that starts `HTTP 403`;
  // any line that ends with the GraphQL URL, whatever its status; any 403 line with a URL; never match.
  it("P7 vector: the line a cloud session's `gh pr view` printed is the GraphQL refusal", () => {
    expect(PullRequestsGh.graphqlRefused(Recorded.REFUSED)).toBe(true);
  });

  it.effect.prop(
    "P7 property: no other failure line is the refusal: an HTTP 403 from a REST URL or with no URL, a GraphQL error, no line, and a line from the GraphQL URL with another status",
    {
      kind: Schema.Literals(["rest-403", "bare-403", "graphql-other", "silent", "wrong-status"]),
      status: First.fields.status,
      gql: First.fields.gql,
      n: Num,
    },
    ({ kind, status, gql, n }) =>
      Effect.sync(() => {
        const line = firstLine({ kind, code: 1, status, gql, n, before: [], after: 0 });

        expect(PullRequestsGh.graphqlRefused(line), line).toBe(false);
        counted("P7", "case");
        counted("P7", kind);
      }),
    { arbitrary: { seed: 241308, runs: P7_RUNS } },
  );
});

// ---------------------------------------------------------------------------------------------------------
// Coverage: every class the generators above must reach, read after all of them
// ---------------------------------------------------------------------------------------------------------

describe("coverage of the generators above", () => {
  it("coverage scenario: each property drew all its cases, and when it drew its full count each class the plan names was reached", () => {
    const kinds = ["refused", "rest-403", "bare-403", "graphql-other", "silent", "wrong-status"];

    const required: ReadonlyArray<readonly [keyof typeof tally, number, ReadonlyArray<string>]> = [
      [
        "P1",
        P1_RUNS,
        [
          "merged", // (a) a merged pull request
          "test-merge", // (b) an open one whose merge_commit_sha is a test merge
          "unmerged-closed", // (c) a closed one that did not merge
          "mergeable-null", // (d)
          "mergeable-false", // (e)
          "mergeable-true",
          "body-null", // (f)
          "body-text",
          "unmerged-open",
        ],
      ],
      [
        "P3",
        P3_RUNS,
        ["ready", "enqueue"].flatMap((which) => ["ok", ...kinds].map((kind) => `${which}/${kind}`)), // (g) and (h) on both commands
      ],
      ["P4", P4_RUNS, ["moved-open", "moved-closed", "kept-open-same", "kept-merged-same", "kept-merged-moved"]], // (i) and (j)
      [
        "P5",
        P5_RUNS,
        [
          "route on ready",
          "route on enqueue",
          "delete",
          "line HTTP 404",
          "line HTTP 422",
          "line HTTP 403",
          "line ",
          "line refusal",
        ], // (k) and (l)
      ],
      [
        "P6",
        P6_RUNS,
        ["ready/refused", "enqueue/refused", "ready/ok", "enqueue/ok", "route", "no route", "delete", "no delete"],
      ],
    ];

    for (const [law, runs, classes] of required) {
      const drawn = tally[law].get("case") ?? 0;

      expect(drawn, `${law} drew its cases`).toBe(capped(runs));

      // A capped run is too short to reach every class, so the classes are checked only after the full count.
      if (drawn >= runs) {
        for (const kind of classes) {
          expect(tally[law].get(kind) ?? 0, `${law}, ${kind}: drawn`).toBeGreaterThan(0);
        }
      }
    }

    // P2 and P7 draw from two properties each; their classes are the keys and the lines.
    expect(tally.P2.get("case") ?? 0, "P2 drew its cases").toBe(capped(P2_RUNS));
    expect(tally.P2.get("junk") ?? 0, "P2 drew its junk cases").toBe(capped(P2_RUNS));
    expect(tally.P7.get("case") ?? 0, "P7 drew its cases").toBe(capped(P7_RUNS));

    if (capped(P2_RUNS) >= P2_RUNS) {
      for (const [key, droppable] of READ_KEYS) {
        for (const real of ["open", "merged"]) {
          expect(tally.P2.get(real) ?? 0, `P2, ${real}: drawn`).toBeGreaterThan(0);
        }

        expect(
          (tally.P2.get(`${key}:bend`) ?? 0) + (tally.P2.get(`${key}:leave out`) ?? 0),
          `P2, ${key}: drawn`,
        ).toBeGreaterThan(0);

        if (droppable) {
          expect(tally.P2.get(`${key}:leave out`) ?? 0, `P2, ${key} left out: drawn`).toBeGreaterThan(0);
        }
      }
    }

    if (capped(P7_RUNS) >= P7_RUNS) {
      for (const kind of kinds.slice(1)) {
        expect(tally.P7.get(kind) ?? 0, `P7, ${kind}: drawn`).toBeGreaterThan(0);
      }
    }
  });
});
