import { describe, expect, it } from "@effect/vitest";
import { Recorder } from "@kampus/vitest";
import { Effect, Layer, Schema, Sink, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { PullRequests } from "./PullRequests.ts";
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

/** GitHub's REST answer to a new draft: its number and the head it holds. */
const madeDraft = (sha: string) => JSON.stringify({ number: 71, head: { sha } });

/** gh answers REST calls with `rest`, and every other command (the bot) with the draft's URL. */
const layers = (code: number, cloud = false, rest: string = madeDraft("a".repeat(40))) => {
  const spawner = Recorder.layer(ChildProcessSpawner.ChildProcessSpawner, {
    spawn: (command) =>
      Effect.succeed(
        ChildProcess.isStandardCommand(command) && command.command === "gh" ? handle(code, rest) : handle(code),
      ),
  });

  return Layer.merge(spawner, PullRequestsGh.layer("owner/repo", ".", cloud).pipe(Layer.provide(spawner)));
};

const commandArgs = (command: ChildProcess.StandardCommand) => command.args.map(String);

describe("PullRequestsGh draft actor selection", () => {
  it.effect.prop(
    "property: on a laptop agent branches use the bot route; other branches, and every branch in a cloud session, get a REST draft as the session's login with the exact text",
    { branch: Schema.Literals(["fabrikalfa/task", "person/task", "fabrikalfa-wrong/task"]), cloud: Schema.Boolean },
    ({ branch, cloud }) =>
      Effect.gen(function* () {
        const prs = yield* PullRequests;
        expect(yield* prs.draft(branch, text, "a".repeat(40))).toBe(71);
        const calls = yield* Recorder.calls(ChildProcessSpawner.ChildProcessSpawner, "spawn");
        expect(calls).toHaveLength(1);
        const command = calls[0]?.[0];

        if (command === undefined || !ChildProcess.isStandardCommand(command)) {
          return yield* Effect.die("expected one command");
        }

        if (branch.startsWith("fabrikalfa/") && !cloud) {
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
            "api",
            "-X",
            "POST",
            "repos/owner/repo/pulls",
            "-f",
            `title=${text.title}`,
            "-f",
            `head=${branch}`,
            "-f",
            "base=main",
            "-f",
            `body=${text.body}`,
            "-F",
            "draft=true",
          ]);
        }
      }).pipe(Effect.provide(layers(0, cloud))),
  );

  it.effect("scenario: a REST draft that holds another head than the one pushed fails and names both", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip((yield* PullRequests).draft("person/task", text, "a".repeat(40)));
      expect(error.reason).toBe(`draft 71 holds ${"b".repeat(40)}, not the pushed head ${"a".repeat(40)}`);
    }).pipe(Effect.provide(layers(0, false, madeDraft("b".repeat(40))))),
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

/** The args of each command the layer ran, in order. */
const ran = Effect.map(Recorder.calls(ChildProcessSpawner.ChildProcessSpawner, "spawn"), (calls) =>
  calls.map(([command]) => (ChildProcess.isStandardCommand(command) ? [command.command, ...commandArgs(command)] : [])),
);

const row = (number: number, state: "open" | "closed", merged: string | null, draft?: boolean) => ({
  number,
  state,
  merged_at: merged,
  head: { ref: `fabrikalfa/b-${number}`, sha: String(number).padStart(40, "0") },
  title: "unread",
  ...(draft === undefined ? {} : { draft }),
});

describe("PullRequestsGh over REST", () => {
  it.effect("format: open, closed and merged read as the three states, with the head branch and sha", () =>
    Effect.gen(function* () {
      const body = JSON.stringify([
        row(1, "open", null, true),
        row(2, "closed", null),
        row(3, "closed", "2026-11-29T01:00:00Z"),
      ]);

      expect(yield* PullRequestsGh.pullsIn(body)).toEqual([
        { number: 1, head: "fabrikalfa/b-1", oid: "1".padStart(40, "0"), state: "OPEN", draft: true },
        { number: 2, head: "fabrikalfa/b-2", oid: "2".padStart(40, "0"), state: "CLOSED", draft: false },
        { number: 3, head: "fabrikalfa/b-3", oid: "3".padStart(40, "0"), state: "MERGED", draft: false },
      ]);
      expect((yield* Effect.flip(PullRequestsGh.pullsIn('[{"number":1}]')))._tag).toBe("SchemaError");
    }),
  );

  it.effect(
    "format: a pull request read alone keeps its merge commit only once merged, and reads mergeable as three states",
    () =>
      Effect.gen(function* () {
        const one = (over: object) =>
          JSON.stringify({
            ...row(5, "open", null, false),
            base: { ref: "main" },
            title: "A title",
            body: null,
            merge_commit_sha: "c".repeat(40),
            mergeable: null,
            ...over,
          });

        expect(yield* PullRequestsGh.detailIn(one({}))).toEqual({
          number: 5,
          head: "fabrikalfa/b-5",
          oid: "5".padStart(40, "0"),
          state: "OPEN",
          draft: false,
          base: "main",
          title: "A title",
          body: "",
          mergeCommit: null,
          mergeable: "UNKNOWN",
        });
        expect(yield* PullRequestsGh.detailIn(one({ mergeable: false }))).toMatchObject({ mergeable: "CONFLICTING" });
        expect(
          yield* PullRequestsGh.detailIn(one({ state: "closed", merged_at: "2026-11-29T01:00:00Z", mergeable: true })),
        ).toMatchObject({ state: "MERGED", mergeCommit: "c".repeat(40), mergeable: "MERGEABLE" });
      }),
  );

  it.effect("pinned: openOn asks the REST list by owner and branch, never gh pr list", () =>
    Effect.gen(function* () {
      const found = yield* (yield* PullRequests).openOn("fabrikalfa/b-1");
      expect(found).toMatchObject({ _tag: "Some", value: { number: 1 } });
      expect(yield* ran).toEqual([
        ["gh", "api", "repos/owner/repo/pulls?head=owner%3Afabrikalfa%2Fb-1&state=open&per_page=100&page=1"],
      ]);
    }).pipe(Effect.provide(layers(0, true, JSON.stringify([row(1, "open", null)])))),
  );

  it.effect.prop(
    "property: ready is gh pr ready on a laptop and the proxy's ready route in a cloud session",
    { cloud: Schema.Boolean },
    ({ cloud }) =>
      Effect.gen(function* () {
        yield* (yield* PullRequests).ready(9);
        expect(yield* ran).toEqual([
          cloud
            ? ["gh", "api", "-X", "POST", "repos/owner/repo/pulls/9/ccr/ready_for_review"]
            : ["gh", "pr", "ready", "9", "-R", "owner/repo"],
        ]);
      }).pipe(Effect.provide(layers(0, cloud, "{}"))),
  );

  it.effect(
    "scenario: in a cloud session arm turns merge when ready on, and off again when the head moved since the check",
    () =>
      Effect.gen(function* () {
        const error = yield* Effect.flip((yield* PullRequests).arm(5, "a".repeat(40)));
        expect(error.reason).toContain("merge when ready is off again");
        expect(yield* ran).toEqual([
          ["gh", "api", "-X", "PUT", "repos/owner/repo/pulls/5/ccr/auto_merge", "-f", "merge_method=squash"],
          ["gh", "api", "repos/owner/repo/pulls/5"],
          ["gh", "api", "-X", "DELETE", "repos/owner/repo/pulls/5/ccr/auto_merge"],
        ]);
      }).pipe(
        Effect.provide(
          layers(
            0,
            true,
            JSON.stringify({
              ...row(5, "open", null),
              base: { ref: "main" },
              title: "t",
              body: "",
              merge_commit_sha: null,
              mergeable: true,
            }),
          ),
        ),
      ),
  );

  it.effect("pinned: the admin merge is one REST squash pinned to the head that was checked", () =>
    Effect.gen(function* () {
      yield* (yield* PullRequests).admin(5, "a".repeat(40));
      expect(yield* ran).toEqual([
        [
          "gh",
          "api",
          "-X",
          "PUT",
          "repos/owner/repo/pulls/5/merge",
          "-f",
          "merge_method=squash",
          "-f",
          `sha=${"a".repeat(40)}`,
        ],
      ]);
    }).pipe(Effect.provide(layers(0, true, "{}"))),
  );
});
